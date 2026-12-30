import type { Decoded, Verdict } from "zcash-send-guard";
import { decode, payability } from "./decode.ts";
import { activeUpgrade, freezeHeights, type Registry, REGISTRY, type Upgrade, upcoming } from "./registry.ts";
import type { RuleId } from "./types.ts";

/** Seconds between blocks since NU7 (ZIP 218). */
export const BLOCK_SECONDS = 25;
const EXPIRY_WARNING_DAYS = 60;

export interface AddressContext {
  height: number;
  /** Unix seconds. */
  time: number;
  registry?: Registry;
}

export interface AddressIssue {
  ruleId: RuleId;
  upgrade?: Upgrade;
  /** Extra detail for this address, added to the rule's explanation. */
  detail?: string;
}

export interface AddressCheck {
  valid: boolean;
  error?: string;
  network?: "main" | "test";
  kind?: string;
  receivers: string[];
  issues: AddressIssue[];
  verdicts: Partial<Record<"transparent" | "sapling" | "ironwood" | "coinbase", Verdict>>;
}

const RECEIVER_NAMES: Record<string, string> = {
  p2pkh: "transparent",
  p2sh: "transparent",
  sapling: "Sapling",
  orchard: "Orchard",
  pq: "post-quantum transparent",
};

const canPay = (v: Verdict | undefined): boolean => v !== undefined && v.verdict.startsWith("pay");

export function describeReceivers(d: Decoded): string[] {
  if (!d.ok) return [];
  if (d.kind === "unified") return Object.keys(d.receivers).map((k) => RECEIVER_NAMES[k] ?? k);
  if (d.kind === "sapling") return ["Sapling"];
  if (d.kind === "sprout") return ["Sprout"];
  return ["transparent"];
}

/** Checks one address. All payability decisions come from zcash-send-guard; this only names them. */
export function checkAddress(address: string, ctx: AddressContext): AddressCheck {
  const reg = ctx.registry ?? REGISTRY;
  const decoded = decode(address);
  if (!decoded.ok)
    return { valid: false, error: decoded.error, ...(decoded.network ? { network: decoded.network } : {}), receivers: [], issues: [], verdicts: {} };
  const issues: AddressIssue[] = [];
  const verdicts = payability(address, decoded, { network: decoded.network, height: ctx.height, time: ctx.time, freezeHeights: freezeHeights(reg) });
  const out: AddressCheck = { valid: true, network: decoded.network, kind: decoded.kind, receivers: describeReceivers(decoded), issues, verdicts };
  if (decoded.network === "test") return out; // only ZLC007 applies, and that depends on where it is shown

  if (decoded.kind === "sprout") {
    const upgrade = activeUpgrade(reg, "ZLC003", ctx.height);
    if (upgrade) issues.push({ ruleId: "ZLC003", upgrade });
    return out;
  }
  const ordinary = [verdicts.ironwood, verdicts.transparent];
  if (ordinary.some((v) => v?.verdict === "expired")) {
    issues.push({ ruleId: "ZLC004" });
    return out;
  }
  if (decoded.kind === "unified") {
    const days: number[] = [];
    if (decoded.expiryHeight !== undefined) days.push(((decoded.expiryHeight - ctx.height) * BLOCK_SECONDS) / 86400);
    if (decoded.expiryTime !== undefined) days.push(Number(decoded.expiryTime - BigInt(ctx.time)) / 86400);
    const left = Math.min(...days);
    if (left <= EXPIRY_WARNING_DAYS) issues.push({ ruleId: "ZLC005", detail: `It expires in about ${Math.max(0, Math.floor(left))} days.` });
  }

  const saplingFirst = decoded.kind === "sapling" || (decoded.kind === "unified" && decoded.receivers.sapling !== undefined && !decoded.receivers.orchard);
  if (saplingFirst) {
    // A wallet skips a Sapling receiver it may not pay and uses the transparent one, in public (ZIP 316, changed 2026-12-29).
    const publicInstead = ordinary.some((v) => v?.verdict === "pay_public" && v.fallback === true);
    const ruleId: RuleId = publicInstead ? "ZLC013" : "ZLC001";
    const upgrade = activeUpgrade(reg, ruleId, ctx.height);
    if (upgrade && publicInstead) issues.push({ ruleId, upgrade });
    else if (upgrade && !ordinary.some(canPay)) {
      const detail = canPay(verdicts.sapling) ? undefined : "While the Sapling pool is frozen, not even people holding Sapling funds can pay it.";
      issues.push(detail ? { ruleId, upgrade, detail } : { ruleId, upgrade });
    }
    for (const u of upcoming(reg, "sapling-first", ctx.height)) issues.push({ ruleId: "ZLC011", upgrade: u });
  } else if (ordinary.some((v) => v?.verdict === "pay_public" || v?.verdict === "pay_two_steps") && !ordinary.some((v) => v?.verdict === "pay")) {
    issues.push({ ruleId: "ZLC010" });
  }
  return out;
}
