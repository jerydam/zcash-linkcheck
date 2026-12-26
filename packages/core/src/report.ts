import { APP } from "./config.ts";
import { FUNDS_SAFE, RULES } from "./rules.ts";
import { type Finding, type Report, type Severity } from "./types.ts";

export type Format = "text" | "json" | "sarif" | "markdown";
export type FailOn = "error" | "warning" | "never";

export function countBySeverity(findings: Finding[]): Record<Severity, number> {
  const out = { critical: 0, error: 0, warning: 0, notice: 0, info: 0 };
  for (const f of findings) out[f.severity]++;
  return out;
}

const THRESHOLD: Record<FailOn, readonly Severity[]> = { never: [], error: ["critical", "error"], warning: ["critical", "error", "warning"] };
export const reachesThreshold = (findings: Finding[], failOn: FailOn): boolean => findings.some((f) => THRESHOLD[failOn].includes(f.severity));

/** One sentence on the outcome. An incomplete scan never reads as clean. */
export function headline(r: Report): string {
  const c = countBySeverity(r.findings);
  const problems = c.critical + c.error;
  const parts = [
    problems ? `${problems} problem${problems === 1 ? "" : "s"}` : "",
    c.warning ? `${c.warning} warning${c.warning === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  const found = parts.join(" and ");
  if (r.targetType === "address" && r.status === "failed") return "This is not a Zcash address, or it was mistyped.";
  switch (r.status) {
    case "complete":
      return found ? `Found ${found}.` : "No problems found.";
    case "partial":
      return `${found ? `Found ${found}, but` : "No problems found in the parts we could read, but"} the scan is incomplete.`;
    case "blocked":
      return "The site didn't allow this scan, so nothing was checked.";
    case "timed_out":
      return `The scan ran out of time.${found ? ` It found ${found} before that.` : " It can't say whether there are problems."}`;
    case "failed":
      return "The scan failed, so nothing can be said about this target.";
  }
}

export function heightLine(r: Report): string {
  const h = r.height;
  const how = { live: "current", supplied: "supplied by you", "last-known": `last known, from ${h.asOf.slice(0, 10)}` }[h.source];
  return `Checked at block ${h.height.toLocaleString("en-US")} (${how}), rules ${r.ruleVersion}.${h.note ? ` ${h.note}` : ""}`;
}

/** Removes terminal control characters from scanned content. */
const plain = (s: string): string => s.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ");
const md = (s: string): string => plain(s).replace(/[\\`*_{}[\]<>()#+!|~&@-]/g, (c) => `&#${c.charCodeAt(0)};`);

const where = (f: Finding): string[] =>
  f.locations.slice(0, 10).map((l) => `${plain(l.path)}${l.line ? `:${l.line}` : ""}${l.via === "qr" ? " (QR code)" : ""}`);
const more = (f: Finding): string => (f.locations.length > 10 ? `and ${f.locations.length - 10} more places` : "");

function text(r: Report): string {
  const out = [`${APP.name}: ${plain(r.target)}`, headline(r), heightLine(r), ""];
  if (r.statusReason) out.push(`Why: ${plain(r.statusReason)}`, "");
  for (const f of r.findings) {
    out.push(`${f.severity.toUpperCase()}  ${f.ruleId}  ${f.title}${f.confidence === "high" ? "" : `  (${f.confidence} confidence)`}`);
    out.push(`  Found:  ${plain(f.subject)}`);
    for (const w of where(f)) out.push(`  Where:  ${w}`);
    if (more(f)) out.push(`          ${more(f)}`);
    out.push(`  Why:    ${f.explanation}`, `  Fix:    ${f.fix}`, `  Source: ${f.sources[0]}`, "");
  }
  for (const m of r.coverage.missed.slice(0, 20)) out.push(`Not checked: ${plain(m.path)} (${plain(m.reason)})`);
  if (r.coverage.note) out.push(r.coverage.note);
  if (r.hidden) out.push(`${r.hidden} more in test files and old posts are hidden. Use --include-tests to see them.`);
  for (const i of r.ignored) out.push(`Ignored ${i.ruleId} ${plain(i.subject)}: ${plain(i.reason)}`);
  return `${out.join("\n").trimEnd()}\n`;
}

function markdown(r: Report): string {
  const out = [`# Zcash check: ${md(r.target)}`, "", `**${headline(r)}**`, "", heightLine(r), ""];
  if (r.statusReason) out.push(`Reason: ${md(r.statusReason)}`, "");
  for (const f of r.findings) {
    out.push(`## ${f.severity.toUpperCase()}: ${f.title} (${f.ruleId})`, "", `- Found: ${md(f.subject)}`);
    for (const w of where(f)) out.push(`- Where: ${md(w)}`);
    if (more(f)) out.push(`- ${more(f)}`);
    if (f.confidence !== "high") out.push(`- Confidence: ${f.confidence}`);
    out.push("", f.explanation, "", `**Fix:** ${f.fix}`, "", `[Source](${f.sources[0]})`, "");
  }
  if (r.coverage.missed.length) {
    out.push("## Not checked", "");
    for (const m of r.coverage.missed.slice(0, 50)) out.push(`- ${md(m.path)}: ${md(m.reason)}`);
    out.push("");
  }
  if (r.coverage.note) out.push(r.coverage.note, "");
  if (r.hidden) out.push(`${r.hidden} more in test files and old posts are hidden.`, "");
  return `${out.join("\n").trimEnd()}\n`;
}

const SARIF_LEVEL: Record<Severity, string> = { critical: "error", error: "error", warning: "warning", notice: "note", info: "note" };

function sarif(r: Report): string {
  const ids = Object.keys(RULES) as (keyof typeof RULES)[];
  const file = r.targetType === "local" || r.targetType === "github";
  return JSON.stringify(
    {
      $schema: "https://json.schemastore.org/sarif-2.1.0.json",
      version: "2.1.0",
      runs: [
        {
          tool: {
            driver: {
              name: APP.name,
              version: r.toolVersion,
              informationUri: APP.homepage,
              rules: ids.map((id) => ({
                id,
                shortDescription: { text: RULES[id].title },
                fullDescription: { text: RULES[id].why },
                help: { text: RULES[id].fix },
                helpUri: RULES[id].sources[0],
                defaultConfiguration: { level: SARIF_LEVEL[RULES[id].severity] },
              })),
            },
          },
          invocations: [
            { executionSuccessful: r.status === "complete" || r.status === "partial", ...(r.statusReason ? { exitCodeDescription: r.statusReason } : {}) },
          ],
          results: r.findings.map((f) => ({
            ruleId: f.ruleId,
            ruleIndex: ids.indexOf(f.ruleId),
            level: SARIF_LEVEL[f.severity],
            message: { text: `${f.title}: ${plain(f.subject)}. ${f.explanation} Fix: ${f.fix}` },
            partialFingerprints: { zlc: f.fingerprint },
            locations: f.locations.map((l) => ({
              physicalLocation: {
                artifactLocation: { uri: file ? l.path.split("/").map(encodeURIComponent).join("/") : l.path },
                ...(l.line ? { region: { startLine: l.line } } : {}),
              },
            })),
          })),
        },
      ],
    },
    null,
    2,
  );
}

export function formatReport(r: Report, format: Format): string {
  if (format === "json") return `${JSON.stringify(r, null, 2)}\n`;
  if (format === "sarif") return `${sarif(r)}\n`;
  return format === "markdown" ? markdown(r) : text(r);
}

/** A short, friendly note a person can send to the owner themselves. */
export function politeNote(r: Report): string {
  const real = r.findings.filter((f) => f.severity === "critical" || f.severity === "error");
  const secret = real.some((f) => f.ruleId === "ZLC012");
  const lines = real
    .filter((f) => f.ruleId !== "ZLC012")
    .slice(0, 5)
    .map((f) => `- ${f.title}: ${plain(f.subject)}\n  Where: ${where(f)[0]}\n  Fix: ${f.fix.replace(FUNDS_SAFE, "").trim()}`);
  return [
    "Hi,",
    "",
    `I noticed something on ${plain(r.target)} that may stop people from paying you in Zcash since the recent network upgrades:`,
    "",
    ...lines,
    ...(secret ? ["- There may also be a private key or viewing key showing in public. Please check it soon."] : []),
    "",
    "Money already received is not lost. Please don't share your seed phrase or keys with anyone who offers to help, including me.",
    "",
    "Hope this helps!",
  ].join("\n");
}
