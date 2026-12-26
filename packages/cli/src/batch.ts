import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { formatReport, type Report } from "@zcash-linkcheck/core";
import { HostLimiter, parseTarget, type RunOptions, scanTarget, targetName } from "@zcash-linkcheck/fetchers";

export interface BatchRow {
  target: string;
  file: string;
  status: Report["status"];
  /** Errors on a live payment surface. */
  live: number;
  /** Errors in production code. */
  code: number;
  errors: number;
  warnings: number;
  seconds: number;
}

export function slug(target: string): string {
  let h = 0;
  for (const c of target) h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0;
  const name = target
    .replace(/^https?:\/\/(?:www\.)?/, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60)
    .toLowerCase();
  return `${name}-${h.toString(36)}`;
}

/** One target per line. Blank lines and # comments are skipped, and repeats are dropped. */
export const parseList = (text: string): string[] => [
  ...new Set(
    text
      .split("\n")
      .map((l) => l.replace(/(?:^|\s)#.*$/, "").trim())
      .filter(Boolean),
  ),
];

export function toRow(r: Report, file: string): BatchRow {
  const errors = r.findings.filter((f) => f.severity === "error" || f.severity === "critical");
  const on = (s: string) => errors.filter((f) => f.locations.some((l) => l.surface === s)).length;
  return {
    target: r.target,
    file,
    status: r.status,
    live: on("live_payment"),
    code: on("production_code"),
    errors: errors.length,
    warnings: r.findings.filter((f) => f.severity === "warning").length,
    seconds: Math.round((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 100) / 10,
  };
}

export function summary(rows: BatchRow[]): string {
  const n = (f: (r: BatchRow) => boolean) => rows.filter(f).length;
  const status = (s: Report["status"]) => n((r) => r.status === s);
  const cell = (s: string) => s.replace(/[|\\`<>[\]*_]/g, (c) => `&#${c.charCodeAt(0)};`);
  return [
    "# Batch summary",
    "",
    `- Targets: ${rows.length}`,
    `- Read: ${status("complete") + status("partial")} (${status("complete")} complete, ${status("partial")} partial)`,
    `- Not read: ${status("blocked")} blocked, ${status("timed_out")} timed out, ${status("failed")} failed`,
    `- With a problem on a live payment surface: ${n((r) => r.live > 0)}`,
    `- With a problem in production code: ${n((r) => r.code > 0)}`,
    `- With any error: ${n((r) => r.errors > 0)}`,
    "",
    "| Target | Status | Live | Code | Errors | Warnings | Seconds |",
    "|---|---|---|---|---|---|---|",
    ...[...rows]
      .sort((a, b) => b.live - a.live || b.errors - a.errors)
      .map((r) => `| ${cell(r.target)} | ${r.status} | ${r.live} | ${r.code} | ${r.errors} | ${r.warnings} | ${r.seconds} |`),
    "",
  ].join("\n");
}

/** Writes through a temporary file, so an interrupted run never leaves half a report. */
async function save(path: string, data: string): Promise<void> {
  await writeFile(`${path}.tmp`, data);
  await rename(`${path}.tmp`, path);
}

export interface BatchOptions extends RunOptions {
  concurrency?: number;
  /** Scan finished targets again. */
  fresh?: boolean;
  log?: (s: string) => void;
}

/** Scans a list, a few targets at a time but never more than one request a second to a host. Finished targets are kept on a rerun. */
export async function runBatch(targets: string[], out: string, o: BatchOptions): Promise<BatchRow[]> {
  await mkdir(out, { recursive: true });
  const limiter = o.limiter ?? new HostLimiter();
  const rows: BatchRow[] = [];
  const queue = targets.entries();
  const worker = async () => {
    for (const [i, input] of queue) {
      const label = `[${i + 1}/${targets.length}]`;
      try {
        const target = parseTarget(input, false, o.policy);
        const file = `${slug(targetName(target))}.json`;
        const path = join(out, file);
        const old = o.fresh
          ? null
          : await readFile(path, "utf8").then(
              (t) => JSON.parse(t) as Report,
              () => null,
            );
        const report = old ?? (await scanTarget(target, { ...o, limiter }));
        if (!old) {
          await save(path, formatReport(report, "json"));
          await save(path.replace(/json$/, "md"), formatReport(report, "markdown"));
        }
        rows.push(toRow(report, file));
        o.log?.(`${label} ${old ? "kept" : report.status} ${report.target}`);
      } catch (e) {
        rows.push({ target: input, file: "", status: "failed", live: 0, code: 0, errors: 0, warnings: 0, seconds: 0 });
        o.log?.(`${label} failed ${input}: ${(e as Error).message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: o.concurrency ?? 4 }, worker));
  await save(join(out, "summary.json"), `${JSON.stringify(rows, null, 2)}\n`);
  await save(join(out, "summary.md"), summary(rows));
  return rows;
}
