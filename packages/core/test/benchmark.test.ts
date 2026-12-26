import { describe, expect, it } from "vitest";
import { scanDocuments } from "../src/index.ts";
import { ADDR, file, NOW, NU8, wif } from "./helpers.ts";

/* Each case is a false alarm, or a near miss, that the live benchmark turned up. See docs/BENCHMARK.md. */
const all = (docs: ReturnType<typeof file>[], includeTests = false) => scanDocuments(docs, { height: NU8 + 30_000, time: NOW, includeTests });
const errors = (path: string, text: string) =>
  all([file(path, text)])
    .findings.filter((f) => f.severity === "error" || f.severity === "critical")
    .map((f) => `${f.ruleId} ${f.subject}`);

describe("false alarms from the benchmark", () => {
  it("Zallet's packages also live at apt.z.cash", () => {
    expect(errors(".github/workflows/release.yml", "run: publish --to apt.z.cash")).toEqual([]);
    expect(errors("Dockerfile", "RUN curl https://apt.z.cash/zcash.asc && apt-get install -y zcash")).toEqual(["ZLC009 apt package zcash"]);
  });
  it("lightwalletd reads a zcash.conf to find Zebra", () => {
    expect(errors("docker/lwd/zcash.conf", "rpcbind=zebra\nrpcport=8232\nrpcuser=u")).toEqual([]);
    expect(errors("zcash.conf", "rpcuser=u\ntxindex=1\n")).toEqual(["ZLC009 zcash.conf"]);
  });
  it("a path that ends in zcashd is not a Docker image", () => {
    expect(errors("a.sh", "# from a container with bin/zcashd\necho Zebra/zcashd from archive")).toEqual([]);
    expect(errors("a.yml", "image: electriccoinco/zcashd:latest")).toEqual(["ZLC009 electriccoinco/zcashd:latest"]);
  });
  it("Zebra's zcashd-compat mode uses zcashd on purpose", () => {
    expect(errors("run.sh", "# zcashd-compat mode\nzcashd -connect=zebra:8233")).toEqual([]);
    expect(errors("run.sh", "zcashd -daemon")).toEqual(["ZLC009 zcashd command"]);
  });
  it("test folders and files in camel case are tests", () => {
    for (const p of [
      "app/src/androidTest/java/A.kt",
      "WalletTests/B.swift",
      "src/AddressTest.kt",
      "src/TestWallet.kt",
      "ui/RequestFixture.kt",
      "tools/run-emulator.sh",
    ])
      expect(errors(p, `val a = "${ADDR.zs1}"`), p).toEqual([]);
    for (const p of ["src/Latest.kt", "src/Attestation.kt", "src/Contest.java"]) expect(errors(p, `val a = "${ADDR.zs1}"`), p).toHaveLength(1);
  });
  it("sample data in a UI preview is not shown to anyone", () => {
    const code = `@PreviewScreens\nfun P() = View(\n  "zcash:${ADDR.t1}?amount=1&memo=AAAA"\n)\n}\n`;
    expect(errors("ui/View.kt", code)).toEqual([]);
    expect(errors("ui/View.kt", `${code}\nval pay = "zcash:${ADDR.t1}?amount=1&memo=AAAA"`)).toHaveLength(1);
  });
  it("a QR code in an app screenshot is not a request for money", () => {
    const qr = (path: string) => all([{ ...file(path, ""), qr: [{ text: `zcash:${ADDR.zs1}`, image: path }] }]).findings[0]?.severity;
    expect([qr("fastlane/images/phoneScreenshots/5.png"), qr("img/donate-qr.png")]).toEqual(["warning", "error"]);
  });
  it("zcashd's own source, and its forks, don't depend on zcashd", () => {
    const r = all([
      file("README.md", "Run `zcash-cli z_getbalance x`"),
      file("contrib/x.py", 'rpc.z_getbalance("a")  # zcashd'),
      file("src/rpc/server.cpp", "static const CRPCCommand commands[] = {};"),
    ]);
    expect(r).toMatchObject({ findings: [], nodeSource: true });
  });
  it("a key or phrase that other coins use needs Zcash close by", () => {
    const far = "x\n".repeat(500);
    expect(errors("infra/.env", `ETHEREUM_KEY=${wif(9)}\n${far}# Zcash`)).toEqual([]);
    expect(errors("infra/.env", `# Zcash\nKEY=${wif(9)}`)).toHaveLength(1);
  });
  it("a sentence that mentions zcash-cli is not a command", () => {
    expect(errors("src/args.rs", 'panic!("remove zcash-cli passthrough arguments")')).toEqual([]);
    for (const c of ["zcash-cli getinfo", "zcash-cli -testnet z_listaddresses", 'zcash-cli "$@"']) expect(errors("run.sh", c)).toContain("ZLC009 zcash-cli");
  });
  it("companion images are not the zcashd image", () => {
    expect(errors("ci.yml", "image: electriccoinco/zcashd-build:debian10\nimage: electriccoinco/zcashd_exporter:v0.3")).toEqual([]);
    expect(errors("ci.yml", "image: electriccoinco/zcashd@sha256:9bd1")).toEqual(["ZLC009 electriccoinco/zcashd"]);
  });
  it("finds a phrase split over lines of code, and skips lint baselines", () => {
    const words =
      "wish puppy smile loan doll curve hole maze file ginger hair nose key relax knife witness cannon grab despair throw review deal slush frame".split(" ");
    const code = `// zcash\nval SEED =\n        "${words.slice(0, 19).join(" ")}" +\n            " ${words.slice(19).join(" ")}"`;
    expect(errors("app/src/Demo.kt", code)).toEqual(["ZLC012 24-word seed phrase"]);
    expect(errors("tools/detekt-baseline.xml", code)).toEqual([]);
  });
  it("lists the most important place first", () => {
    const r = all([file("docs/a.md", `Format: ${ADDR.zs1}`), file("README.md", `Donate: ${ADDR.zs1}`)]);
    expect(r.findings[0]!.locations.map((l) => l.surface)).toEqual(["live_payment", "documentation"]);
  });
});
