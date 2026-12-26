import { type Finding, REGISTRY, type Registry, type Report, type RuleId, SEVERITIES, type Severity } from "@zcash-linkcheck/core";

/** What a monitor remembers about a finding. Only what alerts and comparisons need. */
export interface Known {
  fingerprint: string;
  ruleId: RuleId;
  title: string;
  subject: string;
  severity: Severity;
  paths: string[];
}
export interface Changes {
  new: Known[];
  worse: Known[];
  fixed: Known[];
  upgrades: { id: string; name: string; height: number; date: string | null }[];
}

const ALERTING: readonly Severity[] = ["critical", "error", "warning"];
const rank = (s: Severity): number => SEVERITIES.indexOf(s);
const known = (f: Finding): Known => ({
  fingerprint: f.fingerprint,
  ruleId: f.ruleId,
  title: f.title,
  subject: f.subject,
  severity: f.severity,
  paths: [...new Set(f.locations.map((l) => l.path))].slice(0, 20),
});

/** Whether this scan read a path, so that not finding something there means it is gone. */
function couldSee(r: Report, path: string): boolean {
  if (r.status === "complete") return true;
  if (r.status !== "partial") return false;
  if (r.targetType === "url") return r.coverage.pages?.includes(path) ?? false;
  return !r.coverage.missed.some((m) => m.path === path || m.path.startsWith("("));
}

export const isAffected = (k: Known[]): boolean => k.some((x) => x.severity === "critical" || x.severity === "error");

/**
 * Compares a readable scan with what was known. The first scan only sets the baseline. A finding counts as fixed only when
 * this scan read the places where it used to be; otherwise it is carried over.
 */
export function compare(
  baseline: Known[] | null,
  r: Report,
  alertedUpgrades: string[],
  registry: Registry = REGISTRY,
): { baseline: Known[]; changes: Changes } {
  const now = r.findings.map(known);
  const before = new Map((baseline ?? []).map((k) => [k.fingerprint, k]));
  const seen = new Set(now.map((k) => k.fingerprint));
  const gone = (baseline ?? []).filter((k) => !seen.has(k.fingerprint));
  const fixed = gone.filter((k) => k.paths.every((p) => couldSee(r, p)));
  const carried = gone.filter((k) => !fixed.includes(k));
  const affecting = new Set(r.findings.map((f) => f.upgradeId));
  const upgrades = registry.upgrades
    .filter((u) => u.status === "scheduled" && u.height !== null && affecting.has(u.id) && !alertedUpgrades.includes(u.id))
    .map((u) => ({ id: u.id, name: u.name, height: u.height!, date: u.date }));
  return {
    baseline: [...now, ...carried],
    changes: {
      new: baseline ? now.filter((k) => ALERTING.includes(k.severity) && !before.has(k.fingerprint)) : [],
      worse: baseline
        ? now.filter((k) => {
            const b = before.get(k.fingerprint);
            return b !== undefined && ALERTING.includes(k.severity) && rank(k.severity) < rank(b.severity);
          })
        : [],
      fixed: fixed.filter((k) => ALERTING.includes(k.severity)),
      upgrades,
    },
  };
}
export const hasChanges = (c: Changes): boolean => c.new.length + c.worse.length + c.fixed.length + c.upgrades.length > 0;
