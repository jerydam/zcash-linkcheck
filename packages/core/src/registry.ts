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
}

export interface RpcMethod {
  name: string;
  status: "implemented" | "altered" | "not_yet" | "not_planned" | "omitted";
  registered: boolean;
  replacement?: string;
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
