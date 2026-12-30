import { describe, expect, it } from "vitest";
import tex from "./vectors/zip_0320.json" with { type: "json" };
import { checkAddress, REGISTRY, type Registry } from "../src/index.ts";
import { ADDR, expiring, NOW, NU8, R0, R2 } from "./helpers.ts";

const rules = (a: string, height = NU8 + 30_000, registry?: Registry) =>
  checkAddress(a, { height, time: NOW, ...(registry ? { registry } : {}) }).issues.map((i) => i.ruleId);

describe("official ZIP 316 vectors", () => {
  // Each Sapling key takes a quarter of a second to validate, so the vectors run in small groups.
  it.each([0, 1, 2, 3])("gives Revision 0 vectors the rule their receivers call for (group %i)", (n) => {
    for (const v of R0.filter((_, i) => i % 4 === n)) {
      const got = rules(v.address);
      const t = v.p2pkh || v.p2sh;
      if (v.orchard) expect(got, v.address).toEqual([]);
      else if (v.sapling) expect(got, v.address).toEqual([t ? "ZLC013" : "ZLC001", "ZLC011"]);
    }
  });
  it.each([0, 1, 2, 3])("decodes Revision 2 vectors (group %i)", (n) => {
    for (const v of R2.filter((_, i) => i % 4 === n)) expect(checkAddress(v.address, { height: NU8, time: 0 }).valid, v.address).toBe(true);
  });
  it("has all the vectors", () => expect([R0.length, R2.length]).toEqual([60, 60]));
  it("treats ZIP 320 vectors as public but payable", () => {
    for (const row of tex.slice(2)) {
      expect(rules(row[2] as string)).toEqual(["ZLC010"]);
      expect(rules(row[0] as string)).toEqual(["ZLC010"]);
    }
  });
});

describe("NU8 boundary", () => {
  for (const [name, a, id] of [
    ["zs1", ADDR.zs1, "ZLC001"],
    ["Sapling-only UA", ADDR.uaSapling, "ZLC001"],
    ["Sapling + transparent UA", ADDR.uaSaplingT, "ZLC013"],
  ] as const) {
    it(`${name}: fine one block before, reported at NU8 and after`, () => {
      expect(rules(a, NU8 - 1)).not.toContain(id);
      expect(rules(a, NU8 - 1)).toContain("ZLC011"); // NU8 itself is still ahead
      expect(rules(a, NU8)).toContain(id);
      expect(rules(a, NU8 + 1)).toContain(id);
    });
  }
  it("never touches addresses with an Orchard receiver", () => {
    for (const h of [NU8 - 1, NU8, NU8 + 1]) for (const a of [ADDR.uaOrchard, ADDR.uaAll]) expect(rules(a, h)).toEqual([]);
  });
  it("says an older address with a transparent receiver is paid in public (ZIP 316, changed 2026-12-29)", () => {
    const before = checkAddress(ADDR.uaSaplingT, { height: NU8 - 1, time: NOW }).verdicts;
    expect([before.ironwood?.lands, before.transparent?.lands]).toEqual(["sapling", "sapling"]);
    const after = checkAddress(ADDR.uaSaplingT, { height: NU8, time: NOW }).verdicts;
    for (const v of [after.ironwood, after.transparent]) expect(v).toMatchObject({ verdict: "pay_public", lands: "transparent", fallback: true });
    expect(after.sapling).toMatchObject({ verdict: "pay", lands: "sapling" });
  });
  it("switches Sprout on at Canopy", () => {
    expect(rules(ADDR.sprout, 1_046_399)).toEqual([]);
    expect(rules(ADDR.sprout, 1_046_400)).toEqual(["ZLC003"]);
  });
});

describe("expiry", () => {
  const h = NU8 + 30_000;
  it("handles heights", () => {
    expect(rules(expiring({ height: h - 1 }), h)).toEqual(["ZLC004"]);
    expect(rules(expiring({ height: h + 1000 }), h)).toEqual(["ZLC005"]);
    expect(rules(expiring({ height: h + (60 * 86400) / 25 }), h)).toEqual(["ZLC005"]);
    expect(rules(expiring({ height: h + (60 * 86400) / 25 + 5000 }), h)).toEqual([]);
  });
  it("handles times", () => {
    expect(rules(expiring({ time: NOW - 10 }), h)).toEqual(["ZLC004"]);
    expect(rules(expiring({ time: NOW + 30 * 86400 }), h)).toEqual(["ZLC005"]);
    expect(rules(expiring({ time: NOW + 90 * 86400 }), h)).toEqual([]);
  });
});

describe("the proposed Sapling pause", () => {
  const withPause = (patch: object): Registry => ({ ...REGISTRY, upgrades: REGISTRY.upgrades.map((u) => (u.id === "sapling-pause" ? { ...u, ...patch } : u)) });
  it("is only a notice while proposed", () => {
    const r = checkAddress(ADDR.zs1, { height: NU8 + 1e6, time: NOW });
    expect(r.issues.map((i) => i.ruleId)).toEqual(["ZLC001", "ZLC011"]);
    expect(r.verdicts.sapling?.verdict).toBe("pay");
  });
  it("freezes Sapling only once it has a confirmed height", () => {
    const reg = withPause({ status: "scheduled", height: NU8 + 500 });
    expect(checkAddress(ADDR.zs1, { height: NU8 + 499, time: NOW, registry: reg }).verdicts.sapling?.verdict).toBe("pay");
    const after = checkAddress(ADDR.zs1, { height: NU8 + 500, time: NOW, registry: reg });
    expect(after.verdicts.sapling?.verdict).not.toBe("pay");
    expect(after.issues[0]?.detail).toMatch(/not even people holding Sapling/);
  });
  it("leaves an address with a transparent receiver payable in public", () => {
    const reg = withPause({ status: "active", height: NU8 + 500 });
    expect(rules(ADDR.uaSaplingT, NU8 + 500, reg)).toEqual(["ZLC013"]);
  });
  it("disappears when withdrawn", () => expect(rules(ADDR.zs1, NU8, withPause({ status: "withdrawn" }))).toEqual(["ZLC001"]));
});

it("rejects a mistyped address and never calls it a finding", () => {
  const typo = `${ADDR.zs1.slice(0, -1)}${ADDR.zs1.endsWith("q") ? "p" : "q"}`;
  expect(checkAddress(typo, { height: NU8, time: NOW })).toMatchObject({ valid: false, issues: [] });
});
