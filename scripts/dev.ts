// Runs everything on this machine: Postgres, sign-in, email, example sites, worker and website.
//   pnpm dev            website with live reload
//   node scripts/dev.ts --built   the production build, as the end-to-end tests use it
import http from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { findChromium, HostLimiter, type NetPolicy, PUBLIC_ONLY, scanTarget } from "../packages/fetchers/src/index.ts";
import { createPool } from "../apps/worker/src/db.ts";
import { cachedHeight, Worker } from "../apps/worker/src/runner.ts";
import { startAuth, startMail } from "../test/mocks.ts";
import { startPostgres } from "../test/postgres.ts";
import { ADDR } from "../packages/core/test/helpers.ts";
import { startSites } from "../test/site-server.ts";

const built = process.argv.includes("--built");
const PORT = { web: Number(process.env["PORT"] ?? 3000), db: 54329, mail: 54330, auth: 54331, sites: 54332 };
const siteUrl = `http://localhost:${PORT.web}`;

// One example site changes on request, to try out alerts: open /break or /repair on it.
let broken = false;
const page = (): string =>
  `<!doctype html><title>Changing shop</title><p>${"We sell tea and coffee from small farms. ".repeat(8)}</p><p>Donate with Zcash: ${broken ? ADDR.zs1 : ADDR.uaOrchard}</p>`;
const set = (value: boolean) => (_: unknown, res: { end(s: string): void }) => {
  broken = value;
  res.end("ok");
};

const [db, mail, sites] = await Promise.all([
  startPostgres(PORT.db),
  startMail(PORT.mail),
  startSites(
    {
      "changing.test/break": set(true),
      "changing.test/repair": set(false),
      "changing.test/": (_, res) => void res.writeHead(200, { "content-type": "text/html" }).end(page()),
    },
    PORT.sites,
  ),
]);
const auth = await startAuth(db.url, mail, siteUrl, PORT.auth);

/** The normal rules, plus the example sites on this machine. */
const policy: NetPolicy = {
  resolve: (h) => (h.endsWith(".test") ? sites.policy.resolve(h) : PUBLIC_ONLY.resolve(h)),
  allowIp: (ip, port) => sites.policy.allowIp(ip, port) || PUBLIC_ONLY.allowIp(ip, port),
  allowPort: (p) => p === PORT.sites || PUBLIC_ONLY.allowPort(p),
};
(globalThis as { zlcPolicy?: NetPolicy }).zlcPolicy = policy;
const fixed = process.env["ZLC_DEV_HEIGHT"];
const pool = createPool(db.url);
const bundled = chromium.executablePath();
const browser = existsSync(bundled) ? bundled : findChromium();
const limiter = new HostLimiter(200);
const worker = new Worker({
  pool,
  concurrency: 2,
  scan: (target, height) => scanTarget(target, { height, policy, limiter, chromium: browser }),
  height: fixed ? async () => ({ height: Number(fixed), source: "supplied", asOf: new Date().toISOString() }) : cachedHeight(),
  log: (event, data) => (event.endsWith("error") || event.endsWith("failed") ? console.error(event, data) : undefined),
  policy,
  tickMs: 1000,
  siteUrl,
  resendKey: "local",
  resendUrl: mail.url,
  from: "alerts@localhost",
});
worker.start();

// Stands in for the worker's health page, which the website calls to wake a sleeping worker.
let wakes = 0;
const health = http.createServer((req, res) => void res.end(String(req.url === "/healthz" ? ++wakes : wakes))).listen(54333, "127.0.0.1");

Object.assign(process.env, {
  NODE_ENV: built ? "production" : "development",
  DATABASE_URL: db.url,
  SITE_URL: siteUrl,
  ...(process.argv.includes("--no-accounts") ? {} : { SUPABASE_URL: auth.url, SUPABASE_PUBLISHABLE_KEY: "local" }),
  IP_HASH_SECRET: "local-only",
  WORKER_URL: "http://127.0.0.1:54333",
  CRON_SECRET: "local-only",
  CLIENT_IP_HEADER: "x-test-ip",
});
const dir = join(import.meta.dirname, "../apps/web");
const next = createRequire(join(dir, "package.json"))("next") as (o: { dev: boolean; dir: string; hostname: string; port: number }) => {
  prepare(): Promise<void>;
  getRequestHandler(): (req: unknown, res: unknown) => Promise<void>;
  close(): Promise<void>;
};
const app = next({ dev: !built, dir, hostname: "localhost", port: PORT.web });
await app.prepare();
const handle = app.getRequestHandler();
const server = http
  .createServer((req, res) => void handle(req, res))
  .listen(PORT.web, "localhost", () => {
    console.log(`
Website        ${siteUrl}
Example sites  http://broken.test:${PORT.sites}  http://clean.test:${PORT.sites}  http://qr-only.test:${PORT.sites}
               http://changing.test:${PORT.sites} (these names work only inside this tool)
Sent emails    ${mail.url} (sign-in links arrive here)

Press Ctrl+C to stop. Everything is thrown away.`);
  });

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  server.closeAllConnections();
  server.close();
  await worker.stop();
  await pool.end();
  await (globalThis as { zlcPool?: { end(): Promise<void> } }).zlcPool?.end();
  await auth.close();
  mail.close();
  health.close();
  await sites.close();
  await db.stop();
  process.exit(0);
};
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
