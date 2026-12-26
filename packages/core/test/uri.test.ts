import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parsePaymentUri, scanDocuments } from "../src/index.ts";
import { ADDR, file, NOW, NU8 } from "./helpers.ts";

const ZT = "ztestsapling10yy2ex5dcqkclhc7z7yrnjq2z6feyjad56ptwlfgmy77dmaqqrl9gyhprdx59qgmsnyfska2kez";
const TM = "tmEZhbWHTpdKMw5it8YDspUXSMGQyFwovpU";
const err = (u: string) => {
  const r = parsePaymentUri(u);
  return r.ok ? "" : r.error;
};

describe("ZIP 321", () => {
  it("accepts the ZIP's valid examples", () => {
    expect(parsePaymentUri(`zcash:${ZT}?amount=1&memo=VGhpcyBpcyBhIHNpbXBsZSBtZW1vLg&message=Thank%20you%20for%20your%20purchase`)).toMatchObject({ ok: true });
    const two = parsePaymentUri(
      `zcash:?address=${TM}&amount=123.456&address.1=${ZT}&amount.1=0.789&memo.1=VGhpcyBpcyBhIHVuaWNvZGUgbWVtbyDinKjwn6aE8J-PhvCfjok`,
    );
    expect(two.ok && two.payments.map((p) => [p.index, p.amount])).toEqual([
      [0, "123.456"],
      [1, "0.789"],
    ]);
  });
  it("rejects bad amounts named in the ZIP", () => {
    for (const a of ["50,000.00", "50,00", "50.", ".5", "0.123456789", "21000001", "-1", "1e3", ""])
      expect(err(`zcash:${ADDR.uaOrchard}?amount=${a}`), a).not.toBe("");
    for (const a of ["50.00", "050", "00.500", "21000000"]) expect(err(`zcash:${ADDR.uaOrchard}?amount=${a}`), a).toBe("");
  });
  it("rejects structural mistakes", () => {
    const u = ADDR.uaOrchard;
    expect(err(`zcash://${u}`)).toMatch(/\/\//);
    expect(err(`zcash:?amount=1`)).toMatch(/no address/);
    expect(err(`zcash:${u}?amount=1&amount=2`)).toMatch(/twice/);
    expect(err(`zcash:${u}?address=${u}`)).toMatch(/twice/);
    expect(err(`zcash:${u}?amount.1=2`)).toMatch(/payment 1 has no address/);
    expect(err(`zcash:${u}?amount.01=2`)).toMatch(/parameter name/);
    expect(err(`zcash:${u}?req-thing=1`)).toMatch(/don't know/);
    expect(err(`zcash:${u}?memo=a+b`)).toMatch(/base64url/);
    expect(err(`zcash:${u}?memo=${"A".repeat(700)}`)).toMatch(/512/);
    expect(err(`zcash:${u}?label=a b`)).toMatch(/percent-encoded/);
    expect(err(`zcash:${ADDR.t1}?memo=AAAA`)).toMatch(/memo/);
    expect(err(`zcash:${u.slice(0, -1)}`)).toMatch(/mistyped/);
    expect(err(`zcash:${u}?future=1&other`)).toBe("");
  });
  it("never throws, and scanning arbitrary text never throws or invents findings", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 300 }), (s) => void parsePaymentUri(`zcash:${s}`)),
      { numRuns: 2000 },
    );
    await fc.assert(
      fc.property(
        fc.array(fc.oneof(fc.string(), fc.constantFrom("zcash:", "zs1", "u1", "t1", "&amp;", "<a href='", "'>", "zcashd", "?amount=", "\n", ".1="))),
        (parts) => {
          const text = parts.join("");
          for (const p of ["a.html", "a.js", "a.md"])
            expect(scanDocuments([file(p, text)], { height: NU8, time: NOW }).findings.filter((f) => !["ZLC009"].includes(f.ruleId))).toEqual([]);
        },
      ),
      { numRuns: 1000 },
    );
  });
  it("round-trips any list of payments", async () => {
    const addr = fc.constantFrom(ADDR.uaOrchard, ADDR.zs1, ADDR.t1, ADDR.uaSaplingT);
    await fc.assert(
      fc.property(
        fc.uniqueArray(fc.record({ i: fc.integer({ min: 1, max: 9999 }), a: addr, z: fc.integer({ min: 0, max: 20_999_999 }) }), {
          selector: (x) => x.i,
          minLength: 1,
          maxLength: 8,
        }),
        (ps) => {
          const r = parsePaymentUri(`zcash:?${ps.map((p) => `address.${p.i}=${p.a}&amount.${p.i}=${p.z}.5`).join("&")}`);
          expect(r.ok && r.payments.map((p) => p.address)).toEqual([...ps].sort((x, y) => x.i - y.i).map((p) => p.a));
        },
      ),
    );
  });
});
