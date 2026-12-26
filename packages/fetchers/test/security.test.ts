import { brotliCompressSync, gzipSync } from "node:zlib";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Route, startSites, tarEntry, tarGz, type TestServer } from "../../../test/site-server.ts";
import {
  checkUrl,
  FetchError,
  HostLimiter,
  imageSize,
  isPublicIp,
  type NetPolicy,
  parseRepo,
  parseTarget,
  PUBLIC_ONLY,
  readGithub,
  readQr,
  readWeb,
  renderPage,
  resolvePinned,
  safeFetch,
  safePath,
} from "../src/index.ts";

const redirect =
  (to: string): Route =>
  (_, res) =>
    void res.writeHead(302, { location: to }).end();
const html =
  (body: string): Route =>
  (_, res) =>
    void res.writeHead(200, { "content-type": "text/html" }).end(`<html><body>${body}</body></html>`);
const zeros = Buffer.alloc(50_000_000);
let s: TestServer;
beforeAll(async () => {
  s = await startSites({
    "redir.test/meta": redirect("http://169.254.169.254/latest/meta-data/"),
    "redir.test/local": redirect("http://127.0.0.1:22/"),
    "redir.test/file": redirect("file:///etc/passwd"),
    "redir.test/loop": redirect("/loop"),
    "bomb.test/gzip": (_, res) => void res.writeHead(200, { "content-encoding": "gzip" }).end(gzipSync(zeros)),
    "bomb.test/br": (_, res) => void res.writeHead(200, { "content-encoding": "br" }).end(brotliCompressSync(zeros)),
    "slow.test/": (_, res) => {
      res.writeHead(200);
      const t = setInterval(() => res.write("a"), 50);
      res.on("close", () => clearInterval(t));
    },
    "evil.test/o/slip/tar.gz/HEAD": (_, res) =>
      void res.end(tarGz([tarEntry("r/../../etc/cron.d/x", "bad"), tarEntry("/abs", "bad"), tarEntry("r/link", "", "2"), tarEntry("r/ok.txt", "fine")])),
    "evil.test/o/bomb/tar.gz/HEAD": (_, res) => void res.end(tarGz(Array.from({ length: 12 }, (_, i) => tarEntry(`r/${i}.bin`, zeros)))),
    "evil.test/o/junk/tar.gz/HEAD": (_, res) => void res.end(Buffer.from("not an archive")),
    "nobots.test/robots.txt": (_, res) => void res.end("User-agent: *\nDisallow: /"),
    "nobots.test/": html("secret"),
    "optout.test/robots.txt": (_, res) => void res.end("User-agent: zcash-linkcheck\nDisallow: /private\n\nUser-agent: *\nDisallow:"),
    "optout.test/": html(`<p>${"text ".repeat(60)}</p><a href="/private/donate">Donate</a><a href="/ok">ok</a>`),
    "optout.test/ok": html("ok"),
    "attack.test/": html(`<div id="r"></div><iframe src="http://127.0.0.1:8098/"></iframe><img src="http://169.254.169.254/x"><script>
      fetch("http://localhost:8099/").catch(() => {}); fetch("http://[::1]:8097/").catch(() => {}); new WebSocket("ws://10.0.0.1/");
      setTimeout(() => { document.getElementById("r").textContent = "done " + typeof process; }, 100);</script>`),
  });
});
afterAll(() => s.close());

const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: FetchError) => e.code,
  );

describe("addresses", () => {
  it("refuses every private, reserved and metadata range", () => {
    for (const ip of [
      "0.0.0.0",
      "10.1.2.3",
      "100.64.0.1",
      "100.100.100.200",
      "127.0.0.1",
      "127.9.9.9",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "192.0.0.192",
      "198.18.0.1",
      "224.0.0.1",
      "255.255.255.255",
      "168.63.129.16",
      "::",
      "::1",
      "fe80::1",
      "fe80::1%eth0",
      "fc00::1",
      "fd00:ec2::254",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:8.8.8.8",
      "64:ff9b::7f00:1",
      "2002:7f00:1::",
      "2001:db8::1",
      "2001::1",
      "nonsense",
      "",
    ])
      expect(isPublicIp(ip), ip).toBe(false);
    for (const ip of ["1.1.1.1", "8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111", "2a00:1450:4001::1"]) expect(isPublicIp(ip), ip).toBe(true);
  });
  it("sees through odd ways of writing an address", async () => {
    for (const host of ["2130706433", "0x7f.1", "017700000001", "127.1", "[::ffff:7f00:1]", "[::1]", "169.254.169.254"])
      expect(await code(safeFetch(`http://${host}/`)), host).toBe("refused");
  });
  it("allows only http and https on ports 80 and 443, without credentials", () => {
    for (const u of [
      "ftp://a.example",
      "file:///etc/passwd",
      "gopher://a.example",
      "http://a.example:8080",
      "https://a.example:22",
      "http://user@a.example",
      "http://user:pw@a.example",
      "javascript:alert(1)",
      "nonsense",
    ])
      expect(() => checkUrl(u), u).toThrow(FetchError);
    for (const u of ["http://a.example", "https://a.example:443/x", "http://a.example:443"]) expect(checkUrl(u).hostname).toBe("a.example");
  });
  it("refuses a name if any of its addresses is private", async () => {
    const mixed: NetPolicy = { ...PUBLIC_ONLY, resolve: async () => ["1.1.1.1", "10.0.0.1"] };
    await expect(resolvePinned("a.example", 80, mixed)).rejects.toMatchObject({ code: "refused" });
  });
  it("connects to the address it checked, even when DNS changes at once", async () => {
    let n = 0;
    const flip: NetPolicy = { ...s.policy, resolve: async () => (n++ === 0 ? ["127.0.0.1"] : ["10.0.0.1"]) };
    const r = await safeFetch(s.url("clean"), { policy: flip });
    expect([r.status, n]).toEqual([200, 1]);
    expect(await code(safeFetch(s.url("clean"), { policy: flip }))).toBe("refused");
  });
});

describe("responses", () => {
  it("checks every redirect again", async () => {
    for (const p of ["/meta", "/local", "/file"]) expect(await code(safeFetch(s.url("redir", p), { policy: s.policy })), p).toBe("refused");
    expect(await code(safeFetch(s.url("redir", "/loop"), { policy: s.policy }))).toBe("redirects");
  });
  it("stops decompression bombs", async () => {
    for (const p of ["/gzip", "/br"]) expect(await code(safeFetch(s.url("bomb", p), { policy: s.policy, maxBytes: 1_000_000 })), p).toBe("too_large");
  });
  it("stops responses that drip forever", async () => {
    const t = Date.now();
    expect(await code(safeFetch(s.url("slow"), { policy: s.policy, timeoutMs: 400 }))).toBe("timeout");
    expect(Date.now() - t).toBeLessThan(2000);
  });
  it("refuses images that unpack to a huge size, and survives damaged ones", () => {
    const png = Buffer.alloc(64);
    png.writeUInt32BE(0x89504e47, 0);
    png.writeUInt32BE(60_000, 16);
    png.writeUInt32BE(60_000, 20);
    expect(imageSize(png)).toMatchObject({ width: 60_000 });
    expect(readQr(png)).toBeNull();
    png.writeUInt32BE(100, 16);
    png.writeUInt32BE(100, 20);
    expect(readQr(png)).toBeNull();
    expect(readQr(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });
});

describe("archives", () => {
  const read = (repo: string) => {
    const paths: string[] = [];
    return readGithub(
      { owner: "o", name: repo },
      (d) => paths.push(d.path),
      { policy: s.policy, limiter: new HostLimiter(0), budgetMs: 20_000 },
      s.url("evil").replace(/\/$/, ""),
    ).then((r) => ({ ...r, paths }));
  };
  it("skips paths that leave the archive, and ignores links", async () => {
    const r = await read("slip");
    expect(r).toMatchObject({ status: "partial", paths: ["ok.txt"] });
    expect(r.coverage.missed).toHaveLength(2);
    for (const p of ["../a", "a/../../b", "/a", "C:/a", "a\\..\\b", "a\0b", ""]) expect(safePath(p), p).toBe(false);
  });
  it("stops an archive that unpacks to more than the limit, and reports junk as failed", async () => {
    const [bomb, junk] = await Promise.all([read("bomb"), read("junk")]);
    expect(bomb.status).toBe("failed");
    expect(bomb.reason).toMatch(/too large/);
    expect(junk.status).toBe("failed");
  });
});

describe("robots.txt", () => {
  const scan = (host: string) => readWeb(s.url(host), () => {}, { policy: s.policy, limiter: new HostLimiter(0), budgetMs: 8000 });
  it("is respected for the site and for single pages", async () => {
    expect(await scan("nobots")).toMatchObject({ status: "blocked" });
    expect(s.hits).not.toContain("nobots.test/");
    const r = await scan("optout");
    expect(r.coverage.missed).toEqual([{ path: s.url("optout", "/private/donate"), reason: "robots.txt doesn't allow this page" }]);
    expect(s.hits).toContain("optout.test/ok");
    expect(s.hits).not.toContain("optout.test/private/donate");
  });
});

it("keeps Chromium behind the same rules, with nothing in its environment", async () => {
  process.env["SECRET_FOR_TEST"] = "x";
  const r = await renderPage(s.url("attack"), { chromium: chromium.executablePath(), policy: s.policy, timeoutMs: 15_000 });
  expect(r.html).toContain("done undefined");
  const all = r.refused.join(" ");
  for (const h of ["127.0.0.1:8098", "169.254.169.254", "localhost:8099", "[::1]:8097", "10.0.0.1"]) expect(all, h).toContain(h);
}, 30_000);

it("waits a second between requests to one host, but not between hosts", async () => {
  const l = new HostLimiter(200);
  const t = Date.now();
  await Promise.all([l.wait("a"), l.wait("a"), l.wait("a"), l.wait("b")]);
  expect(Date.now() - t).toBeGreaterThanOrEqual(395);
  expect(Date.now() - t).toBeLessThan(600);
});

it("reads targets", () => {
  expect(parseRepo("https://github.com/zcash/zips/blob/main/README.md")).toEqual({ owner: "zcash", name: "zips" });
  expect(parseRepo("zcash/zips")).toEqual({ owner: "zcash", name: "zips" });
  expect(parseRepo("https://github.com/sponsors/x")).toBeNull();
  expect(parseTarget("example.com")).toEqual({ type: "url", url: "https://example.com/" });
  for (const t of ["localhost", "file:///etc", "http://a:b@c.example", "", "/etc/passwd"]) expect(() => parseTarget(t), t).toThrow();
});
