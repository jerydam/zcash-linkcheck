import { execFile } from "node:child_process";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { APP, countBySeverity, type FailOn, type Finding, formatReport, headline, type HeightInfo, type Report } from "@zcash-linkcheck/core";
import { scanTarget } from "@zcash-linkcheck/fetchers";
import { applyIgnores, type Config, loadRules, parseConfig } from "zcash-linkcheck/config";
import { exitCode } from "zcash-linkcheck/main";

type Env = Record<string, string | undefined>;
const run = promisify(execFile);
const MAX_ANNOTATIONS = 50;
const MAX_SUMMARY = 900_000;

const data = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const prop = (s: string) => data(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

/** Line ranges added or changed, per file, from `git diff --unified=0`. */
export function parseDiff(diff: string): Map<string, [number, number][]> {
  const out = new Map<string, [number, number][]>();
  let file = "";
  let inHeader = true;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) inHeader = true;
    else if (inHeader && line.startsWith("+++ ")) file = line.startsWith("+++ b/") ? line.slice(6).replace(/\t$/, "") : "";
    else if (line.startsWith("@@ ")) {
      inHeader = false;
      const m = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
      const count = Number(m?.[2] ?? 1);
      if (m && file && count > 0) out.set(file, [...(out.get(file) ?? []), [Number(m[1]), Number(m[1]) + count - 1]]);
    }
  }
  return out;
}

/** What this push or pull request changed. Null when there is no change to compare, or its base was not checked out. */
async function changedLines(root: string, env: Env): Promise<Map<string, [number, number][]> | null> {
  const kind = env["GITHUB_EVENT_NAME"] ?? "";
  if (kind !== "push" && !kind.startsWith("pull_request")) return null;
  let event: { before?: string; pull_request?: { base?: { sha?: string } } } = {};
  try {
    event = JSON.parse(await readFile(env["GITHUB_EVENT_PATH"] ?? "", "utf8")) as typeof event;
  } catch {
    // Without the event file, the parent commit below still works.
  }
  // On a pull request the checked-out commit is a merge, whose first parent is the base branch.
  const bases = [kind === "push" ? event.before : undefined, "HEAD^1", event.pull_request?.base?.sha].filter((b): b is string =>
    /^(?:[0-9a-f]{40}|HEAD\^1)$/.test(b ?? ""),
  );
  for (const base of bases) {
    try {
      const args = [
        "-c",
        "core.quotePath=false",
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--unified=0",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        base,
        "HEAD",
        "--",
      ];
      const { stdout } = await run("git", args, { cwd: root, maxBuffer: 100_000_000, timeout: 60_000 });
      return parseDiff(stdout);
    } catch {
      // This base is not in a shallow checkout. Try the next one.
    }
  }
  return null;
}

const LEVEL = { critical: "error", error: "error", warning: "warning", notice: "notice", info: "notice" } as const;

export function annotations(findings: Finding[], prefix: string, changed: Map<string, [number, number][]> | null): string[] {
  const out: string[] = [];
  // An address that already has a problem doesn't need a second note about what may happen to it later.
  const flagged = new Set(findings.filter((f) => LEVEL[f.severity] !== "notice").map((f) => f.subject));
  for (const f of findings) {
    if (LEVEL[f.severity] === "notice" && flagged.has(f.subject)) continue;
    for (const l of f.locations) {
      const file = prefix ? `${prefix}/${l.path}` : l.path;
      const line = l.line ?? 1;
      if (changed && !changed.get(file)?.some(([a, b]) => line >= a && line <= b)) continue;
      out.push(
        `::${LEVEL[f.severity]} file=${prop(file)},line=${line},title=${prop(`${f.ruleId}: ${f.title}`)}::${data(`${f.subject}\n${f.explanation}\nFix: ${f.fix}`)}`,
      );
    }
  }
  return out;
}

/** A path relative to the scanned folder. It must stay in the workspace. */
function inside(root: string, folder: string, path: string): string {
  const full = resolve(folder, path);
  const rel = relative(root, full);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("rules must be a file inside the workspace");
  return full;
}

export async function main(env: Env, print: (s: string) => void): Promise<number> {
  const input = (name: string) => (env[`INPUT_${name.toUpperCase()}`] ?? "").trim();
  try {
    const root = resolve(env["GITHUB_WORKSPACE"] ?? ".");
    const folder = resolve(root, input("path") || ".");
    const prefix = relative(root, folder).split("\\").join("/");
    if (prefix.startsWith("..") || isAbsolute(prefix)) throw new Error("path must be inside the workspace");
    let config: Config = { ignore: [] };
    const text = await readFile(join(folder, APP.configFile), "utf8").catch(() => null);
    if (text !== null) config = parseConfig(text);
    const failOn = (input("fail-on") || config.failOn || "error") as FailOn;
    if (!["error", "warning", "never"].includes(failOn)) throw new Error("fail-on must be error, warning or never");
    const tests = input("include-tests");
    if (!["", "true", "false"].includes(tests)) throw new Error("include-tests must be true or false");
    let height: HeightInfo | undefined;
    if (input("height")) {
      const n = Number(input("height"));
      if (!Number.isSafeInteger(n) || n < 1) throw new Error("height must be a positive whole number");
      height = { height: n, source: "supplied", asOf: new Date().toISOString() };
    }
    const rules = input("rules") || config.rules;
    const registry = await loadRules(rules ? inside(root, folder, rules) : undefined, (m) => print(`::notice title=${APP.name}::${data(m)}`));
    const scanned = await scanTarget(
      { type: "local", path: folder },
      {
        registry,
        includeTests: tests ? tests === "true" : (config.includeTests ?? false),
        ignoreFiles: new Set([APP.configFile, APP.rulesFile]),
        ...(height ? { height } : {}),
      },
    );
    const report: Report = applyIgnores({ ...scanned, target: env["GITHUB_REPOSITORY"] ?? "this repo" }, config.ignore);

    const changed = await changedLines(root, env);
    const notes = annotations(report.findings, prefix, changed);
    for (const n of notes.slice(0, MAX_ANNOTATIONS)) print(n);
    // Scanned text goes to the log between stop markers, so it can't pass as a workflow command.
    const token = `zlc-${crypto.randomUUID()}`;
    print(`::stop-commands::${token}`);
    print(formatReport(report, "text"));
    print(`::${token}::`);

    const atRoot: Report = {
      ...report,
      findings: report.findings.map((f) => ({ ...f, locations: f.locations.map((l) => ({ ...l, path: prefix ? `${prefix}/${l.path}` : l.path })) })),
    };
    const sarif = join(env["RUNNER_TEMP"] ?? root, "zcash-linkcheck.sarif");
    await writeFile(sarif, formatReport(atRoot, "sarif"));
    if (env["GITHUB_STEP_SUMMARY"]) {
      const md = formatReport(atRoot, "markdown");
      await appendFile(
        env["GITHUB_STEP_SUMMARY"],
        md.length > MAX_SUMMARY ? `${md.slice(0, MAX_SUMMARY)}\n\n(The report was cut here because it is too long.)\n` : md,
      );
    }
    const c = countBySeverity(report.findings);
    if (env["GITHUB_OUTPUT"]) await appendFile(env["GITHUB_OUTPUT"], `sarif-file=${sarif}\nproblems=${c.critical + c.error}\nstatus=${report.status}\n`);

    const code = exitCode(report, failOn);
    if (code === 1) print(`::error title=${APP.name}::${data(headline(report))}`);
    // Unreadable files are worth a warning, but they don't fail a build that has no findings.
    else if (report.status === "partial") print(`::warning title=${APP.name}::${data(headline(report))}`);
    return code === 2 && report.status === "partial" ? 0 : code;
  } catch (e) {
    print(`::error title=${APP.name}::${data((e as Error).message)}`);
    return 2;
  }
}
