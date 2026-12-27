import http from "node:http";
import { createPool } from "./db.ts";
import { cachedHeight, scanInChild, Worker } from "./runner.ts";

const need = (name: string): string => {
  const v = process.env[name];
  if (!v) {
    console.error(`${name} is not set. See docs/SETUP.md.`);
    process.exit(1);
  }
  return v;
};
const log = (event: string, data: Record<string, unknown> = {}) => console.log(JSON.stringify({ time: new Date().toISOString(), event, ...data }));

const pool = createPool(need("DATABASE_URL"));
const worker = new Worker({
  pool,
  concurrency: Math.max(1, Math.min(8, Number(process.env["WORKER_CONCURRENCY"] ?? 2) || 2)),
  scan: scanInChild,
  height: cachedHeight(),
  log,
  siteUrl: need("SITE_URL").replace(/\/$/, ""),
  resendKey: process.env["RESEND_API_KEY"] ?? "",
  resendUrl: "https://api.resend.com",
  from: process.env["ALERT_FROM"] ?? "",
});
if (!process.env["RESEND_API_KEY"] || !process.env["ALERT_FROM"]) log("alert emails are off: RESEND_API_KEY or ALERT_FROM is not set");
worker.start();

const health = http
  .createServer((req, res) => {
    const ok = Date.now() - worker.lastOk < 300_000;
    res.writeHead(req.url === "/healthz" ? (ok ? 200 : 503) : 404).end(ok ? "ok" : "stalled");
  })
  .listen(Number(process.env["PORT"] ?? 8000));
log("started");

const stop = async () => {
  log("stopping");
  health.close();
  await worker.stop();
  await pool.end();
  process.exit(0);
};
process.once("SIGTERM", () => void stop());
process.once("SIGINT", () => void stop());
