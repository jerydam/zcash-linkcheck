import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  APP,
  checkAddress,
  compareVersions,
  type FailOn,
  findSecrets,
  type Format,
  formatReport,
  type HeightInfo,
  parsePack,
  reachesThreshold,
  type Registry,
  REGISTRY,
  type Report,
  RULES,
  scanDocuments,
} from "@zcash-linkcheck/core";
import { currentHeight, findChromium, type NetPolicy, parseTarget, PUBLIC_ONLY, safeFetch, scanTarget } from "@zcash-linkcheck/fetchers";
import { parseList, runBatch, summary } from "./batch.ts";
import { applyIgnores, type Config, loadRules, parseConfig } from "./config.ts";

const HELP = `${APP.name} ${APP.version}
Finds Zcash addresses, payment links and zcashd code that stopped working after network upgrades.

Usage:
  ${APP.name} scan <url | github-repo | local-path>
  ${APP.name} address <address>
  ${APP.name} batch <file> --out <dir>
  ${APP.name} rules
  ${APP.name} update-rules [file]      Save the newest rules (default: ${APP.rulesFile})

Options:
  --format text|json|sarif|markdown   How to print the report (default: text)
  --fail-on error|warning|never       When to exit with 1 (default: error)
  --include-tests                     Also show matches in test files and old posts
  --height <number>                   Check at this block height instead of the current one
  --config <file>                     Config file (default: ${APP.configFile} in the scanned folder)
  --rules <file>                      Use this rules file if it is newer than the built-in rules
  --fresh                             batch: scan finished targets again
  --help, --version

Exit codes: 0 clean, 1 findings at the --fail-on level, 2 the check could not be completed.
Never enter a seed phrase, private key or viewing key.
`;

const FORMATS = ["text", "json", "sarif", "markdown"] as const;
const FAIL_ON = ["error", "warning", "never"] as const;

class UsageError extends Error {}
function oneOf<T extends string>(name: string, v: string | undefined, allowed: readonly T[], fallback: T): T {
  if (v === undefined) return fallback;
  if (!allowed.includes(v as T)) throw new UsageError(`${name} must be one of: ${allowed.join(", ")}`);
  return v as T;
}

async function readConfig(explicit: string | undefined, dir: string | undefined): Promise<Config> {
  const path = explicit ?? (dir ? join(dir, APP.configFile) : undefined);
  if (!path) return { ignore: [] };
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    if (explicit) throw new UsageError(`can't read ${explicit}`);
    return { ignore: [] };
  }
  return parseConfig(text);
}

function addressReport(address: string, height: HeightInfo, registry: Registry): Report {
  const now = new Date();
  const time = Math.floor(now.getTime() / 1000);
  const secret = findSecrets(address).length > 0;
  const c = checkAddress(address, { height: height.height, time, registry });
  // Checked as if it stood on a payment page, which is where the answer matters.
  const doc = { path: "https://address.invalid/donate", kind: "web" as const, format: "text" as const, text: `Zcash ${address}` };
  const findings = scanDocuments([doc], { height: height.height, time, registry }).findings.map((f) => ({ ...f, locations: [] }));
  const failed = !c.valid && !secret;
  return {
    tool: APP.name,
    toolVersion: APP.version,
    ruleVersion: registry.version,
    target: secret ? "(hidden: this looks like a secret)" : address,
    targetType: "address",
    status: failed ? "failed" : "complete",
    ...(failed ? { statusReason: c.error ?? "unknown format" } : {}),
    startedAt: now.toISOString(),
    finishedAt: now.toISOString(),
    height,
    coverage: {
      scanned: 1,
      missed: [],
      skipped: 0,
      ...(c.valid ? { note: `${c.network === "test" ? "Testnet" : "Mainnet"} address with receivers: ${c.receivers.join(", ")}.` } : {}),
    },
    findings,
    hidden: 0,
    ignored: [],
  };
}

/** Downloads the newest rules, checks them and saves them. An older or broken file never replaces a good one. */
export async function updateRules(file: string, print: (s: string) => void, url: string = APP.rulesUrl, policy: NetPolicy = PUBLIC_ONLY): Promise<number> {
  const r = await safeFetch(url, { policy, timeoutMs: 15_000, maxBytes: 600_000 });
  if (r.status !== 200) throw new Error(`the rules could not be downloaded (status ${r.status})`);
  const text = r.body.toString("utf8");
  const pack = parsePack(text);
  const current = await readFile(file, "utf8").then(
    (t) => parsePack(t).version,
    () => null,
  );
  if (current && compareVersions(pack.version, current) < 0) throw new Error(`${file} (${current}) is newer than the published rules (${pack.version})`);
  await writeFile(file, text);
  print(`Saved rules ${pack.version} to ${file}\nSHA-256: ${createHash("sha256").update(text).digest("hex")}\n`);
  if (compareVersions(pack.version, REGISTRY.version) <= 0) print("They are not newer than the rules built into this version, so nothing changes yet.\n");
  print(`Review the file and commit it. To use it, set "rules" in ${APP.configFile} or pass --rules.\n`);
  return 0;
}

/** An incomplete scan without findings is not a pass, unless the caller never wants to fail. */
export function exitCode(r: Report, failOn: FailOn): number {
  if (reachesThreshold(r.findings, failOn)) return 1;
  return r.status === "complete" || (r.status === "partial" && failOn === "never") ? 0 : 2;
}

export async function main(argv: string[], print: (s: string) => void, warn: (s: string) => void): Promise<number> {
  try {
    const { values: v, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        format: { type: "string" },
        "fail-on": { type: "string" },
        "include-tests": { type: "boolean" },
        height: { type: "string" },
        config: { type: "string" },
        out: { type: "string" },
        rules: { type: "string" },
        fresh: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean" },
      },
    });
    const [command, arg, ...extra] = positionals;
    if (v.version || v.help || !command) {
      print(v.version ? `${APP.version}\n` : HELP);
      return v.version || v.help ? 0 : 2;
    }
    if (extra.length) throw new UsageError("too many arguments");
    const format = oneOf<Format>("--format", v.format, FORMATS, "text");
    const failOnFlag = (fallback: FailOn) => oneOf<FailOn>("--fail-on", v["fail-on"], FAIL_ON, fallback);
    let supplied: HeightInfo | undefined;
    if (v.height !== undefined) {
      const n = Number(v.height);
      if (!Number.isSafeInteger(n) || n < 1) throw new UsageError("--height must be a positive whole number");
      supplied = { height: n, source: "supplied", asOf: new Date().toISOString() };
    }

    if (command === "rules") {
      if (format === "json") print(`${JSON.stringify(Object.values(RULES), null, 2)}\n`);
      else for (const r of Object.values(RULES)) print(`${r.id}  ${r.severity.padEnd(8)}  ${r.title}\n        ${r.what}\n`);
      return 0;
    }
    if (command === "update-rules") return await updateRules(arg ?? APP.rulesFile, print);
    if (!["address", "batch", "scan"].includes(command)) throw new UsageError(`unknown command "${command}"`);
    if (!arg) throw new UsageError(`${command} needs one more argument`);

    if (command === "address") {
      const failOn = failOnFlag("error");
      const r = addressReport(arg.trim(), supplied ?? (await currentHeight()), await loadRules(v.rules, warn));
      print(formatReport(r, format));
      return exitCode(r, failOn);
    }
    if (command === "batch") {
      if (!v.out) throw new UsageError("batch needs --out <dir>");
      const failOn = failOnFlag("never");
      const targets = parseList(await readFile(arg, "utf8"));
      const height = supplied ?? (await currentHeight());
      const rows = await runBatch(targets, v.out, {
        height,
        registry: await loadRules(v.rules, warn),
        chromium: findChromium(),
        includeTests: v["include-tests"] ?? false,
        fresh: v.fresh ?? false,
        log: warn,
      });
      print(`${summary(rows).split("\n| Target")[0]!.trimEnd()}\n`);
      return failOn !== "never" && rows.some((r) => r.errors > 0 || (failOn === "warning" && r.warnings > 0)) ? 1 : 0;
    }
    const target = parseTarget(arg, true);
    const config = await readConfig(v.config, target.type === "local" ? target.path : undefined);
    const failOn = failOnFlag(config.failOn ?? "error");
    const configDir = v.config ? dirname(resolve(v.config)) : target.type === "local" ? resolve(target.path) : ".";
    const rules = v.rules ?? (config.rules ? join(configDir, config.rules) : undefined);
    const scanned = await scanTarget(target, {
      registry: await loadRules(rules, warn),
      includeTests: v["include-tests"] ?? config.includeTests ?? false,
      chromium: findChromium(),
      ignoreFiles: new Set([APP.configFile, APP.rulesFile]),
      ...(supplied ? { height: supplied } : {}),
    });
    const report = applyIgnores(scanned, config.ignore);
    print(formatReport(report, format));
    return exitCode(report, failOn);
  } catch (e) {
    const err = e as Error & { code?: string };
    warn(`Error: ${err.message}`);
    if (err instanceof UsageError || err.code?.startsWith("ERR_PARSE_ARGS")) warn(`Run ${APP.name} --help for usage.`);
    return 2;
  }
}
