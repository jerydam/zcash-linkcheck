import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Finding, HeightInfo, Report, Severity } from "@zcash-linkcheck/core";
import type { NetPolicy, Target } from "@zcash-linkcheck/fetchers";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Mail, startMail } from "../../../test/mocks.ts";
import { sharedSql } from "../../../scripts/shared-schema.ts";
import { startPostgres } from "../../../test/postgres.ts";
import { allow, asUser, createPool, pem, type Pool } from "../src/db.ts";
import { backoff, emailContent, sign, verify } from "../src/deliver.ts";
import { compare, type Known } from "../src/diff.ts";
import {
  addMonitor,
  badgeState,
  deleteAccount,
  getSettings,
  listDeliveries,
  listMonitors,
  listSaved,
  monitorHistory,
  removeMonitor,
  saveReport,
  setBadge,
  setEmail,
  setWebhook,
  unsubscribe,
} from "../src/monitors.ts";
import { claim, enqueue, finish, holds, retry } from "../src/queue.ts";
import { childEnv, scanInChild, ScanTimeout, Worker, type WorkerConfig } from "../src/runner.ts";
import { createScan, getScan, optOutNames, visitorUnit } from "../src/scans.ts";

const H: HeightInfo = { height: 3_715_220, source: "supplied", asOf: "2026-12-26" };
const finding = (fp: string, severity: Severity = "error", over: Partial<Finding> = {}): Finding => ({
  ruleId: "ZLC001",
  severity,
  confidence: "high",
  title: "Most people can't pay this Sapling address",
  subject: `zs1${fp}`,
  explanation: "e",
  fix: "f",
  sources: ["https://zips.z.cash/zip-0219"],
  locations: [{ path: "https://shop.example/donate", surface: "live_payment", via: "text" }],
  height: H.height,
  ruleVersion: "t",
  fingerprint: fp,
  ...over,
});
const report = (status: Report["status"], findings: Finding[] = [], over: Partial<Report> = {}): Report => ({
  tool: "t",
  toolVersion: "0",
  ruleVersion: "t",
  target: "https://shop.example/",
  targetType: "url",
  status,
  startedAt: "",
  finishedAt: "",
  height: H,
  coverage: { scanned: 1, missed: [], skipped: 0, pages: [] },
  findings,
  hidden: 0,
  ignored: [],
  ...over,
});

let pool: Pool;
let stopPg: () => Promise<void>;
let mail: Awaited<ReturnType<typeof startMail>>;
let hook: http.Server;
let hookPort: number;
let hookStatus = 200;
let hooks: { body: string; sig: string }[] = [];
/** Lets webhooks reach the test server and nothing else that is private. */
const policy: NetPolicy = {
  resolve: async (h) => (h.endsWith(".test") ? ["127.0.0.1"] : h === "inside.example" ? ["10.0.0.5"] : ["93.184.215.14"]),
  allowIp: (ip, port) => ip === "93.184.215.14" || (ip === "127.0.0.1" && port === hookPort),
  allowPort: (p) => p === 80 || p === 443 || p === hookPort,
};
let next: (t: Target) => Promise<Report>;
let worker: Worker;
let events: string[] = [];

let cfg: WorkerConfig;
beforeAll(async () => {
  const p = await startPostgres();
  stopPg = p.stop;
  pool = createPool(p.url, 10);
  mail = await startMail();
  hook = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      hooks.push({ body, sig: String(req.headers["x-linkcheck-signature"]) });
      res.writeHead(hookStatus, hookStatus === 302 ? { location: "http://inside.example/" } : {}).end();
    });
  });
  await new Promise<void>((r) => hook.listen(0, "127.0.0.1", r));
  hookPort = (hook.address() as AddressInfo).port;
  cfg = {
    pool,
    concurrency: 1,
    scan: (t) => next(t),
    height: async () => H,
    log: (e, d) => events.push(`${e} ${JSON.stringify(d ?? {})}`),
    policy,
    siteUrl: "https://site.example",
    resendKey: "test",
    resendUrl: mail.url,
    from: "alerts@site.example",
  };
  worker = new Worker(cfg);
}, 60_000);
afterAll(async () => {
  hook?.close();
  mail?.close();
  await pool?.end();
  await stopPg?.();
});
beforeEach(async () => {
  await pool.query("truncate auth.users, scans, jobs, rate_limits, opt_outs, app_state cascade");
  mail.sent.length = 0;
  hooks = [];
  hookStatus = 200;
  events = [];
  next = async () => report("complete");
});

const user = async (email: string): Promise<string> =>
  (await pool.query<{ id: string }>("insert into auth.users (email) values ($1) returning id", [email])).rows[0]!.id;
const drain = async () => {
  while (await worker.runOne());
};
const rescan = async (r: Report) => {
  next = async () => r;
  await pool.query("update monitors set next_scan_at = now()");
  await worker.tick();
  await drain();
};
const ip = (k: string) => ({ ipKey: k });

describe("queue", () => {
  it("gives each job to one worker, even with many asking at once", async () => {
    for (let i = 0; i < 20; i++) await enqueue(pool, "scan", crypto.randomUUID(), 2);
    const got = await Promise.all(Array.from({ length: 30 }, () => claim(pool, 60)));
    const ids = got.filter(Boolean).map((j) => j!.id);
    expect(ids).toHaveLength(20);
    expect(new Set(ids).size).toBe(20);
  });
  it("creates the same job once, retries with a delay, and gives up", async () => {
    const ref = crypto.randomUUID();
    await Promise.all([enqueue(pool, "scan", ref, 2), enqueue(pool, "scan", ref, 2)]);
    const a = (await claim(pool, 60))!;
    expect(await claim(pool, 60)).toBeNull();
    expect(await retry(pool, a, "x", 60)).toBe(false);
    expect(await claim(pool, 60)).toBeNull();
    await pool.query("update jobs set run_at = now()");
    expect(await retry(pool, (await claim(pool, 60))!, "x", 0)).toBe(true);
    expect(await claim(pool, 60)).toBeNull();
  });
  it("hands a crashed worker's job on, and stops the old worker from writing", async () => {
    await enqueue(pool, "scan", crypto.randomUUID(), 3);
    const old = (await claim(pool, 60))!;
    await pool.query("update jobs set lease_until = now() - interval '1 second'");
    const now = (await claim(pool, 60))!;
    expect(now.id).toBe(old.id);
    expect(await holds(pool, old)).toBe(false);
    expect(await holds(pool, now)).toBe(true);
    await finish(pool, old);
    expect((await pool.query("select status from jobs")).rows[0]).toEqual({ status: "running" });
  });
});

describe("scans", () => {
  it("runs a scan from start to finish", async () => {
    const { id } = await createScan(pool, "shop.example", ip("a"), policy);
    expect(id).toMatch(/^[\w-]{32}$/);
    expect(await getScan(pool, id)).toMatchObject({ status: "queued", report: null, target: "https://shop.example/" });
    next = async () => report("complete", [finding("a")]);
    await drain();
    expect(await getScan(pool, id)).toMatchObject({ status: "complete", report: { findings: [{ fingerprint: "a" }] } });
  });
  it("makes one scan for identical requests, also at the same moment", async () => {
    const all = await Promise.all(["https://shop.example", "shop.example/", "https://SHOP.example/#x"].map((t) => createScan(pool, t, ip("a"), policy)));
    expect(new Set(all.map((x) => x.id)).size).toBe(1);
    expect(all.filter((x) => !x.reused)).toHaveLength(1);
    expect((await pool.query("select 1 from jobs")).rowCount).toBe(1);
  });
  it("limits scans by address and by account", async () => {
    const tries = await Promise.allSettled(Array.from({ length: 22 }, (_, i) => createScan(pool, `s${i}.example`, ip("one"), policy)));
    expect(tries.filter((t) => t.status === "rejected")).toHaveLength(2);
    await expect(createScan(pool, "x.example", ip("two"), policy)).resolves.toBeTruthy();
    expect(await Promise.all([1, 2, 3].map(() => allow(pool, "k", 2, 60)))).toEqual(expect.arrayContaining([true, true, false]));
  });
  it("refuses bad targets and owners who opted out", async () => {
    for (const t of ["", "localhost", "file:///etc/passwd", "http://u:p@a.example", "/etc", "http://a.example:22", 5, null, "x".repeat(3000)])
      await expect(createScan(pool, t, ip("a"), policy), String(t)).rejects.toMatchObject({ status: 400 });
    await pool.query("insert into opt_outs values ('quiet.example'), ('github.com/quiet')");
    for (const t of ["www.quiet.example/x", "https://github.com/Quiet/repo"])
      await expect(createScan(pool, t, ip("a"), policy)).rejects.toMatchObject({ code: "opted_out" });
    expect(optOutNames({ type: "url", url: "https://a.b.example/" })).toEqual(["a.b.example", "b.example"]);
  });
  it("reports a scan that keeps crashing as failed, and one that hangs as timed out", async () => {
    for (const [err, status] of [
      [new Error("boom"), "failed"],
      [new ScanTimeout(), "timed_out"],
    ] as const) {
      const { id } = await createScan(pool, `${status.replace("_", "")}.example`, ip("a"), policy);
      next = async () => Promise.reject(err);
      await drain();
      await pool.query("update jobs set run_at = now()");
      await drain();
      expect(await getScan(pool, id)).toMatchObject({ status, report: { status, findings: [] } });
    }
  });
  it("deletes expired reports unless somebody saved them", async () => {
    const u = await user("a@example.com");
    const a = await createScan(pool, "a.example", ip("a"), policy);
    const b = await createScan(pool, "b.example", ip("a"), policy);
    await drain();
    await saveReport(pool, u, b.id, true);
    await pool.query("update scans set expires_at = now() - interval '1 minute'");
    expect(await getScan(pool, a.id)).toBeNull();
    await worker.tick();
    expect((await pool.query("select public_id from scans")).rows).toEqual([{ public_id: b.id }]);
    expect(await getScan(pool, b.id)).not.toBeNull();
    expect(await listSaved(pool, u)).toHaveLength(1);
    await saveReport(pool, u, b.id, false);
    await worker.tick();
    expect(await getScan(pool, b.id)).toBeNull();
  });
});

describe("access between accounts", () => {
  it("hides every table's rows from other people, and server tables from everyone", async () => {
    const [a, b] = [await user("a@example.com"), await user("b@example.com")];
    await addMonitor(pool, a, "shop.example", policy);
    await setWebhook(pool, a, `http://hook.test:${hookPort}/`, policy);
    await rescan(report("complete"));
    await rescan(report("complete", [finding("n")]));
    const { rows } = await pool.query<{ public_id: string }>("select public_id from scans limit 1");
    await saveReport(pool, a, rows[0]!.public_id, true);
    const count = (who: string, t: string) =>
      asUser(pool, who, async (db) => (await db.query<{ n: number }>(`select count(*)::int as n from ${t}`)).rows[0]!.n);
    for (const t of ["scans", "saved_reports", "monitors", "alerts", "deliveries"]) {
      expect(await count(a, t), t).toBeGreaterThan(0);
      expect(await count(b, t), t).toBe(0);
    }
    const sees = (who: string) => asUser(pool, who, (db) => db.query("select user_id from alert_settings")).then((r) => r.rowCount);
    expect([await sees(a), await sees(b)]).toEqual([1, 0]);
    for (const t of ["jobs", "rate_limits", "opt_outs", "app_state"]) await expect(count(a, t), t).rejects.toThrow(/permission denied/);
    // Every table has row-level security on.
    const open = await pool.query(
      "select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relkind = 'r' and not relrowsecurity",
    );
    expect(open.rows).toEqual([]);
  });
  it("stops people from writing other rows, server columns or secrets", async () => {
    const [a, b] = [await user("a@example.com"), await user("b@example.com")];
    const id = await addMonitor(pool, a, "shop.example", policy);
    const as = (who: string, sql: string, args: unknown[] = []) => asUser(pool, who, (db) => db.query(sql, args));
    await expect(as(b, "insert into monitors (user_id, target, target_key, target_type) values ($1, 'x', 'x', 'url')", [a])).rejects.toThrow(
      /row-level security/,
    );
    expect((await as(b, "delete from monitors where id = $1", [id])).rowCount).toBe(0);
    expect((await as(b, "update monitors set badge_enabled = true where id = $1", [id])).rowCount).toBe(0);
    for (const sql of [
      "update monitors set last_success_at = now()",
      "update monitors set next_scan_at = now()",
      "update alert_settings set webhook_url = 'http://10.0.0.1'",
      "select webhook_secret from alert_settings",
      "select unsubscribe_token from alert_settings",
      "insert into scans (public_id, target, target_key, target_type) values (repeat('a', 32), 'x', 'x', 'url')",
      "update scans set status = 'complete'",
      "select * from auth.users",
    ])
      await expect(as(a, sql), sql).rejects.toThrow(/permission denied/);
    const anon = (sql: string) => asUser(pool, a, (db) => db.query("set local role anon").then(() => db.query(sql)));
    for (const t of ["scans", "monitors", "alerts", "alert_settings"]) await expect(anon(`select 1 from ${t}`), t).rejects.toThrow(/permission denied/);
  });
  it("allows ten monitors, however they are added", async () => {
    const a = await user("a@example.com");
    const all = await Promise.allSettled(Array.from({ length: 13 }, (_, i) => addMonitor(pool, a, `s${i}.example`, policy)));
    expect(all.filter((x) => x.status === "fulfilled")).toHaveLength(10);
    expect((await listMonitors(pool, a)).length).toBe(10);
    await removeMonitor(pool, a, (await listMonitors(pool, a))[0]!.id);
    // Which ten of the thirteen got in is up to chance.
    const kept = (await listMonitors(pool, a))[0]!.target;
    await expect(addMonitor(pool, a, kept, policy)).rejects.toMatchObject({ code: "duplicate" });
    await expect(addMonitor(pool, a, "new.example", policy)).resolves.toBeTruthy();
    await expect(removeMonitor(pool, a, "nonsense")).rejects.toMatchObject({ status: 404 });
  });
  it("checks targets again when a row was written past the website", async () => {
    const a = await user("a@example.com");
    await asUser(pool, a, (db) =>
      db.query("insert into monitors (user_id, target, target_key, target_type) values ($1, 'file:///etc/passwd', 'x', 'url')", [a]),
    );
    next = async () => Promise.reject(new Error("must not run"));
    await worker.tick();
    await drain();
    expect((await listMonitors(pool, a))[0]).toMatchObject({ last_status: "blocked", last_success_at: null });
  });
});

describe("comparing scans", () => {
  const k = (fp: string, severity: Severity = "error", paths = ["https://shop.example/donate"]): Known => ({
    fingerprint: fp,
    ruleId: "ZLC001",
    title: "t",
    subject: fp,
    severity,
    paths,
  });
  it("finds new, worse and fixed problems, and says nothing about the first scan or notices", () => {
    expect(compare(null, report("complete", [finding("a")]), []).changes).toEqual({ new: [], worse: [], fixed: [], upgrades: [] });
    const { changes } = compare([k("a", "warning"), k("gone")], report("complete", [finding("a"), finding("b"), finding("n", "notice")]), []);
    expect([changes.new, changes.worse, changes.fixed].map((x) => x.map((y) => y.fingerprint))).toEqual([["b"], ["a"], ["gone"]]);
  });
  it("says fixed only when the place was read", () => {
    const base = [k("a")];
    const partial = (pages: string[]) => compare(base, report("partial", [], { coverage: { scanned: 1, missed: [], skipped: 0, pages } }), []);
    expect(partial([]).changes.fixed).toEqual([]);
    expect(partial([]).baseline).toEqual(base);
    expect(partial(["https://shop.example/donate"]).changes.fixed).toHaveLength(1);
    const repo = (missed: string) =>
      compare(
        [k("a", "error", ["README.md"])],
        report("partial", [], { targetType: "github", coverage: { scanned: 1, missed: [{ path: missed, reason: "" }], skipped: 0 } }),
        [],
      ).changes.fixed.length;
    expect([repo("README.md"), repo("(rest of the repo)"), repo("big.txt")]).toEqual([0, 0, 1]);
  });
  it("tells about a newly scheduled upgrade once, and never about a proposal", () => {
    const u = {
      id: "nu9",
      name: "NU9",
      status: "scheduled" as const,
      network: "main" as const,
      height: 4_000_000,
      date: "2027-06-01",
      affects: ["ZLC011" as const],
      sources: ["https://z.cash"],
      summary: "s",
      lastChecked: "2026-12-26",
      impact: "sapling-first" as const,
    };
    const r = report("complete", [finding("x", "notice", { ruleId: "ZLC011", upgradeId: "nu9" })]);
    expect(compare([], r, [], { version: "t", upgrades: [u] }).changes.upgrades).toMatchObject([{ id: "nu9", height: 4_000_000 }]);
    expect(compare([], r, ["nu9"], { version: "t", upgrades: [u] }).changes.upgrades).toEqual([]);
    expect(compare([], r, [], { version: "t", upgrades: [{ ...u, status: "proposed", height: null }] }).changes.upgrades).toEqual([]);
  });
});

describe("monitoring and alerts", () => {
  const setup = async () => {
    const u = await user("owner@example.com");
    const id = await addMonitor(pool, u, "shop.example", policy);
    await rescan(report("complete"));
    return { u, id };
  };
  it("emails about new and fixed problems once, and stays quiet when nothing changed or a scan failed", async () => {
    const { u, id } = await setup();
    expect(mail.sent).toHaveLength(0);
    await rescan(report("complete", [finding("n")]));
    expect(mail.sent.map((m: Mail) => m.subject)).toEqual(["New Zcash problem on shop.example"]);
    expect(mail.sent[0]).toMatchObject({ to: ["owner@example.com"], headers: { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });
    for (const s of ["failed", "timed_out", "blocked", "partial"] as const) await rescan(report(s));
    await rescan(report("complete", [finding("n")]));
    expect(mail.sent).toHaveLength(1);
    await rescan(report("complete"));
    expect(mail.sent[1]!.subject).toBe("Zcash problem fixed on shop.example");
    expect((await monitorHistory(pool, u, id))!.history).toHaveLength(8);
  });
  it("sends signed webhooks, retries with a growing delay, and logs each result", async () => {
    const { u } = await setup();
    await setEmail(pool, u, false);
    const secret = (await setWebhook(pool, u, `http://hook.test:${hookPort}/in`, policy))!;
    hookStatus = 500;
    await rescan(report("complete", [finding("n")]));
    expect(await listDeliveries(pool, u)).toMatchObject([
      { channel: "webhook", status: "pending", attempts: 1, last_error: "the webhook answered with status 500" },
    ]);
    const wait = await pool.query<{ s: number }>("select extract(epoch from run_at - now())::int as s from jobs where kind = 'deliver'");
    expect(wait.rows[0]!.s).toBeGreaterThan(50);
    hookStatus = 200;
    await pool.query("update jobs set run_at = now() where kind = 'deliver'");
    await drain();
    expect(await listDeliveries(pool, u)).toMatchObject([{ status: "sent", attempts: 2 }]);
    expect(mail.sent).toHaveLength(0);
    const last = hooks.at(-1)!;
    expect(verify(secret, last.body, last.sig)).toBe(true);
    expect(verify(secret, `${last.body} `, last.sig)).toBe(false);
    expect(verify("other", last.body, last.sig)).toBe(false);
    expect(verify(secret, "b", sign(secret, "b", 1000), 2000)).toBe(false);
    expect(JSON.parse(last.body)).toMatchObject({ type: "monitor.changed", changes: { new: [{ fingerprint: "n" }] } });
    expect([1, 2, 3, 4, 5].map(backoff)).toEqual([60, 300, 1800, 7200, 43_200]);
  });
  it("keeps webhooks off private networks, when saved, when sent and after a redirect", async () => {
    const { u } = await setup();
    for (const url of ["http://127.0.0.1/", "http://169.254.169.254/", "http://inside.example/", "file:///x", "http://a:b@hook.test/"])
      await expect(setWebhook(pool, u, url, policy), url).rejects.toMatchObject({ code: "bad_webhook" });
    await expect(setWebhook(pool, u, "http://plain.example/")).rejects.toMatchObject({ code: "bad_webhook" });
    await setWebhook(pool, u, `http://hook.test:${hookPort}/`, policy);
    hookStatus = 302;
    await rescan(report("complete", [finding("n")]));
    expect((await listDeliveries(pool, u)).find((d) => d.channel === "webhook")).toMatchObject({ status: "pending" });
    await pool.query("update alert_settings set webhook_url = 'http://inside.example/'");
    await pool.query("update jobs set run_at = now() where kind = 'deliver'");
    hooks = [];
    await drain();
    expect(hooks).toEqual([]);
    expect((await listDeliveries(pool, u)).find((d) => d.channel === "webhook")!.last_error).toMatch(/private or reserved/);
  });
  it("does not send an email twice, and stops after unsubscribing", async () => {
    const { u } = await setup();
    mail.failNext.push(503);
    await rescan(report("complete", [finding("n")]));
    expect(mail.sent).toHaveLength(0);
    await pool.query("update jobs set run_at = now() where kind = 'deliver'");
    await drain();
    await pool.query("update jobs set status = 'queued', run_at = now() where kind = 'deliver'");
    await drain();
    expect(mail.sent).toHaveLength(1);
    const token = /token=([0-9a-f]+)/.exec(mail.sent[0]!.text)![1]!;
    expect(await unsubscribe(pool, "0".repeat(64))).toBe(false);
    expect(await unsubscribe(pool, token)).toBe(true);
    expect(await getSettings(pool, u)).toMatchObject({ email_enabled: false });
    await rescan(report("complete"));
    expect(mail.sent).toHaveLength(1);
  });
  it("escapes scanned text in emails and keeps line breaks out of subjects", () => {
    const evil: Known = { fingerprint: "x", ruleId: "ZLC006", title: "t", subject: "<img src=x>\r\nBcc: a", severity: "error", paths: [] };
    const m = emailContent(
      { target: "https://a.example/<b>\r\nBcc: x", reportId: "r", changes: { new: [evil], worse: [], fixed: [], upgrades: [] } },
      "https://s",
      "https://u",
    );
    expect(m.html).not.toMatch(/<img|<b>/);
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.text).toContain("never ask for a seed phrase");
  });
  it("rescans everyone after a registry change, but only once", async () => {
    await setup();
    const soon = () => pool.query("select 1 from monitors where next_scan_at < now() + interval '1 hour'").then((r) => r.rowCount);
    await worker.tick();
    expect(await soon()).toBe(0);
    await pool.query("update app_state set value = 'older'");
    await worker.tick();
    expect(await soon()).toBe(1);
  });
  it("shows a badge only when it is on, and unknown when the last good scan is old", async () => {
    const { u, id } = await setup();
    const badge = (await listMonitors(pool, u))[0]!.badge_id;
    expect(await badgeState(pool, badge)).toBeNull();
    await setBadge(pool, u, id, true);
    expect(await badgeState(pool, badge)).toBe("passing");
    await rescan(report("complete", [finding("n")]));
    expect(await badgeState(pool, badge)).toBe("needs attention");
    await rescan(report("failed"));
    expect(await badgeState(pool, badge)).toBe("needs attention");
    expect(await badgeState(pool, badge, new Date(Date.now() + 15 * 86_400_000))).toBe("unknown");
    expect(await badgeState(pool, "x")).toBeNull();
  });
  it("deletes everything that belongs to an account", async () => {
    const { u } = await setup();
    await setWebhook(pool, u, `http://hook.test:${hookPort}/`, policy);
    await rescan(report("complete", [finding("n")]));
    await deleteAccount(pool, u);
    for (const t of ["monitors", "alert_settings", "alerts", "deliveries", "saved_reports", "scans", "auth.users"])
      expect((await pool.query(`select 1 from ${t}`)).rowCount, t).toBe(0);
    expect((await pool.query("select 1 from rate_limits where key like $1", [`%${u}%`])).rowCount).toBe(0);
  });
});

it("can share a database with another app, without reaching its data", async () => {
  await pool.query("create table game_players (name text); insert into game_players values ('someone')");
  await pool.query(sharedSql());
  await pool.query("alter role linkcheck_app login password 'test-only'");
  const url = new URL((pool as unknown as { options: { connectionString: string } }).options.connectionString);
  url.username = "linkcheck_app";
  url.password = "test-only";
  const own = createPool(url.href, 3);
  try {
    const { id } = await createScan(own, "https://shared.example/", { ipKey: "shared" }, policy);
    const w = new Worker({ ...cfg, pool: own });
    await w.tick();
    expect(await w.runOne()).toBe(true);
    expect(await getScan(own, id)).toMatchObject({ status: "complete" });
    expect((await pool.query("select 1 from public.scans where public_id = $1", [id])).rowCount).toBe(0);
    for (const t of ["public.game_players", "auth.users", "public.scans"])
      await expect(own.query(`select * from ${t}`), t).rejects.toThrow(/permission denied/);
    await expect(own.query("set role postgres")).rejects.toThrow(/permission denied/);
    await expect(own.query("set role authenticated")).rejects.toThrow(/permission denied/);
  } finally {
    await own.end();
    await pool.query("drop table game_players");
  }
});

it("accepts a certificate on one line", () => {
  const lines = "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----";
  for (const v of [lines, lines.replaceAll("\n", "\\n"), `"${lines.replaceAll("\n", "\\n")}"\n`]) expect(pem(v)).toBe(lines);
});

it("counts a whole IPv6 network as one visitor", () => {
  expect(visitorUnit("203.0.113.9")).toBe("203.0.113.9");
  expect(visitorUnit("::ffff:203.0.113.9")).toBe("203.0.113.9");
  for (const ip of ["2001:db8::1", "2001:db8::2:3", "2001:0db8:0:0:9:9:9:9"]) expect(visitorUnit(ip)).toBe("2001:db8:0:0");
  expect(visitorUnit("2001:db8:0:1::1")).not.toBe("2001:db8:0:0");
});

it("scans in a separate process that gets no secrets and still refuses private addresses", async () => {
  expect(Object.keys(childEnv({ PATH: "/bin", DATABASE_URL: "x", RESEND_API_KEY: "x" }))).toEqual(["PATH"]);
  const r = await scanInChild({ type: "url", url: "http://127.0.0.1/" }, H);
  expect(r).toMatchObject({ status: "failed", findings: [], height: { height: H.height } });
  expect(r.statusReason).toMatch(/private or reserved/);
});

it("runs as a loop and stops cleanly", async () => {
  const { id } = await createScan(pool, "loop.example", ip("a"), policy);
  worker.start();
  await expect.poll(async () => (await getScan(pool, id))?.status, { timeout: 5000 }).toBe("complete");
  await worker.stop();
  expect(events.some((e) => e.startsWith("job_done"))).toBe(true);
});
