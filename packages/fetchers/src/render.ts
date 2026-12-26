import http from "node:http";
import net, { type AddressInfo } from "node:net";
import type { Browser } from "playwright-core";
import { readQr } from "./images.ts";
import { bareHost, checkUrl, type NetPolicy, portOf, resolvePinned } from "./net.ts";

const MAX_TOTAL_BYTES = 30_000_000;

/**
 * A local proxy that is Chromium's only way out. It applies the same policy as our own requests to every connection,
 * including redirects, frames, WebSockets and DNS changes, because Chromium never resolves a name itself.
 */
export async function startGuardProxy(policy: NetPolicy): Promise<{ port: number; refused: string[]; close(): void }> {
  const refused: string[] = [];
  const sockets = new Set<net.Socket>();
  let total = 0;
  const track = (s: net.Socket, count = false) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
    s.on("error", () => s.destroy());
    if (count)
      s.on("data", (d: Buffer) => {
        total += d.length;
        if (total > MAX_TOTAL_BYTES) for (const x of sockets) x.destroy();
      });
  };
  const forward = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    try {
      const u = checkUrl(req.url ?? "", policy);
      if (u.protocol !== "http:") throw new Error("https must use CONNECT");
      const ip = await resolvePinned(bareHost(u), portOf(u), policy);
      const { "proxy-connection": _, ...rest } = req.headers as http.OutgoingHttpHeaders;
      const headers = { ...rest, host: u.host };
      const out = http.request({ host: ip, port: portOf(u), path: u.pathname + u.search, method: req.method, headers, agent: false }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      out.on("socket", (s) => track(s, true));
      out.on("error", () => res.destroy());
      req.pipe(out);
    } catch {
      refused.push(req.url ?? "");
      res.writeHead(403).end();
    }
  };
  const tunnel = async (req: http.IncomingMessage, client: net.Socket, head: Buffer) => {
    try {
      const u = checkUrl(`https://${req.url}`, policy);
      const ip = await resolvePinned(bareHost(u), portOf(u), policy);
      const up = net.connect(portOf(u), ip, () => {
        client.write("HTTP/1.1 200 OK\r\n\r\n");
        up.write(head);
        up.pipe(client);
        client.pipe(up);
      });
      track(up, true);
      up.on("close", () => client.destroy());
      client.on("close", () => up.destroy());
    } catch {
      refused.push(req.url ?? "");
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    }
  };
  const server = http.createServer((req, res) => void forward(req, res));
  server.on("connection", (s) => track(s));
  server.on("connect", (req, client: net.Socket, head: Buffer) => void tunnel(req, client, head));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    port: (server.address() as AddressInfo).port,
    refused,
    close: () => {
      server.close();
      for (const s of sockets) s.destroy();
    },
  };
}

export interface RenderOptions {
  chromium: string;
  policy: NetPolicy;
  timeoutMs: number;
  signal?: AbortSignal;
}

/** Shows a page in a throwaway browser and returns its final HTML, plus a QR code if one is drawn on it. */
export async function renderPage(url: string, o: RenderOptions): Promise<{ html: string; qr: string | null; refused: string[] }> {
  const proxy = await startGuardProxy(o.policy);
  const stop = Date.now() + o.timeoutMs;
  let browser: Browser | undefined;
  const abort = () => void browser?.close().catch(() => {});
  try {
    // Loaded on demand: most scans never need a browser.
    const { chromium: playwright } = await import("playwright-core");
    browser = await playwright.launch({
      executablePath: o.chromium,
      timeout: o.timeoutMs,
      // Nothing from our own environment: a page that broke out of the browser would find no secrets there.
      env: { HOME: "/tmp", PATH: "/usr/bin:/bin", LANG: "C.UTF-8" },
      proxy: { server: `http://127.0.0.1:${proxy.port}`, bypass: "<-loopback>" },
      chromiumSandbox: process.env["ZLC_CHROMIUM_NO_SANDBOX"] !== "1",
      args: [
        "--disable-quic",
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        "--disable-background-networking",
        "--js-flags=--max-old-space-size=256",
      ],
    });
    o.signal?.addEventListener("abort", abort, { once: true });
    const ctx = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block", viewport: { width: 1200, height: 1600 } });
    const p = await ctx.newPage();
    p.on("dialog", (d) => void d.dismiss().catch(() => {}));
    await p.goto(url, { waitUntil: "domcontentloaded", timeout: Math.max(1000, stop - Date.now()) });
    await p.waitForLoadState("networkidle", { timeout: Math.min(5000, Math.max(500, stop - Date.now())) }).catch(() => {});
    const html = (await p.content()).slice(0, 5_000_000);
    const shot = await p.screenshot({ type: "png", timeout: Math.max(1000, stop - Date.now()) }).catch(() => null);
    return { html, qr: shot ? readQr(shot) : null, refused: proxy.refused };
  } finally {
    o.signal?.removeEventListener("abort", abort);
    await browser?.close().catch(() => {});
    proxy.close();
  }
}
