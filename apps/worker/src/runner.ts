import { fork } from "node:child_process";
import { constants, setPriority } from "node:os";
import { APP, type HeightInfo, REGISTRY, type Report } from "@zcash-linkcheck/core";
import { currentHeight, HostLimiter, type NetPolicy, type Target } from "@zcash-linkcheck/fetchers";
import { type Pool, tx } from "./db.ts";
import { type AlertPayload, backoff, deliver, DELIVERY_ATTEMPTS, type DeliveryConfig } from "./deliver.ts";
import { compare, hasChanges, type Known } from "./diff.ts";
import { claim, enqueue, finish, holds, type Job, retry } from "./queue.ts";
import { cleanTarget, insertScan, optedOut } from "./scans.ts";

export type ScanFn = (target: Target, height: HeightInfo) => Promise<Report>;

export interface WorkerConfig extends DeliveryConfig {
  pool: Pool;
  concurrency: number;
  /** Runs a scan. Production uses a separate process per scan. */
  scan: ScanFn;
  height: () => Promise<HeightInfo>;
  log: (event: string, data?: Record<string, unknown>) => void;
  policy?: NetPolicy;
  tickMs?: number;
}

/** Longer than any scan can take, including waiting for another scan of the same host. */
const LEASE_SECONDS = 400;
const HARD_LIMIT = { url: 45_000, github: 120_000, local: 0 };
const WEEK = "7 days";

/** The only settings a scan process may see. No database address, no API keys. */
export function childEnv(all: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const keep = ["PATH", "HOME", "LANG", "NODE_EXTRA_CA_CERTS", "ZLC_CHROMIUM", "ZLC_CHROMIUM_NO_SANDBOX"];
  return Object.fromEntries(keep.flatMap((k) => (all[k] ? [[k, all[k]]] : [])));
}

/** Scans in a child process with a clean environment. */
export const scanInChild: ScanFn = (target, height) =>
  new Promise((resolve, reject) => {
    const child = fork(new URL(import.meta.url.endsWith(".ts") ? "./scan-child.ts" : "./scan-child.js", import.meta.url), {
      env: childEnv() as NodeJS.ProcessEnv,
      execArgv: ["--max-old-space-size=512"],
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      detached: true,
    });
    try {
      // A busy scan must not keep the health check waiting, or the host restarts the worker in the middle of it.
      if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_LOW);
    } catch {
      // Not allowed here. The scan still works.
    }
    const killAll = () => {
      try {
        process.kill(-child.pid!, "SIGKILL"); // the whole group, so no browser is left behind
      } catch {
        child.kill("SIGKILL");
      }
    };
    const timer = setTimeout(() => {
      killAll();
      reject(new ScanTimeout());
    }, HARD_LIMIT[target.type]);
    child.once("message", (r) => {
      clearTimeout(timer);
      resolve(r as Report);
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      clearTimeout(timer);
      killAll();
      reject(new Error(`the scan process ended early (${code})`));
    });
    child.send({ target, height });
  });
export class ScanTimeout extends Error {
  constructor() {
    super("the scan took too long");
  }
}

/** The current height, asked for at most every ten minutes. */
export function cachedHeight(policy?: NetPolicy): () => Promise<HeightInfo> {
  let at = 0;
  let value: Promise<HeightInfo> | undefined;
  return () => {
    if (!value || Date.now() - at > 600_000) {
      at = Date.now();
      value = currentHeight(policy);
    }
    return value;
  };
}

export class Worker {
  private readonly cfg: WorkerConfig;
  private readonly hosts = new Map<string, Promise<unknown>>();
  private readonly github = new HostLimiter();
  private stopping = false;
  private loops: Promise<void>[] = [];
  private wake: (() => void)[] = [];
  /** When the loop last reached the database. Used by the health check. */
  lastOk = Date.now();

  constructor(cfg: WorkerConfig) {
    this.cfg = cfg;
  }

  start(): void {
    this.loops = [...Array.from({ length: this.cfg.concurrency }, () => this.loop()), this.ticker()];
  }
  /** Stops taking jobs and waits for the running ones. */
  async stop(): Promise<void> {
    this.stopping = true;
    for (const w of this.wake.splice(0)) w();
    await Promise.all(this.loops);
  }
  private sleep(ms: number): Promise<void> {
    return new Promise((r) => {
      const t = setTimeout(r, ms);
      this.wake.push(() => {
        clearTimeout(t);
        r();
      });
      if (this.wake.length > 100) this.wake = this.wake.slice(-50);
    });
  }

  private async loop(): Promise<void> {
    while (!this.stopping) {
      try {
        const ran = await this.runOne();
        this.lastOk = Date.now();
        if (!ran) await this.sleep(1000);
      } catch (e) {
        this.cfg.log("loop_error", { error: (e as Error).message });
        await this.sleep(5000);
      }
    }
  }
  private async ticker(): Promise<void> {
    while (!this.stopping) {
      try {
        await this.tick();
      } catch (e) {
        this.cfg.log("tick_error", { error: (e as Error).message });
      }
      await this.sleep(this.cfg.tickMs ?? 30_000);
    }
  }

  /** Runs one waiting job. Returns false when there was none. */
  async runOne(): Promise<boolean> {
    const job = await claim(this.cfg.pool, LEASE_SECONDS);
    if (!job) return false;
    const started = Date.now();
    try {
      if (job.attempts > job.max_attempts) throw new Error("the worker stopped while running this job");
      if (job.kind === "scan") await this.scan(job);
      else {
        await deliver(this.cfg.pool, job, this.cfg);
        await finish(this.cfg.pool, job);
      }
      this.cfg.log("job_done", { kind: job.kind, ms: Date.now() - started });
    } catch (e) {
      const gaveUp = await retry(this.cfg.pool, job, (e as Error).message, job.kind === "deliver" ? backoff(job.attempts) : 10);
      this.cfg.log("job_failed", { kind: job.kind, attempt: job.attempts, gaveUp, error: (e as Error).message });
      if (gaveUp && job.kind === "scan") await this.scanGaveUp(job, e instanceof ScanTimeout);
    }
    return true;
  }

  /** One scan at a time per host, which keeps the one-request-a-second promise across processes. */
  private async perHost<T>(host: string, fn: () => Promise<T>): Promise<T> {
    const before = this.hosts.get(host) ?? Promise.resolve();
    const mine = before.then(fn, fn);
    const settled = mine.catch(() => {});
    this.hosts.set(host, settled);
    try {
      return await mine;
    } finally {
      if (this.hosts.get(host) === settled) this.hosts.delete(host);
    }
  }

  private async scan(job: Job): Promise<void> {
    const { pool } = this.cfg;
    const { rows } = await pool.query<{ id: string; target: string; public_id: string; monitor_id: string | null }>(
      "update scans set status = 'running', started_at = coalesce(started_at, now()) where id = $1 and finished_at is null returning id, target, public_id, monitor_id",
      [job.ref],
    );
    const scan = rows[0];
    if (!scan) return void (await finish(pool, job)); // deleted, or already finished
    const height = await this.cfg.height();
    let report: Report;
    let blocked = "";
    let target: Target | undefined;
    try {
      // Checked again here: rows can also be written through the REST API.
      target = cleanTarget(scan.target, this.cfg.policy).target;
      if (await optedOut(pool, target)) blocked = "the owner of this site asked us not to scan it";
    } catch (e) {
      blocked = (e as Error).message;
    }
    if (blocked || !target) report = emptyReport(scan.target, height, "blocked", blocked);
    else {
      const t = target;
      if (t.type === "github") {
        await this.github.wait("codeload.github.com");
        report = await this.cfg.scan(t, height);
      } else report = await this.perHost(t.type === "url" ? new URL(t.url).hostname : "", () => this.cfg.scan(t, height));
    }
    await this.store(job, scan, report);
  }

  private async scanGaveUp(job: Job, timedOut: boolean): Promise<void> {
    const { pool } = this.cfg;
    const { rows } = await pool.query<{ id: string; target: string; monitor_id: string | null }>(
      "select id, target, monitor_id from scans where id = $1 and finished_at is null",
      [job.ref],
    );
    const s = rows[0];
    if (!s) return;
    const report = emptyReport(
      s.target,
      await this.cfg.height(),
      timedOut ? "timed_out" : "failed",
      timedOut ? "the scan took too long" : "something went wrong on our side",
    );
    await pool.query("update scans set status = $2, report = $3, finished_at = now() where id = $1", [s.id, report.status, JSON.stringify(report)]);
    if (s.monitor_id) await pool.query("update monitors set last_scan_id = $2, last_status = $3 where id = $1", [s.monitor_id, s.id, report.status]);
  }

  /** Saves the report and any alerts in one transaction, so neither exists without the other. */
  private async store(job: Job, scan: { id: string; public_id: string; monitor_id: string | null }, report: Report): Promise<void> {
    await tx(this.cfg.pool, async (db) => {
      if (!(await holds(db, job))) return; // another worker took over
      await db.query("update scans set status = $2, report = $3, finished_at = now() where id = $1", [scan.id, report.status, JSON.stringify(report)]);
      await finish(db, job);
      if (!scan.monitor_id) return;
      const { rows } = await db.query<{ user_id: string; target: string; baseline: Known[] | null; alerted_upgrades: string[] }>(
        "select user_id, target, baseline, alerted_upgrades from monitors where id = $1 for update",
        [scan.monitor_id],
      );
      const m = rows[0];
      if (!m) return;
      if (report.status !== "complete" && report.status !== "partial") {
        // Nothing was read, so nothing is known to have changed.
        await db.query("update monitors set last_scan_id = $2, last_status = $3 where id = $1", [scan.monitor_id, scan.id, report.status]);
        return;
      }
      const { baseline, changes } = compare(m.baseline, report, m.alerted_upgrades);
      await db.query(
        `update monitors set last_scan_id = $2, last_status = $3, last_success_at = now(), baseline = $4,
           alerted_upgrades = (select coalesce(array_agg(distinct x), '{}') from unnest(alerted_upgrades || $5::text[]) x) where id = $1`,
        [scan.monitor_id, scan.id, report.status, JSON.stringify(baseline), changes.upgrades.map((u) => u.id)],
      );
      if (!hasChanges(changes)) return;
      const payload: AlertPayload = { target: m.target, reportId: scan.public_id, changes };
      const alert = await db.query<{ id: string }>(
        "insert into alerts (user_id, monitor_id, dedupe_key, payload) values ($1, $2, $3, $4) on conflict (dedupe_key) do nothing returning id",
        [m.user_id, scan.monitor_id, `${scan.monitor_id}:${scan.id}`, JSON.stringify(payload)],
      );
      if (!alert.rows[0]) return;
      await db.query("insert into alert_settings (user_id) values ($1) on conflict (user_id) do nothing", [m.user_id]);
      const settings = await db.query<{ email_enabled: boolean; webhook_url: string | null }>(
        "select email_enabled, webhook_url from alert_settings where user_id = $1",
        [m.user_id],
      );
      const channels = [...(settings.rows[0]!.email_enabled ? ["email"] : []), ...(settings.rows[0]!.webhook_url ? ["webhook"] : [])];
      for (const channel of channels) {
        const d = await db.query<{ id: string }>(
          "insert into deliveries (alert_id, user_id, channel) values ($1, $2, $3) on conflict do nothing returning id",
          [alert.rows[0].id, m.user_id, channel],
        );
        if (d.rows[0]) await enqueue(db, "deliver", d.rows[0].id, DELIVERY_ATTEMPTS);
      }
    });
  }

  /** Housekeeping: rescans that are due, rescans after a registry change, and removal of expired data. */
  async tick(): Promise<void> {
    const { pool } = this.cfg;
    const height = await this.cfg.height();
    // Changes when the registry is edited, and when a scheduled upgrade's block is reached.
    const reached = REGISTRY.upgrades.filter((u) => u.height !== null && u.height <= height.height).map((u) => u.id);
    const state = `${REGISTRY.version}|${reached.join(",")}`;
    await tx(pool, async (db) => {
      await db.query("select pg_advisory_xact_lock(4242)"); // one worker at a time
      const old = await db.query<{ value: string }>("select value from app_state where key = 'registry'");
      if (old.rows[0]?.value !== state) {
        await db.query("insert into app_state (key, value) values ('registry', $1) on conflict (key) do update set value = excluded.value", [state]);
        // Every monitor is checked again, spread over an hour. Only those that are affected cause an alert.
        if (old.rows[0]) await db.query("update monitors set next_scan_at = least(next_scan_at, now() + random() * interval '1 hour')");
      }
      const due = await db.query<{ id: string; user_id: string; target: string; target_key: string; target_type: "url" | "github" }>(
        `update monitors m set next_scan_at = now() + interval '${WEEK}' where id in (select id from monitors where next_scan_at <= now() order by next_scan_at limit 20 for update skip locked)
         returning id, user_id, target, target_key, target_type`,
      );
      for (const m of due.rows) await insertScan(db, { name: m.target, key: m.target_key, type: m.target_type }, { id: m.id, userId: m.user_id });
      if (due.rows.length) this.cfg.log("rescans", { count: due.rows.length });
    });
    await pool.query("delete from scans s where expires_at < now() and not exists (select 1 from saved_reports r where r.scan_id = s.id)");
    await pool.query("delete from jobs where status in ('done', 'dead') and created_at < now() - interval '7 days'");
    await pool.query("delete from rate_limits where window_start < now() - interval '2 days'");
    await pool.query("delete from alerts where created_at < now() - interval '90 days'");
  }
}

function emptyReport(target: string, height: HeightInfo, status: Report["status"], reason: string): Report {
  const now = new Date().toISOString();
  return {
    tool: APP.name,
    toolVersion: APP.version,
    ruleVersion: REGISTRY.version,
    target,
    targetType: target.startsWith("https://github.com/") ? "github" : "url",
    status,
    statusReason: reason,
    startedAt: now,
    finishedAt: now,
    height,
    coverage: { scanned: 0, missed: [], skipped: 0 },
    findings: [],
    hidden: 0,
    ignored: [],
  };
}
