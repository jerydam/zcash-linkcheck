import heights from "../../../rules/heights.json" with { type: "json" };
import rpc from "../../../rules/rpc-methods.json" with { type: "json" };
import upgrades from "../../../rules/upgrades.json" with { type: "json" };
import type { RuleId } from "./types.ts";

export type UpgradeStatus = "proposed" | "scheduled" | "active" | "withdrawn";
export type Impact = "sprout" | "sapling-first" | "zcashd";

export interface Upgrade {
  id: string;
  name: string;
  status: UpgradeStatus;
  network: "main" | "test";
  height: number | null;
  date: string | null;
  affects: RuleId[];
  sources: string[];
  summary: string;
  lastChecked: string;
  /** What it breaks, so upcoming entries can be matched to findings. */
  impact: Impact | null;
  freezesPool?: "sapling" | "orchard" | "ironwood";
}

export interface Registry {
  version: string;
  upgrades: Upgrade[];
  /** Status of zcashd's methods. Left out, the built-in list applies. */
  methods?: RpcMethod[];
}

export interface RpcMethod {
  name: string;
  status: "implemented" | "altered" | "not_yet" | "not_planned" | "omitted";
  registered: boolean;
  replacement?: string;
}

/** Upgrade and method data in one file, so that it can be newer than the tool. Made by scripts/rule-pack.ts. */
interface RulePack {
  format: 1;
  version: string;
  upgrades: Upgrade[];
  rpcMethods: RpcMethod[];
}

const STATUSES = ["proposed", "scheduled", "active", "withdrawn"];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns every problem in a registry. An empty list means it is valid. */
export function validateRegistry(input: unknown): string[] {
  const errors: string[] = [];
  const reg = input as Partial<Registry> | null;
  if (!reg || typeof reg.version !== "string" || !Array.isArray(reg.upgrades)) return ["registry needs a version and a list of upgrades"];
  const seen = new Set<string>();
  for (const u of reg.upgrades as Partial<Upgrade>[]) {
    const id = u.id ?? "(no id)";
    const bad = (why: string) => errors.push(`${id}: ${why}`);
    if (!u.id || seen.has(u.id)) bad("missing or repeated id");
    seen.add(id);
    if (!u.name || !u.summary) bad("needs a name and a summary");
    if (!STATUSES.includes(u.status ?? "")) bad("unknown status");
    if (u.network !== "main" && u.network !== "test") bad("unknown network");
    if (u.height !== null && !(Number.isInteger(u.height) && (u.height as number) > 0)) bad("height must be a positive whole number or null");
    if ((u.status === "active" || u.status === "scheduled") && u.height == null) bad(`${u.status} needs a confirmed height`);
    if (u.date !== null && !ISO_DATE.test(u.date ?? "")) bad("date must be YYYY-MM-DD or null");
    if (!ISO_DATE.test(u.lastChecked ?? "")) bad("needs a last-checked date");
    if (!Array.isArray(u.affects) || u.affects.some((r) => !/^ZLC\d{3}$/.test(r))) bad("affects must list rule IDs");
    if (!Array.isArray(u.sources) || u.sources.length === 0 || u.sources.some((s) => !/^https:\/\/\S+$/.test(s))) bad("needs at least one https source");
  }
  return errors;
}

export const REGISTRY = upgrades as Registry;
export const RPC_METHODS = rpc.methods as RpcMethod[];
export const HEIGHT_CONFIG = heights;

/** An upgrade is in effect only when it is marked active and the chain has reached it. */
export const inEffect = (u: Upgrade, height: number): boolean => u.status === "active" && u.height !== null && height >= u.height;

/** The entry that switches a rule on at this height, if any. */
export function activeUpgrade(reg: Registry, rule: RuleId, height: number): Upgrade | undefined {
  return reg.upgrades.find((u) => u.network === "main" && u.affects.includes(rule) && inEffect(u, height));
}

/** Upgrades still ahead of this height that would affect the given kind of target. */
export function upcoming(reg: Registry, impact: Impact, height: number): Upgrade[] {
  return reg.upgrades.filter((u) => u.network === "main" && u.impact === impact && u.status !== "withdrawn" && !inEffect(u, height));
}

/** Freeze heights for zcash-send-guard. A proposal never counts, and neither does a freeze without a height. */
export function freezeHeights(reg: Registry): Partial<Record<"sapling" | "orchard" | "ironwood", number>> {
  const out: Partial<Record<"sapling" | "orchard" | "ironwood", number>> = {};
  for (const u of reg.upgrades) {
    if (u.network === "main" && u.freezesPool && u.height !== null && (u.status === "scheduled" || u.status === "active")) out[u.freezesPool] = u.height;
  }
  return out;
}

const METHOD_STATUSES = ["implemented", "altered", "not_yet", "not_planned", "omitted"];
const IMPACTS = ["sprout", "sapling-first", "zcashd"];
const POOLS = ["sapling", "orchard", "ironwood"];
const MAX_PACK = 500_000;
const VERSION = /^(\d{4}-\d{2}-\d{2})\.(\d{1,4})$/;
/** Text from a pack ends up in terminals and reports, so it may hold no control characters. */
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max && !/\p{C}/u.test(v);

export function serializePack(): string {
  const pack: RulePack = { format: 1, version: REGISTRY.version, upgrades: REGISTRY.upgrades, rpcMethods: RPC_METHODS };
  return `${JSON.stringify(pack, null, 1)}\n`;
}

/** Negative if a is older than b. Both must be rule versions such as 2027-01-01.1. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [VERSION.exec(a), VERSION.exec(b)];
  if (!x || !y) throw new Error("not a rule version");
  return x[1]!.localeCompare(y[1]!) || Number(x[2]) - Number(y[2]);
}

/** Reads a rule pack from outside. Throws with a reason if anything in it is not as expected. */
export function parsePack(text: string): Registry {
  if (text.length > MAX_PACK) throw new Error("the rules file is too large");
  let p: Partial<RulePack> | null;
  try {
    p = JSON.parse(text) as Partial<RulePack> | null;
  } catch {
    throw new Error("the rules file is not valid JSON");
  }
  if (typeof p !== "object" || p === null || Array.isArray(p)) throw new Error("the rules file must hold a JSON object");
  if (p.format !== 1) throw new Error("the rules file has a format this version can't read. Update the tool");
  if (typeof p.version !== "string" || !VERSION.test(p.version)) throw new Error("the rules file needs a version such as 2027-01-01.1");
  if (!Array.isArray(p.upgrades) || p.upgrades.length === 0 || p.upgrades.some((u) => typeof u !== "object" || u === null))
    throw new Error("the rules file needs a list of upgrades");
  const problems = validateRegistry({ version: p.version, upgrades: p.upgrades });
  for (const u of p.upgrades) {
    if (!isText(u.id, 60) || !isText(u.name, 200) || !isText(u.summary, 1000) || u.sources?.some?.((s) => !isText(s, 500)))
      problems.push("an upgrade has unreadable text");
    if (u.impact !== null && !IMPACTS.includes(u.impact)) problems.push(`${u.id}: unknown impact. Update the tool`);
    if (u.freezesPool !== undefined && !POOLS.includes(u.freezesPool)) problems.push(`${u.id}: unknown pool. Update the tool`);
  }
  // Losing a rule would turn a broken address into a clean result.
  for (const known of REGISTRY.upgrades) if (!p.upgrades.some((u) => u.id === known.id)) problems.push(`${known.id}: missing`);
  const methods = p.rpcMethods;
  if (!Array.isArray(methods) || methods.length === 0) problems.push("it needs a list of methods");
  else {
    for (const m of methods)
      if (
        typeof m !== "object" ||
        m === null ||
        !/^[a-z][a-z0-9_]{1,60}$/.test(m.name) ||
        !METHOD_STATUSES.includes(m.status) ||
        m.registered !== (m.status === "implemented" || m.status === "altered") ||
        (m.replacement !== undefined && !isText(m.replacement, 300))
      )
        problems.push("a method entry is not valid");
  }
  if (problems.length) throw new Error(`the rules file is not valid: ${problems.slice(0, 3).join("; ")}`);
  return { version: p.version, upgrades: p.upgrades, methods: methods! };
}

/** The newer of a pack and the built-in rules, so that an old pack can't undo an update of the tool. */
export const newerRules = (pack: Registry): Registry => (compareVersions(pack.version, REGISTRY.version) < 0 ? REGISTRY : pack);
