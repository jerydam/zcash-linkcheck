import type { Decoded } from "zcash-send-guard";
import { decode } from "./decode.ts";

export interface Payment {
  index: number;
  address: string;
  decoded: Decoded;
  amount?: string;
}
export type UriResult = { ok: true; payments: Payment[] } | { ok: false; error: string; payments: Payment[] };

const MAX_ZATOSHI = 21_000_000n * 100_000_000n;
const QCHARS = /^(?:[A-Za-z0-9\-._~!$'()*+,;:@]|%[0-9A-Fa-f]{2})*$/;
const KNOWN = new Set(["address", "amount", "req-asset", "label", "memo", "message"]);

const isTransparent = (d: Decoded): boolean => d.ok && (d.kind === "p2pkh" || d.kind === "p2sh" || d.kind === "tex");

function checkAmount(v: string): string | null {
  if (!/^\d+(?:\.\d{1,8})?$/.test(v)) return "the amount must be a plain number with a dot and at most 8 decimals, such as 1.25";
  const [whole = "0", frac = ""] = v.split(".");
  if (whole.replace(/^0+/, "").length > 8 || BigInt(whole) * 100_000_000n + BigInt(frac.padEnd(8, "0")) > MAX_ZATOSHI)
    return "the amount is more than 21 million ZEC";
  return null;
}

/** Parses a ZIP 321 payment URI strictly: anything a wallet must reject is an error. */
export function parsePaymentUri(uri: string): UriResult {
  const payments: Payment[] = [];
  const fail = (error: string): UriResult => ({ ok: false, error, payments });
  if (!/^zcash:/i.test(uri)) return fail("it doesn't start with zcash:");
  const rest = uri.slice(6);
  if (rest.startsWith("//")) return fail("remove the // after zcash:");
  const q = rest.indexOf("?");
  const head = q < 0 ? rest : rest.slice(0, q);
  const query = q < 0 ? "" : rest.slice(q + 1);
  if (head === "" && q < 0) return fail("it has no address");

  const slots = new Map<number, Map<string, string>>();
  const set = (index: number, key: string, value: string): boolean => {
    const slot = slots.get(index) ?? new Map<string, string>();
    slots.set(index, slot);
    if (slot.has(key)) return false;
    slot.set(key, value);
    return true;
  };
  if (head !== "") {
    if (!/^[A-Za-z0-9]+$/.test(head)) return fail("the address has characters that aren't allowed");
    set(0, "address", head);
  }
  for (const part of query.split("&")) {
    if (part === "") continue;
    const eq = part.indexOf("=");
    const name = eq < 0 ? part : part.slice(0, eq);
    const value = eq < 0 ? "" : part.slice(eq + 1);
    const m = /^([A-Za-z][A-Za-z0-9+-]*)(?:\.([1-9]\d{0,3}))?$/.exec(name);
    if (!m) return fail(`"${name.slice(0, 40)}" isn't a valid parameter name`);
    const key = m[1]!;
    const label = name.slice(0, 40);
    if (key === "amount") {
      const bad = checkAmount(value);
      if (bad) return fail(bad);
    } else if (key === "memo" || key === "req-asset") {
      if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) return fail(`"${label}" must be base64url text without = signs`);
      if (key === "memo" && Math.floor((value.length * 3) / 4) > 512) return fail("the memo is longer than 512 bytes");
    } else if (key === "address") {
      if (!/^[A-Za-z0-9]+$/.test(value)) return fail("an address has characters that aren't allowed");
    } else if (!QCHARS.test(value)) return fail(`"${label}" has characters that must be percent-encoded`);
    if (key.startsWith("req-") && !KNOWN.has(key)) return fail(`"${label}" is a required parameter that wallets don't know`);
    if (!set(m[2] ? Number(m[2]) : 0, key, value)) return fail(`"${label}" appears twice for the same payment`);
  }
  if (slots.size === 0) return fail("it has no address");
  for (const [index, slot] of [...slots].sort((a, b) => a[0] - b[0])) {
    const address = slot.get("address");
    if (address === undefined) return fail(index === 0 ? "it has no address" : `payment ${index} has no address`);
    const decoded = decode(address);
    const payment: Payment = { index, address, decoded };
    const amount = slot.get("amount");
    if (amount !== undefined) payment.amount = amount;
    payments.push(payment);
  }
  for (const p of payments) {
    const slot = slots.get(p.index)!;
    const which = payments.length > 1 ? ` in payment ${p.index}` : "";
    if (!p.decoded.ok) return fail(`the address${which} is not a Zcash address, or it was mistyped`);
    if (slot.has("memo") && isTransparent(p.decoded)) return fail(`a memo can't be sent to a transparent address${which}`);
    if (slot.has("amount") && slot.has("req-asset")) return fail(`amount and req-asset can't be used together${which}`);
    if (slot.has("req-asset") && !(p.decoded.kind === "unified" && p.decoded.receivers.orchard))
      return fail(`a custom asset needs a unified address with an Orchard receiver${which}`);
  }
  return { ok: true, payments };
}
