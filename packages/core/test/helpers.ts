import { bech32, createBase58check, hex } from "@scure/base";
import { sha256 } from "@noble/hashes/sha2.js";
import { encodeUnified } from "zcash-send-guard";
import r0 from "./vectors/unified_address.json" with { type: "json" };
import r2 from "./vectors/unified_address_r2.json" with { type: "json" };
import type { Document } from "../src/types.ts";

/* Every receiver here comes from zcash-test-vectors; see docs/SOURCES.md. */
type Row = (string | number | null)[];
export const R0 = (r0 as Row[]).slice(2).map(([p2pkh, p2sh, sapling, orchard, , , address]) => ({ p2pkh, p2sh, sapling, orchard, address: address as string }));
export const R2 = (r2 as Row[]).slice(2).map(([p2pkh, p2sh, sapling, orchard, expiryHeight, expiryTime, address]) => ({
  p2pkh,
  p2sh,
  sapling,
  orchard,
  expiryHeight,
  expiryTime,
  address: address as string,
}));

const first = R0.find((r) => r.sapling && r.p2pkh)!;
const orch = R0.find((r) => r.orchard)!;
const un = (s: unknown) => hex.decode(s as string);
const b58 = createBase58check(sha256);
const saplingItem = { typecode: 2, data: un(first.sapling) };
const orchardItem = { typecode: 3, data: un(orch.orchard) };
const t1Item = { typecode: 0, data: un(first.p2pkh) };

export const NU8 = 3_685_000;
export const NOW = 1_798_200_000; // 2026-12-25
export const ADDR = {
  zs1: bech32.encodeFromBytes("zs", un(first.sapling)),
  ztest: bech32.encodeFromBytes("ztestsapling", un(first.sapling)),
  uaSapling: encodeUnified("u", "main", [saplingItem]),
  uaSaplingT: encodeUnified("u", "main", [t1Item, saplingItem]),
  uaOrchard: encodeUnified("u", "main", [orchardItem]),
  uaAll: encodeUnified("u", "main", [t1Item, saplingItem, orchardItem]),
  utest: encodeUnified("u", "test", [orchardItem]),
  t1: b58.encode(Uint8Array.from([0x1c, 0xb8, ...un(first.p2pkh)])),
  tm: b58.encode(Uint8Array.from([0x1d, 0x25, ...un(first.p2pkh)])),
  tex: "tex10wur2u9clts5dcpu2vc6qg93uzyj7cca2xm732", // ZIP 320 vector
  // A Sprout address is two raw 32-byte keys behind a prefix, so any bytes make a well-formed one.
  sprout: b58.encode(Uint8Array.from([0x16, 0x9a, ...new Uint8Array(64).map((_, i) => i)])),
};
export function expiring(o: { height?: number; time?: number }): string {
  const items = [orchardItem];
  if (o.height !== undefined) {
    const d = new Uint8Array(4);
    new DataView(d.buffer).setUint32(0, o.height, true);
    items.push({ typecode: 0xe0, data: d });
  }
  if (o.time !== undefined) {
    const d = new Uint8Array(8);
    new DataView(d.buffer).setBigUint64(0, BigInt(o.time), true);
    items.push({ typecode: 0xe1, data: d });
  }
  return encodeUnified("zu", "main", items);
}
export const wif = (seed: number): string => b58.encode(Uint8Array.from([0x80, ...new Uint8Array(32).fill(seed), 1]));
export const saplingKey = (): string => bech32.encode("secret-extended-key-main", bech32.toWords(new Uint8Array(169).fill(7)), false);
export const file = (path: string, text: string): Document => ({ path, kind: "file", format: /\.html?$/.test(path) ? "html" : "text", text });
export const page = (url: string, text: string, qr?: Document["qr"]): Document => ({ path: url, kind: "web", format: "html", text, ...(qr ? { qr } : {}) });
