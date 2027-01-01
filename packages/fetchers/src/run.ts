import { existsSync } from "node:fs";
import { APP, type HeightInfo, redact, REGISTRY, type Registry, type Report, Scanner } from "@zcash-linkcheck/core";
import { parseRepo, readGithub } from "./github.ts";
import { currentHeight } from "./height.ts";
import { readLocal } from "./local.ts";
import { checkUrl, HostLimiter, type NetPolicy, PUBLIC_ONLY } from "./net.ts";
import type { Sink, SourceOptions, SourceResult } from "./source.ts";
import { readWeb } from "./web.ts";

export type Target = { type: "url"; url: string } | { type: "github"; owner: string; name: string } | { type: "local"; path: string };

/** Works out what a target is. `allowLocal` is only ever set by the command-line tool and the Action. */
export function parseTarget(input: string, allowLocal = false, policy: NetPolicy = PUBLIC_ONLY): Target {
  const t = input.trim();
  if (allowLocal && !/^https?:/i.test(t) && existsSync(t)) return { type: "local", path: t };
  const repo = parseRepo(t);
  if (repo) return { type: "github", ...repo };
  // "example.com:443/x" is a host and port, "mailto:x" is a scheme.
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[\w.-]+:\d+(?:\/|$)/.test(t);
  const u = checkUrl(hasScheme ? t : `https://${t}`, policy);
  if (!u.hostname.includes(".") && !u.hostname.includes(":")) throw new Error("that doesn't look like a website or a GitHub repo");
  u.hash = "";
  return { type: "url", url: u.href };
}
export const targetName = (t: Target): string => (t.type === "url" ? t.url : t.type === "github" ? `https://github.com/${t.owner}/${t.name}` : t.path);

export interface RunOptions {
  policy?: NetPolicy;
  limiter?: HostLimiter;
  height?: HeightInfo;
  /** Rules to use instead of the built-in ones. */
  registry?: Registry;
  includeTests?: boolean;
  budgetMs?: number;
  signal?: AbortSignal;
  chromium?: string | undefined;
  ignoreFiles?: ReadonlySet<string>;
  /** Tests only: where repo archives come from. */
  archiveBase?: string;
}

const sharedLimiter = new HostLimiter();

/** Scans one target from start to finish. Never throws: problems become the report's status. */
export async function scanTarget(target: Target, o: RunOptions = {}): Promise<Report> {
  const startedAt = new Date().toISOString();
  const policy = o.policy ?? PUBLIC_ONLY;
  const height = o.height ?? (await currentHeight(policy));
  const registry = o.registry ?? REGISTRY;
  const scanner = new Scanner({ height: height.height, time: Math.floor(Date.now() / 1000), registry, ...(o.includeTests ? { includeTests: true } : {}) });
  const sink: Sink = (d) => scanner.document(d);
  const src: SourceOptions = {
    policy,
    limiter: o.limiter ?? sharedLimiter,
    budgetMs: o.budgetMs ?? (target.type === "url" ? 27_000 : 90_000),
    chromium: o.chromium,
    ...(o.signal ? { signal: o.signal } : {}),
  };
  let r: SourceResult;
  try {
    if (target.type === "url") r = await readWeb(target.url, sink, src);
    else if (target.type === "github") r = await readGithub(target, sink, src, o.archiveBase);
    else r = await readLocal(target.path, sink, o.ignoreFiles);
  } catch {
    r = { status: "failed", reason: "something went wrong while reading the target", coverage: { scanned: 0, missed: [], skipped: 0 } };
  }
  const { findings, hidden, truncated, nodeSource } = scanner.result();
  if (nodeSource)
    r.coverage.note = [r.coverage.note, "This is the source code of a zcashd-style node, so its own commands are not reported."].filter(Boolean).join(" ");
  if (truncated) {
    r.coverage.missed.push({ path: "(more addresses)", reason: "too many different addresses to check them all" });
    if (r.status === "complete") r.status = "partial";
  }
  r.coverage.missed = r.coverage.missed.slice(0, 200).map((m) => ({ path: redact(m.path).slice(0, 500), reason: m.reason }));
  return {
    tool: APP.name,
    toolVersion: APP.version,
    ruleVersion: registry.version,
    target: redact(targetName(target)),
    targetType: target.type,
    status: r.status,
    ...(r.reason ? { statusReason: r.reason } : {}),
    startedAt,
    finishedAt: new Date().toISOString(),
    height,
    coverage: r.coverage,
    findings,
    hidden,
    ignored: [],
  };
}

const CHROMIUM_PATHS = [
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

/** Finds an installed Chromium for JavaScript-only pages, unless one is configured. */
export function findChromium(configured = process.env["ZLC_CHROMIUM"]): string | undefined {
  return (configured ? [configured] : CHROMIUM_PATHS).find((p) => existsSync(p));
}
