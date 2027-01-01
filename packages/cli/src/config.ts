import { readFile } from "node:fs/promises";
import { matchesGlob } from "node:path";
import { type FailOn, newerRules, parsePack, type Registry, REGISTRY, type Report, RULES } from "@zcash-linkcheck/core";

export interface Ignore {
  rule: string;
  path?: string;
  subject?: string;
  reason: string;
}
export interface Config {
  failOn?: FailOn;
  includeTests?: boolean;
  /** A rules file, relative to the config file. */
  rules?: string;
  ignore: Ignore[];
}

/** Reads the config file. Every ignore must say why. */
export function parseConfig(text: string): Config {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("the config file is not valid JSON");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("the config file must hold a JSON object");
  const c = raw as Record<string, unknown>;
  for (const k of Object.keys(c))
    if (!["failOn", "includeTests", "rules", "ignore", "$schema"].includes(k)) throw new Error(`the config file has an unknown setting "${k}"`);
  const { failOn, includeTests, rules } = c;
  if (failOn !== undefined && failOn !== "error" && failOn !== "warning" && failOn !== "never") throw new Error("failOn must be error, warning or never");
  if (includeTests !== undefined && typeof includeTests !== "boolean") throw new Error("includeTests must be true or false");
  if (rules !== undefined && (typeof rules !== "string" || !rules)) throw new Error("rules must be the path of a rules file");
  const list = c["ignore"] ?? [];
  if (!Array.isArray(list)) throw new Error("ignore must be a list");
  const ignore = list.map((e: Partial<Ignore> | null, i): Ignore => {
    const at = `ignore entry ${i + 1}`;
    if (!e || typeof e.rule !== "string" || !(e.rule in RULES)) throw new Error(`${at} needs a rule such as "ZLC010"`);
    if (typeof e.reason !== "string" || e.reason.trim().length < 5) throw new Error(`${at} needs a reason`);
    for (const k of ["path", "subject"] as const) if (e[k] !== undefined && typeof e[k] !== "string") throw new Error(`${at}: ${k} must be text`);
    return { rule: e.rule, reason: e.reason, ...(e.path ? { path: e.path } : {}), ...(e.subject ? { subject: e.subject } : {}) };
  });
  return { ignore, ...(failOn ? { failOn } : {}), ...(includeTests !== undefined ? { includeTests } : {}), ...(rules ? { rules } : {}) };
}

/** Removes ignored locations; a finding with none left moves to the ignored list. */
export function applyIgnores(r: Report, ignores: Ignore[]): Report {
  const ignored = [...r.ignored];
  const findings = r.findings.flatMap((f) => {
    let reason = "";
    const locations = f.locations.filter((l) => {
      const hit = ignores.find((i) => i.rule === f.ruleId && (!i.subject || i.subject === f.subject) && (!i.path || matchesGlob(l.path, i.path)));
      if (hit) reason = hit.reason;
      return !hit;
    });
    if (locations.length) return [{ ...f, locations }];
    ignored.push({ ruleId: f.ruleId, subject: f.subject, reason });
    return [];
  });
  return { ...r, findings, ignored };
}

/** Loads a rules file. Without one, or if it is older than the tool, the built-in rules apply. */
export async function loadRules(path: string | undefined, warn: (s: string) => void): Promise<Registry> {
  if (!path) return REGISTRY;
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    throw new Error(`can't read the rules file ${path}`);
  }
  const pack = parsePack(text);
  const used = newerRules(pack);
  if (used !== pack) warn(`The rules file (${pack.version}) is older than this tool's own rules (${REGISTRY.version}), which are used instead.`);
  return used;
}
