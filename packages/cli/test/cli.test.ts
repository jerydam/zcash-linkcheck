import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HeightInfo } from "@zcash-linkcheck/core";
import { currentHeight, HostLimiter, scanTarget, type Target } from "@zcash-linkcheck/fetchers";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADDR } from "../../core/test/helpers.ts";
import { FIXTURES, startSites, type TestServer } from "../../../test/site-server.ts";
import { parseList, runBatch } from "../src/batch.ts";
import { parseConfig } from "../src/config.ts";
import { main } from "../src/main.ts";

const H = "3715220";
const height: HeightInfo = { height: Number(H), source: "supplied", asOf: "2026-12-25" };
const dir = mkdtempSync(join(tmpdir(), "zlc-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const run = async (...args: string[]) => {
  let out = "";
  let err = "";
  const code = await main(
    args,
    (s) => (out += s),
    (s) => (err += s),
  );
  return { code, out, err };
};
const repo = (n: string) => join(FIXTURES, "repos", n);

describe("command line", () => {
  it("uses the documented exit codes, offline", async () => {
    const offline = http.request;
    http.request = (() => {
      throw new Error("network used");
    }) as typeof http.request;
    try {
      expect((await run("scan", repo("clean"), "--height", H)).code).toBe(0);
      expect((await run("scan", repo("broken"), "--height", H)).code).toBe(1);
      expect((await run("scan", repo("broken"), "--height", H, "--fail-on", "never")).code).toBe(0);
    } finally {
      http.request = offline;
    }
    for (const bad of [
      ["scan"],
      ["nope", "x"],
      ["scan", "x", "--format", "pdf"],
      ["scan", "x", "--bogus"],
      ["scan", repo("clean"), "--height", "-3"],
      ["batch", "x"],
      [],
    ])
      expect((await run(...bad)).code, bad.join(" ")).toBe(2);
  });
  it("checks single addresses", async () => {
    expect((await run("address", ADDR.uaOrchard, "--height", H)).code).toBe(0);
    expect((await run("address", ADDR.zs1, "--height", H)).out).toMatch(/ZLC001[\s\S]*not lost/);
    expect((await run("address", ADDR.zs1, "--height", "3684999")).code).toBe(0);
    expect((await run("address", ADDR.utest, "--height", H)).out).toContain("ZLC007");
    expect(await run("address", "zs1oops", "--height", H)).toMatchObject({ code: 2, out: expect.stringContaining("mistyped") });
  });
  it("lists rules and prints every format", async () => {
    expect((await run("rules")).out.match(/^ZLC\d{3}/gm)).toHaveLength(13);
    expect(JSON.parse((await run("scan", repo("broken"), "--height", H, "--format", "json")).out).findings.length).toBeGreaterThan(3);
    expect(JSON.parse((await run("scan", repo("broken"), "--height", H, "--format", "sarif")).out).version).toBe("2.1.0");
    expect((await run("scan", repo("broken"), "--height", H, "--format", "markdown")).out).toMatch(/^# Zcash check/);
  });
  it("applies ignores only with a reason", async () => {
    const cfg = join(dir, "c.json");
    writeFileSync(cfg, JSON.stringify({ ignore: ["ZLC001", "ZLC008", "ZLC009"].map((rule) => ({ rule, reason: "moving next week" })) }));
    const r = await run("scan", repo("broken"), "--height", H, "--config", cfg);
    expect(r.code).toBe(0);
    expect(r.out).toContain("moving next week");
    for (const bad of ['{"ignore":[{"rule":"ZLC001"}]}', '{"ignore":[{"rule":"X","reason":"because"}]}', "[]", "{", '{"typo":1}', '{"failOn":"x"}'])
      expect(() => parseConfig(bad), bad).toThrow();
  });
});

describe("fixtures", () => {
  let s: TestServer;
  beforeAll(async () => void (s = await startSites()));
  afterAll(() => s.close());
  const opts = () => ({
    policy: s.policy,
    limiter: new HostLimiter(0),
    height,
    archiveBase: s.url("archive").replace(/\/$/, ""),
    chromium: chromium.executablePath(),
  });
  const site = (n: string, o = {}) => scanTarget({ type: "url", url: s.url(n) }, { ...opts(), ...o });
  const gh = (name: string, o = {}) => scanTarget({ type: "github", owner: "o", name } as Target, { ...opts(), ...o });
  const rules = (r: { findings: { ruleId: string; severity: string }[] }) => r.findings.filter((f) => f.severity === "error").map((f) => f.ruleId);

  it("clean site and repo", async () => {
    const [a, b] = await Promise.all([site("clean"), gh("clean")]);
    expect(a).toMatchObject({ status: "complete", findings: [], coverage: { scanned: 2 } });
    expect(b).toMatchObject({ status: "complete", findings: [] });
  });
  it("Bitcoin-only site and repo give zero findings of any kind, even with tests included", async () => {
    const all = await Promise.all([
      site("bitcoin-only", { includeTests: true }),
      gh("bitcoin-only", { includeTests: true }),
      scanTarget({ type: "local", path: repo("bitcoin-only") }, { height, includeTests: true }),
    ]);
    for (const r of all) expect(r).toMatchObject({ status: "complete", findings: [], hidden: 0 });
  });
  it("broken site, reading the donation page first", async () => {
    const r = await site("broken");
    expect(rules(r)).toEqual(["ZLC001", "ZLC006"]);
    expect(r.findings.filter((f) => f.severity === "warning").map((f) => f.ruleId)).toEqual(["ZLC013"]);
    expect(r.findings[0]!.locations[0]).toMatchObject({ path: s.url("broken", "/donate"), surface: "live_payment", line: 6 });
    const hits = s.hits.filter((h) => h.startsWith("broken.test"));
    expect(hits.indexOf("broken.test/donate")).toBeLessThan(hits.indexOf("broken.test/news"));
  });
  it("broken repo, with test files hidden", async () => {
    const r = await gh("broken");
    expect(rules(r)).toEqual(["ZLC001", "ZLC008", "ZLC008", "ZLC009"]);
    expect(r.hidden).toBeGreaterThan(0);
  });
  it("JavaScript-only site: found with Chromium, partial without", async () => {
    expect(rules(await site("js-only"))).toEqual(["ZLC001"]);
    expect(await site("js-only", { chromium: undefined })).toMatchObject({ status: "partial" });
  }, 30_000);
  it("QR-only site", async () => {
    const r = await site("qr-only");
    expect(rules(r)).toEqual(["ZLC001"]);
    expect(r.findings[0]!.locations[0]!.via).toBe("qr");
  });
  it("test vectors are hidden unless asked for", async () => {
    expect(await gh("vectors")).toMatchObject({ findings: [], status: "complete" });
    expect((await gh("vectors", { includeTests: true })).findings.length).toBeGreaterThan(3);
  });
  it("missing repo and unknown site", async () => {
    expect(await gh("nope")).toMatchObject({ status: "failed" });
    expect(await scanTarget({ type: "url", url: `http://nowhere.example:${s.port}/` }, opts())).toMatchObject({ status: "failed" });
  });
  it("batch resumes and counts live problems", async () => {
    expect(parseList("a.example # note\n\n# x\na.example\nb.example")).toEqual(["a.example", "b.example"]);
    const out = join(dir, "batch");
    const list = [s.url("broken"), s.url("clean"), "ftp://bad.example"];
    const rows = await runBatch(list, out, opts());
    expect(rows.find((r) => r.target.includes("broken"))).toMatchObject({ live: 2, status: "complete" });
    expect(rows.filter((r) => r.status === "failed")).toHaveLength(1);
    const before = s.hits.length;
    await runBatch(list, out, opts());
    expect(s.hits.length).toBe(before);
    expect(readFileSync(join(out, "summary.md"), "utf8")).toContain("live payment surface: 1");
  });
});

describe("block height", () => {
  const at = (n: number) => (_: unknown, res: http.ServerResponse) => void res.end(JSON.stringify({ h: n }));
  it("needs two sources to agree", async () => {
    const s = await startSites({ "a.test": at(3_800_000), "b.test": at(3_800_010), "c.test": at(9), "d.test": (_, res) => void res.writeHead(500).end() });
    const src = (...n: string[]) => n.map((x) => ({ name: x, url: s.url(x), path: ["h"] }));
    expect(await currentHeight(s.policy, src("a", "b", "c"))).toMatchObject({ height: 3_800_000, source: "live" });
    expect(await currentHeight(s.policy, src("a", "c"))).toMatchObject({ source: "last-known", note: expect.stringContaining("disagree") });
    expect(await currentHeight(s.policy, src("a", "d"))).toMatchObject({ source: "last-known", note: expect.stringContaining("confirmed") });
    await s.close();
  });
});
