import { type Report, scanDocuments } from "@zcash-linkcheck/core";
import { describe, expect, it } from "vitest";
import { ADDR, file, NOW, NU8, page, wif } from "../../core/test/helpers.ts";
import { draft } from "../../../scripts/owner-notes.ts";

const note = (docs: Parameters<typeof scanDocuments>[0], today = "2027-01-02") =>
  draft({ target: "https://x.example", findings: scanDocuments(docs, { height: NU8 + 30_000, time: NOW }).findings } as Report, today);

describe("owner notes", () => {
  const donate = page("https://x.example/donate", `<p>Donate with Zcash:</p><code>${ADDR.zs1}</code>`);
  it("puts the payment page first and gives the place and the fix", () => {
    const n = note([file("src/a.py", "rpc.z_getbalance(a)"), donate])!;
    expect(n.rank).toBe(0);
    expect(n.text.indexOf(ADDR.zs1)).toBeLessThan(n.text.indexOf("z_getbalance\n"));
    expect(n.text).toMatch(/Where: https:\/\/x\.example\/donate, line 1\n {2}Fix: Create a new unified address/);
  });
  it("calls the pause a proposal, and only before its date", () => {
    expect(note([donate])!.text).toMatch(/proposal[\s\S]*isn't decided/);
    expect(note([donate], "2027-01-12")!.text).not.toMatch(/12 January/);
  });
  it("never repeats a key or says where it is", () => {
    const key = wif(3);
    const t = note([file("src/zcash.js", `const zcashKey = "${key}"`)])!.text;
    expect(t).not.toContain(key);
    expect(t).not.toContain("src/zcash.js");
  });
  it("writes nothing for warnings, documentation or a clean target", () => {
    expect(note([file("README.md", `Donate? No, an example: rpc.z_getbalance(a)`)])).toBeNull();
    expect(note([file("a.js", "ok")])).toBeNull();
  });
});
