import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";
import type { NetPolicy } from "@zcash-linkcheck/fetchers";

export const FIXTURES = resolve(import.meta.dirname, "../fixtures");
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".png": "image/png", ".txt": "text/plain", ".js": "text/javascript" };
export type Route = (req: http.IncomingMessage, res: http.ServerResponse) => void;

/** One tar entry, with any path and type, so tests can build hostile archives. */
export function tarEntry(path: string, data: Buffer | string, type = "0"): Buffer {
  const body = Buffer.from(data);
  const h = Buffer.alloc(512);
  h.write(path, 0, 100);
  h.write("0000644\0", 100);
  h.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
  h.write("        ", 148);
  h.write(type, 156);
  h.write("ustar\u000000", 257, "latin1");
  h.write(
    `${h
      .reduce((a, b) => a + b, 0)
      .toString(8)
      .padStart(6, "0")}\0 `,
    148,
  );
  return Buffer.concat([h, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}
export const tarGz = (entries: Buffer[]): Buffer => gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));

function repoArchive(name: string): Buffer | null {
  const root = join(FIXTURES, "repos", name);
  if (!/^[a-z-]+$/.test(name) || !existsSync(root)) return null;
  const files = readdirSync(root, { recursive: true }) as string[];
  return tarGz(
    files.filter((f) => statSync(join(root, f)).isFile()).map((f) => tarEntry(`${name}-HEAD/${f.split(sep).join("/")}`, readFileSync(join(root, f)))),
  );
}

export interface TestServer {
  port: number;
  /** Lets scans reach this server, and nothing else on a private network. */
  policy: NetPolicy;
  hits: string[];
  url(host: string, path?: string): string;
  close(): Promise<void>;
}

/** Serves fixtures/sites/<name> as http://<name>.test and fixture repos as GitHub-style archives. */
export async function startSites(routes: Record<string, Route> = {}, port = 0): Promise<TestServer> {
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    const host = (req.headers.host ?? "").split(":")[0]!;
    const path = new URL(req.url ?? "/", "http://x").pathname;
    hits.push(`${host}${path}`);
    const route = routes[`${host}${path}`] ?? routes[host];
    if (route) return route(req, res);
    if (host === "archive.test") {
      const data = repoArchive(path.split("/")[2] ?? "");
      return data ? void res.writeHead(200, { "content-type": "application/x-gzip" }).end(data) : void res.writeHead(404).end();
    }
    const root = join(FIXTURES, "sites", host.replace(/\.test$/, ""));
    const file = [path, `${path}.html`, join(path, "index.html")]
      .map((p) => join(root, p))
      .find((p) => p.startsWith(root + sep) && existsSync(p) && statSync(p).isFile());
    if (!file) return void res.writeHead(404).end("not found");
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const actual = (server.address() as AddressInfo).port;
  return {
    port: actual,
    hits,
    policy: {
      resolve: async (h) => {
        if (h.endsWith(".test")) return ["127.0.0.1"];
        throw new Error("not found");
      },
      allowIp: (ip, p) => ip === "127.0.0.1" && p === actual,
      allowPort: (p) => p === actual,
    },
    url: (host, path = "/") => `http://${host}.test:${actual}${path}`,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}
