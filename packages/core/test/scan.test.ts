import { describe, expect, it } from "vitest";
import fvk from "./vectors/unified_full_viewing_keys.json" with { type: "json" };
import ivk from "./vectors/unified_incoming_viewing_keys.json" with { type: "json" };
import vk2 from "./vectors/unified_viewing_keys_r2.json" with { type: "json" };
import {
  type Document,
  type Report,
  findSecrets,
  formatReport,
  headline,
  politeNote,
  redact,
  REGISTRY,
  RPC_METHODS,
  RULES,
  scanDocuments,
  validateRegistry,
} from "../src/index.ts";
import { ADDR, expiring, file, NOW, NU8, page, saplingKey, wif } from "./helpers.ts";

const H = NU8 + 30_000;
const scan = (docs: Document | Document[], o = {}) => scanDocuments([docs].flat(), { height: H, time: NOW, ...o });
const ids = (docs: Document | Document[], o = {}) => scan(docs, o).findings.map((f) => `${f.ruleId}:${f.severity}`);
const report = (docs: Document[], patch: Partial<Report> = {}): Report => ({
  tool: "t",
  toolVersion: "0",
  ruleVersion: "r",
  target: "example.com",
  targetType: "url",
  status: "complete",
  startedAt: "",
  finishedAt: "",
  height: { height: H, source: "supplied", asOf: "2026-12-25" },
  coverage: { scanned: 1, missed: [], skipped: 0 },
  ignored: [],
  ...scan(docs),
  ...patch,
});

describe("pages", () => {
  const home = "https://shop.example/";
  it("reports each address rule on a payment surface", () => {
    const donate = (a: string) => page(home, `<p>Donate with Zcash:</p><code>${a}</code>`);
    expect(ids(donate(ADDR.zs1))).toEqual(["ZLC001:error", "ZLC011:notice"]);
    expect(ids(donate(ADDR.uaSaplingT))).toEqual(["ZLC013:warning", "ZLC011:notice"]);
    expect(ids(donate(ADDR.sprout))).toEqual(["ZLC003:error"]);
    expect(ids(donate(expiring({ height: H - 5 })))).toEqual(["ZLC004:error"]);
    expect(ids(donate(expiring({ height: H + 5000 })))).toEqual(["ZLC005:warning"]);
    expect(ids(donate(ADDR.utest))).toEqual(["ZLC007:error"]);
    expect(ids(donate(ADDR.t1))).toEqual(["ZLC010:info"]);
    expect(ids(donate(ADDR.uaAll))).toEqual([]);
  });
  it("finds addresses split over inline elements, in attributes, scripts and uppercase", () => {
    const a = ADDR.zs1;
    for (const html of [
      `<p>Donate: <span>${a.slice(0, 8)}</span><b>${a.slice(8, 40)}</b><wbr>${a.slice(40)}</p>`,
      `<p>Donate</p><button data-clipboard-text="${a}">Copy</button>`,
      `<p>Donate</p><script>const addr = "${a}"</script>`,
      `<p>Donate: ${a.toUpperCase()}</p>`,
    ])
      expect(ids(page(home, html)), html.slice(0, 30)).toContain("ZLC001:error");
    expect(ids(page(home, `<p>Donate</p><div>${a.slice(0, 20)}</div><div>${a.slice(20)}</div>`))).toEqual([]);
  });
  it("checks every recipient of a link, with entities decoded", () => {
    const f = scan(page(home, `<a href="zcash:?address=${ADDR.uaOrchard}&amp;amount=1&amp;address.1=${ADDR.zs1}&amp;amount.1=2">Pay</a>`)).findings;
    expect(f.map((x) => x.ruleId)).toEqual(["ZLC001", "ZLC011"]);
    expect(f[0]?.locations[0]).toMatchObject({ via: "uri", surface: "live_payment", line: 1 });
  });
  it("reports broken links but not templates or shortened examples", () => {
    expect(ids(page(home, `<a href="zcash:${ADDR.uaOrchard}?amount=1,5">Pay</a>`))).toEqual(["ZLC006:error"]);
    for (const u of [
      "zcash:${address}",
      `zcash:${ADDR.uaOrchard.slice(0, 30)}...`,
      "zcash:<address>",
      "zcash:latest",
      "zcash:?amount=1",
      `zcash:${ADDR.uaOrchard}?amount=\${amt}`,
    ])
      expect(ids(file("src/a.js", `const u = \`${u}\`; // zcash`)), u).toEqual([]);
  });
  it("finds addresses in QR codes", () => {
    const f = scan(page(home, "<p>Hello</p>", [{ text: `zcash:${ADDR.zs1}`, image: "https://shop.example/qr.png" }])).findings[0]!;
    expect(f).toMatchObject({ ruleId: "ZLC001", severity: "error", locations: [{ via: "qr" }] });
  });
  it("classifies places", () => {
    const at = (url: string, html: string) => scan(page(url, html), { includeTests: true }).findings[0]?.locations[0]?.surface;
    expect(at("https://a.example/docs/addresses", `<p>A Sapling address looks like ${ADDR.zs1}</p>`)).toBe("documentation");
    expect(at("https://a.example/blog/2019", `<p>Old news ${ADDR.zs1}</p>`)).toBe("history");
    expect(at("https://a.example/blog/2019", `<p>Please donate: ${ADDR.zs1}</p>`)).toBe("live_payment");
    expect(at("https://a.example/address/x", `<p>Pay ${ADDR.zs1}</p>`)).toBe("documentation");
    expect(at("https://a.example/donate", `<p>${ADDR.zs1}</p>`)).toBe("live_payment");
  });
  it("leaves testnet addresses alone where testnet is meant", () => expect(ids(page(home, `<p>Testnet faucet. Donate TAZ to ${ADDR.utest}</p>`))).toEqual([]));
});

describe("source code", () => {
  it("classifies files, comments and inline tests", () => {
    const surface = (path: string, text: string) => scan(file(path, text), { includeTests: true }).findings[0]?.locations[0]?.surface;
    const code = `const a = "${ADDR.zs1}";`;
    expect(surface("src/pay.js", code)).toBe("production_code");
    expect(surface("src/pay.js", `// ${code}`)).toBe("documentation");
    expect(surface("test/pay.js", code)).toBe("test_fixture");
    expect(surface("src/pay_test.go", code)).toBe("test_fixture");
    expect(surface("CHANGELOG.md", code)).toBe("history");
    expect(surface("README.md", `Donate: ${ADDR.zs1}`)).toBe("live_payment");
    expect(surface("README.md", ADDR.zs1)).toBe("documentation");
    expect(surface("src/lib.rs", `fn a() {}\n#[cfg(test)]\nmod t { const A: &str = "${ADDR.zs1}"; }`)).toBe("test_fixture");
  });
  it("hides fixtures and history by default, and counts them", () => {
    const r = scan([file("test/a.js", ADDR.zs1), file("CHANGELOG.md", ADDR.sprout)]);
    expect(r).toMatchObject({ findings: [], hidden: 3 });
    expect(scan(file("test/a.js", ADDR.zs1), { includeTests: true }).findings.length).toBe(2);
  });
  it("merges duplicates and keeps all locations", () => {
    const f = scan([file("a.js", `x="${ADDR.zs1}"`), file("b.js", `\n\ny="${ADDR.zs1}"`)]).findings[0]!;
    expect(f.locations.map((l) => `${l.path}:${l.line}`)).toEqual(["a.js:1", "b.js:3"]);
  });
  it("reports documentation as a warning", () => expect(ids(file("docs/x.md", `For example ${ADDR.zs1}`))).toEqual(["ZLC001:warning", "ZLC011:notice"]));
});

describe("coins that share Zcash's old address formats", () => {
  const found = (path: string, text: string) => scan(file(path, text)).findings.filter((f) => f.ruleId !== "ZLC011").length;
  it("leaves addresses labelled as another coin's alone", () => {
    for (const line of [`* ZCL: ${ADDR.sprout}`, `Donate (Zclassic): ${ADDR.t1}`, `"Horizen": "${ADDR.sprout}"`, `ARRR - ${ADDR.zs1}`])
      expect(found("README.md", line), line).toBe(0);
    expect(found("pool_configs/zen_example.json", `"zAddress": "${ADDR.sprout}"`)).toBe(0);
  });
  it("still reports Zcash addresses next to them", () => {
    for (const line of [`ZCL: none\nZEC: ${ADDR.zs1}`, `Zclassic and Zcash: ${ADDR.zs1}`, `ZEC ${ADDR.zs1}`, `This zen garden takes Zcash: ${ADDR.zs1}`])
      expect(found("README.md", line), line).toBe(1);
    expect(found("zen.json", `"address": "${ADDR.uaSapling}"`)).toBe(1);
    expect(found("src/zenith.js", `const a = "${ADDR.zs1}"`)).toBe(1);
  });
});

describe("zcashd", () => {
  it("reports retired methods by status, with the replacement", () => {
    const f = scan(file("src/w.py", `rpc.z_getbalance(addr)\nrpc.z_mergetoaddress(a, b)\nrpc.z_sendmany(x, y)\n`)).findings;
    expect(f.map((x) => `${x.ruleId}:${x.severity}:${x.subject}`)).toEqual(["ZLC008:error:z_getbalance", "ZLC008:warning:z_mergetoaddress"]);
    expect(f[0]?.fix).toContain("z_getbalanceforaccount");
  });
  it("needs Zcash evidence for names Bitcoin shares", () => {
    const call = `client.call("getbalance", []); node.sendtoaddress(a, 1);`;
    expect(ids(file("src/btc.js", call))).toEqual([]);
    const f = scan(file("src/zec.js", `// talks to zcashd\n${call}`)).findings;
    expect(f.map((x) => [x.subject, x.confidence])).toEqual([
      ["getbalance", "medium"],
      ["sendtoaddress", "medium"],
    ]);
    expect(ids(file("src/far.js", `// zcashd\n${"\n".repeat(200)}${call}`))).toEqual([]);
    expect(scan(file("run.sh", "zcash-cli -testnet getbalance")).findings.find((x) => x.ruleId === "ZLC008")?.confidence).toBe("high");
  });
  it("follows the function that reaches the Zcash node through a long file", () => {
    const gap = "\n".repeat(200);
    const near = `# zcashd\nawait _rpc("getnewaddress", [label])${gap}`;
    const found = (text: string) => scan(file("src/engine.py", text)).findings.map((f) => `${f.subject}:${f.severity}`);
    expect(found(`${near}await _rpc("sendtoaddress", [to, net])`)).toEqual(["getnewaddress:error", "sendtoaddress:error"]);
    expect(found(`${near}await btc_rpc("sendtoaddress", [to, net])`)).toEqual(["getnewaddress:error"]);
    expect(found(`${near}names = ["sendtoaddress"]`)).toEqual(["getnewaddress:error"]);
    expect(found(`# zcashd${gap}await _rpc("sendtoaddress", [to, net])`)).toEqual([]);
  });
  it("ignores definitions and text saying a method is gone", () => {
    expect(ids(file("src/x.py", "def z_getbalance(self):\n  pass"))).toEqual([]);
    expect(ids(file("docs/m.md", 'The method "z_getbalance" was removed; `zcash-cli z_getbalance` is no longer available.'))).toEqual([]);
    expect(ids(file("docs/m.md", "zcashd was the original Zcash node, and zcashd users moved on."))).toEqual([]);
  });
  it("finds images, packages, programs and config files", () => {
    const subj = (p: string, t: string) =>
      scan(file(p, t))
        .findings.filter((f) => f.ruleId === "ZLC009")
        .map((f) => f.subject);
    expect(subj("docker-compose.yml", "    image: electriccoinco/zcashd:v6.1.0")).toEqual(["electriccoinco/zcashd:v6.1.0"]);
    expect(subj("Dockerfile", "FROM electriccoinco/zcashd")).toEqual(["electriccoinco/zcashd"]);
    expect(subj("setup.sh", "sudo apt-get install -y curl zcash")).toEqual(["apt package zcash"]);
    expect(subj("start.sh", "zcashd -daemon")).toEqual(["zcashd command"]);
    expect(subj("deploy/zcash.conf", "rpcuser=x\nserver=1")).toEqual(["zcash.conf"]);
    expect(subj("README.md", "See https://github.com/zcash/zcashd for the image")).toEqual([]);
  });
  it("is only a notice before zcashd stopped", () => {
    const d = file("start.sh", "zcashd -daemon");
    expect(ids(d, { height: 3_417_099 })).toEqual(["ZLC011:notice"]);
    expect(ids(d, { height: 3_417_100 })).toEqual(["ZLC009:error"]);
  });
});

describe("secrets", () => {
  // A valid 12-word phrase made for this test from fixed bytes. It has never held funds.
  const phrase = "legal winner thank year wave sausage worth useful legal winner thank yellow"; // BIP 39 vector: repeats, so skipped
  const unique = "ozone drill grab fiber curtain grace pudding thank cruise elder eight picnic"; // BIP 39 vector
  const keys = [
    saplingKey(),
    ...[fvk, ivk].flatMap((v) => (v as unknown[][]).slice(2, 6).map((r) => r[5] as string)),
    ...(vk2 as unknown[][]).slice(2, 6).map((r) => r[6] as string),
  ];
  it("detects every key type and never outputs a value in any format", () => {
    const all = [...keys, wif(9), unique];
    for (const secret of all) {
      const doc = page(
        `https://a.example/?k=${encodeURIComponent(secret)}`,
        `<p>my zcash wallet key ${secret}</p><a title="${secret}" href="zcash:${secret}">x</a>`,
        [{ text: secret, image: `x?${secret}` }],
      );
      const r = report([doc], { target: redact(doc.path) });
      expect(
        r.findings.some((f) => f.ruleId === "ZLC012"),
        secret.slice(0, 8),
      ).toBe(true);
      for (const fmt of ["text", "json", "sarif", "markdown"] as const) {
        const out = formatReport(r, fmt);
        expect(out).not.toContain(secret);
        expect(out).not.toContain(secret.slice(0, 40));
      }
      expect(politeNote(r)).not.toContain(secret.slice(0, 40));
    }
  });
  it("shows no part of a key or phrase next to an address, wherever the excerpt is cut", () => {
    const long = "wish puppy smile loan doll curve hole maze file ginger hair nose key relax knife witness cannon grab despair throw review deal slush frame";
    for (const secret of [...keys, wif(9), unique, long, keys[1]!.slice(0, 90)])
      for (const pad of [1, 15, 35, 50])
        for (const text of [`zcash ${secret}${" .".repeat(pad)} pay ${ADDR.zs1}`, `zcash pay ${ADDR.zs1}${" .".repeat(pad)} ${secret} end`])
          for (const doc of [file("a.md", text), page("https://a.example/", `<p>${text}</p>`)]) {
            const out = formatReport(report([doc]), "json");
            expect(out).toContain(ADDR.zs1);
            for (let i = 0; i + 10 <= secret.length; i++) expect(out.includes(secret.slice(i, i + 10)), `${secret.slice(0, 6)} at ${i}`).toBe(false);
          }
  });
  it("needs Zcash evidence for formats other coins share", () => {
    expect(ids(file("a.txt", `key ${wif(9)} ${unique}`))).toEqual([]);
    expect(ids(file("a.txt", `zcash key ${wif(9)}`))).toEqual(["ZLC012:warning"]);
  });
  it("skips famous example phrases and ordinary prose", () => {
    expect(findSecrets(phrase)).toEqual([]);
    expect(findSecrets("the quick brown fox can never jump over the lazy dog because it is very tired today")).toEqual([]);
  });
  it("hides damaged keys too", () => expect(redact(`x ${keys[1]!.slice(0, 60)} y`)).toBe("x [redacted: possible key] y"));
});

describe("registry", () => {
  it("is valid", () => expect(validateRegistry(REGISTRY)).toEqual([]));
  it("rejects an entry without a source, or in effect without a height", () => {
    const u = REGISTRY.upgrades[0]!;
    expect(validateRegistry({ version: "x", upgrades: [{ ...u, sources: [] }] })).toEqual(["canopy: needs at least one https source"]);
    expect(validateRegistry({ version: "x", upgrades: [{ ...u, height: null }] })).toEqual(["canopy: active needs a confirmed height"]);
  });
  it("only lets active entries create errors", () => {
    const off = { ...REGISTRY, upgrades: REGISTRY.upgrades.map((u) => ({ ...u, status: "proposed" as const })) };
    const docs = [page("https://a.example/donate", `${ADDR.zs1} ${ADDR.sprout} ${ADDR.uaSaplingT}`), file("a.sh", "zcashd -daemon")];
    expect(scan(docs, { registry: off }).findings.filter((f) => f.severity === "error")).toEqual([]);
  });
  it("lists every method once and agrees with Zallet's own registry", () => {
    expect(new Set(RPC_METHODS.map((m) => m.name)).size).toBe(RPC_METHODS.length);
    for (const m of RPC_METHODS) expect(m.registered, m.name).toBe(m.status === "implemented" || m.status === "altered");
  });
});

describe("reports", () => {
  const bad = page("https://a.example/donate", `<p>${ADDR.zs1}</p>`);
  it("never makes an incomplete scan look clean", () => {
    expect(headline(report([]))).toBe("No problems found.");
    for (const status of ["partial", "blocked", "timed_out", "failed"] as const) expect(headline(report([], { status }))).not.toBe("No problems found.");
    expect(headline(report([], { status: "partial" }))).toContain("incomplete");
  });
  it("never calls a valid address invalid, and says funds are safe", () => {
    for (const id of ["ZLC001", "ZLC003", "ZLC013"] as const) expect(JSON.stringify(RULES[id])).not.toMatch(/invalid/i);
    expect(RULES.ZLC001.fix).toMatch(/not lost/);
    expect(RULES.ZLC001.fix).toMatch(/Don't try to convert/);
  });
  it("writes SARIF with rules, levels and lines", () => {
    const s = JSON.parse(formatReport(report([file("a.js", `\nx="${ADDR.zs1}"`)], { targetType: "local" }), "sarif"));
    expect(s.runs[0].results[0]).toMatchObject({
      ruleId: "ZLC001",
      level: "error",
      locations: [{ physicalLocation: { artifactLocation: { uri: "a.js" }, region: { startLine: 2 } } }],
    });
    expect(s.runs[0].tool.driver.rules).toHaveLength(14);
  });
  it("escapes scanned content in Markdown and strips control characters", () => {
    const r = report([bad], { target: "x\u001b[31m](javascript:alert(1))<script>" });
    expect(formatReport(r, "markdown")).not.toMatch(/<script>|\]\(javascript/);
    expect(formatReport(r, "text")).not.toContain("\u001b");
  });
});

it("stays fast on hostile input", () => {
  const evil = [
    "a".repeat(400_000),
    "zcash:".repeat(60_000),
    "u1".repeat(150_000),
    "abandon ".repeat(40_000),
    "uview1".repeat(50_000),
    `${"apt install ".repeat(20_000)}`,
    "<a ".repeat(60_000),
    "1".repeat(300_000),
    "/".repeat(300_000),
    " ".repeat(300_000),
    "zcashd ".repeat(40_000),
    '"getbalance" zcashd '.repeat(3000),
  ];
  for (const text of evil) {
    const t = performance.now();
    scan([file("a.html", text), file("a.js", text)]);
    expect(performance.now() - t, text.slice(0, 14)).toBeLessThan(4000);
  }
}, 60_000);

it("stops at the address limit and says so", async () => {
  const { encodeUnified } = await import("zcash-send-guard");
  const t = Array.from({ length: 400 }, (_, i) =>
    encodeUnified("tu", "main", [{ typecode: 0, data: new Uint8Array(20).fill(i % 256, 0, 10).fill(i >> 4, 10) }]),
  );
  expect(scan(file("a.txt", t.join("\n"))).truncated).toBe(true);
  expect(scan(file("a.txt", t.slice(0, 100).join("\n"))).truncated).toBe(false);
});
