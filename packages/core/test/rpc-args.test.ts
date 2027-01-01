import { describe, expect, it } from "vitest";
import { compareVersions, newerRules, parsePack, REGISTRY, scanDocuments, serializePack } from "../src/index.ts";
import { readFileSync } from "node:fs";
import { file, NOW, NU8, page } from "./helpers.ts";

type Pack = { format: unknown; version: string; upgrades: Record<string, unknown>[]; rpcMethods: Record<string, unknown>[] };
const H = NU8 + 30_000;
const scan = (path: string, text: string) => scanDocuments([file(path, text)], { height: H, time: NOW }).findings;
const args = (text: string, path = "src/pool.js") =>
  scan(path, text)
    .filter((f) => f.ruleId === "ZLC014")
    .map((f) => `${f.subject}:${f.severity}`);
const node = "// zebra node on port 8232\n";

describe("getblock with a boolean", () => {
  it.each([
    ["an array of parameters", 'rpc("getblock", [hash, true])'],
    ["separate parameters", "client.call('getblock', hash, false, done)"],
    ["a method on a client", "zec.getblock(hash, True)"],
    ["a JSON-RPC body", '{"jsonrpc":"1.0","method":"getblock","params":["00ab",true]}'],
    ["a body with an id in between", '{"method": "getblock", "id": 1, "params": [hash, true]}'],
    ["several lines", 'rpc(\n  "getblock",\n  [\n    hash,\n    true,\n  ],\n)'],
    ["a list built just before", "const params = [hash, true];\nrpc('getblock', params, cb)"],
    ["a JSON-RPC body with such a list", 'params = [h, True]\nbody = {"method": "getblock", "params": params}'],
    ["a nested call before it", 'rpc("getblock", [await hashAt(height, "x,y"), true])'],
  ])("reports %s", (_, code) => expect(args(node + code)).toEqual(["getblock:error"]));

  it.each([
    ["a number", 'rpc("getblock", [hash, 1])'],
    ["no second parameter", 'rpc("getblock", [hash])'],
    ["a list that changes before the call", "let p = [hash, true]; p = [hash, 1];\nrpc('getblock', p)"],
    ["a list that is filled later", "let p = [hash, true]; p[1] = 1;\nrpc('getblock', p)"],
    ["a variable", 'rpc("getblock", [hash, verbose])'],
    ["a spread", 'rpc("getblock", [...base, true])'],
    ["a boolean that belongs to something else", 'rpc("getblock", [hash], true)'],
    ["text that contains true", 'rpc("getblock", ["true, true"])'],
    ["a method that does take a boolean", 'rpc("getblockheader", [hash, true])'],
    ["a list without an end", 'rpc("getblock", [hash, true'],
  ])("ignores %s", (_, code) => expect(args(node + code)).toEqual([]));

  it("needs a sign of Zcash, because Bitcoin accepts a boolean", () => {
    expect(args('rpc("getblock", [hash, true])')).toEqual([]);
    expect(args('// bitcoind on 8332\nrpc("getblock", [hash, true])')).toEqual([]);
  });
  it("says which number means the same", () => {
    const fix = (v: string) => scan("a.js", `${node}rpc("getblock", [h, ${v}])`).find((f) => f.ruleId === "ZLC014")?.fix;
    expect(fix("true")).toMatch(/^Pass 1 /);
    expect(fix("false")).toMatch(/^Pass 0 /);
  });
});

describe("z_sendmany", () => {
  const to = '[{"address": a, "amount": 0.1}]';
  it.each([
    ["a fixed fee", `rpc("z_sendmany", [from, ${to}, 1, 0.0001, "AllowRevealedRecipients"])`, ["z_sendmany:error"]],
    ["a fee of zero", `node.z_sendmany(from, ${to}, 1, 0, 'FullPrivacy')`, ["z_sendmany:error"]],
    ["the old policy", `rpc("z_sendmany", [from, ${to}, 1, null, "LegacyCompat"])`, ["z_sendmany:error"]],
    ["a fee and no policy", `// zcashd\nrpc("z_sendmany", [from, ${to}, 1, 0.0001])`, ["z_sendmany:error", "z_sendmany:notice"]],
    ["no policy", `// zcashd\nrpc("z_sendmany", [from, ${to}])`, ["z_sendmany:notice"]],
    ["the form Zallet expects", `rpc("z_sendmany", [from, ${to}, 1, null, "AllowRevealedRecipients"])`, []],
    ["no policy in code written for Zallet", `// Zallet replaced zcashd\nrpc("z_sendmany", [from, ${to}])`, []],
    ["variables", `rpc("z_sendmany", [from, to, conf, fee, policy])`, []],
    ["parameters built elsewhere", `rpc("z_sendmany", params)`, []],
  ])("%s", (_, code, want) => expect(args(code)).toEqual(want));

  it("reads shell commands", () => {
    expect(args(`zallet rpc z_sendmany "$FROM" '[{"address": "x", "amount": 1}]' 1 0.0001 AllowRevealedAmounts`, "pay.sh")).toEqual(["z_sendmany:error"]);
    expect(args(`zallet rpc z_sendmany "$FROM" '[{"address": "x", "amount": 1}]' \\\n  1 null AllowRevealedAmounts && echo ok`, "pay.sh")).toEqual([]);
  });
  it("is a warning in documentation and hidden in tests", () => {
    const code = `rpc("z_sendmany", [from, to, 1, 0.0001, "FullPrivacy"])`;
    expect(args(code, "README.md")).toEqual(["z_sendmany:warning"]);
    expect(args(code, "test/pay.test.js")).toEqual([]);
  });
  it("starts with the end of zcashd", () =>
    expect(
      scanDocuments([file("a.js", 'rpc("z_sendmany", [a, b, 1, 0.1, "FullPrivacy"])')], { height: 3_417_099, time: NOW }).findings.filter(
        (f) => f.ruleId === "ZLC014",
      ),
    ).toEqual([]));
});

describe("hooks, ZMQ and REST", () => {
  const nine = (path: string, text: string) =>
    scan(path, text)
      .filter((f) => f.ruleId === "ZLC009")
      .map((f) => f.subject)
      .sort();
  it("names each setting of a config file, also in templates", () => {
    const conf = "rpcuser=x\nblocknotify=/bin/new %s\n#walletnotify=/bin/pay %s\nzmqpubhashblock=tcp://127.0.0.1:28332\n";
    for (const path of ["zcash.conf", "deploy/zcash.conf.j2", "etc/zcashd.conf.template", "zcash-mainnet.conf.tmpl"])
      expect(nine(path, conf), path).toEqual(["blocknotify", "zcash.conf", "zmqpubhashblock"]);
  });
  it("leaves other coins' config files and lightwalletd's alone", () => {
    expect(nine("bitcoin.conf", "blocknotify=/bin/new %s\nzmqpubhashblock=tcp://127.0.0.1:1")).toEqual([]);
    expect(nine("zcash.conf", "rpcuser=x\nrpcpassword=y\nrpcport=8232")).toEqual([]);
  });
  it("finds flags next to a sign of zcashd only", () => {
    expect(nine("run.py", '# zcash-cli wrapper\nargs = ["-walletnotify=/bin/pay %s"]')).toEqual(["walletnotify"]);
    expect(nine("run.py", 'args = ["-walletnotify=/bin/pay %s"]')).toEqual([]);
    expect(nine("run.py", '# zcash rpc and others\nargs = ["bitcoind", "-walletnotify=/bin/pay %s"]')).toEqual([]);
  });
  it("finds the REST interface", () => {
    expect(nine("src/a.js", "fetch(`http://zebra:8232/rest/block/${hash}.json`)")).toEqual(["/rest/"]);
    expect(nine("src/a.js", "fetch(`https://api.shop.example/rest/block/${id}`)")).toEqual([]);
    expect(nine("src/a.js", "// zcash rpc\nfetch(`https://jira.example/rest/api/2/issue`)")).toEqual([]);
  });
  it("doesn't promise that Zallet runs walletnotify", () =>
    expect(scan("zcash.conf", "walletnotify=/bin/pay %s").find((f) => f.subject === "walletnotify")?.fix).toMatch(/doesn't run it yet/));
});

describe("very long lines", () => {
  // Reading the whole line again for each match took over a minute on a file like these.
  it.each(["-blocknotify=x ", "/rest/block/ ", "x.z_getbalance(a) ", "x.getblock(a,true) ", "x.z_sendmany(a,b) ", "a/zcashd "])(
    "handles 900 KB of %s",
    (unit) => {
      const started = performance.now();
      scan("min.js", `// zcashd ${unit.repeat(900_000 / unit.length)}`);
      expect(performance.now() - started).toBeLessThan(8000);
    },
  );
  it("counts evidence up to 59 lines away", () => {
    const at = (lines: number) => args(`// zcashd${"\n".repeat(lines)}rpc("getblock", [hash, true])${"\n".repeat(200)}`);
    expect([at(59).length, at(60).length]).toEqual([1, 0]);
  });
});

describe("rules files", () => {
  const pack = (change: (p: Pack) => void = () => {}) => {
    const p = JSON.parse(serializePack()) as Pack;
    change(p);
    return JSON.stringify(p);
  };
  it("rules/pack.json is up to date", () => expect(readFileSync(new URL("../../../rules/pack.json", import.meta.url), "utf8")).toBe(serializePack()));
  it("gives the same answers as the built-in rules", () => {
    const docs = [page("https://x.example/donate", "<p>Zcash</p>"), file("a.js", 'rpc("z_getbalance", [a]); rpc("z_sendmany", [a, b, 1, 0.1])')];
    const at = { height: H, time: NOW };
    expect(scanDocuments(docs, { ...at, registry: parsePack(pack()) })).toEqual(scanDocuments(docs, at));
  });
  it("brings new upgrades and new method data", () => {
    const reg = parsePack(
      pack((p) => {
        p.version = "2027-02-01.1";
        const m = p.rpcMethods.find((x) => x["name"] === "z_getbalance")!;
        Object.assign(m, { status: "implemented", registered: true });
      }),
    );
    expect(newerRules(reg)).toBe(reg);
    const f = scanDocuments([file("a.js", 'rpc("z_getbalance", [a])')], { height: H, time: NOW, registry: reg }).findings;
    expect(f).toEqual([]);
  });
  it("never lets an old file undo newer built-in rules", () => {
    expect(newerRules(parsePack(pack((p) => void (p.version = "2026-01-01.1"))))).toBe(REGISTRY);
    expect(compareVersions("2027-01-01.10", "2027-01-01.9")).toBeGreaterThan(0);
  });
  it.each<[string, string | ((p: Pack) => void)]>([
    ["text that is not JSON", "{"],
    ["a list", "[]"],
    ["null", "null"],
    ["another format", (p) => (p.format = 2)],
    ["a bad version", (p) => (p.version = "latest")],
    ["no upgrades", (p) => (p.upgrades = [])],
    ["a null upgrade", (p) => p.upgrades.push(null as never)],
    ["a removed upgrade", (p) => p.upgrades.splice(4, 1)],
    ["an active upgrade without a height", (p) => (p.upgrades[4]!["height"] = null)],
    ["an unknown impact", (p) => (p.upgrades[4]!["impact"] = "x")],
    ["terminal codes", (p) => (p.upgrades[4]!["name"] = "\u001b[2J")],
    ["a source that is not https", (p) => (p.upgrades[4]!["sources"] = ["javascript:alert(1)"])],
    ["a method name that is a pattern", (p) => (p.rpcMethods[0]!["name"] = "(a+)+$")],
    ["a method that contradicts itself", (p) => (p.rpcMethods[0]!["registered"] = true)],
    ["no methods", (p) => (p.rpcMethods = [])],
  ])("rejects %s", (_, c) => expect(() => parsePack(typeof c === "string" ? c : pack(c as never))).toThrow());
});
