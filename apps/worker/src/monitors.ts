import { randomBytes } from "node:crypto";
import { bareHost, checkUrl, type NetPolicy, portOf, PUBLIC_ONLY, resolvePinned } from "@zcash-linkcheck/fetchers";
import { asUser, type Db, type Pool } from "./db.ts";
import { isAffected, type Known } from "./diff.ts";
import { cleanTarget, optedOut, UserError } from "./scans.ts";

export const MAX_MONITORS = 10;

export interface MonitorView {
  id: string;
  target: string;
  created_at: Date;
  next_scan_at: Date;
  last_status: string | null;
  last_success_at: Date | null;
  last_public_id: string | null;
  baseline: Known[] | null;
  badge_enabled: boolean;
  badge_id: string;
}
const COLUMNS = `m.id, m.target, m.created_at, m.next_scan_at, m.last_status, m.last_success_at, m.baseline, m.badge_enabled, m.badge_id,
  (select s.public_id from scans s where s.id = m.last_scan_id) as last_public_id`;

const uuid = (id: string): string => {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw new UserError(404, "not_found", "This was not found.");
  return id;
};

export const listMonitors = (pool: Pool, userId: string): Promise<MonitorView[]> =>
  asUser(pool, userId, async (db) => (await db.query<MonitorView>(`select ${COLUMNS} from monitors m order by m.created_at`)).rows);

export async function addMonitor(pool: Pool, userId: string, input: unknown, policy?: NetPolicy): Promise<string> {
  const t = cleanTarget(input, policy);
  if (await optedOut(pool, t.target)) throw new UserError(403, "opted_out", "The owner of this site asked us not to scan it.");
  try {
    return await asUser(pool, userId, async (db) => {
      const { rows } = await db.query<{ id: string }>("insert into monitors (user_id, target, target_key, target_type) values ($1, $2, $3, $4) returning id", [
        userId,
        t.name,
        t.key,
        t.type,
      ]);
      return rows[0]!.id;
    });
  } catch (e) {
    const err = e as Error & { code?: string };
    if (err.message === "monitor_limit") throw new UserError(409, "monitor_limit", `You can watch up to ${MAX_MONITORS} sites or repos.`);
    if (err.message === "monitor_rate") throw new UserError(429, "rate_limited", "You've added many today. Please try again tomorrow.");
    if (err.code === "23505") throw new UserError(409, "duplicate", "You are already watching this.");
    throw e;
  }
}

export async function removeMonitor(pool: Pool, userId: string, id: string): Promise<void> {
  await asUser(pool, userId, (db) => db.query("delete from monitors where id = $1", [uuid(id)]));
}
export async function setBadge(pool: Pool, userId: string, id: string, enabled: boolean): Promise<void> {
  await asUser(pool, userId, (db) => db.query("update monitors set badge_enabled = $2 where id = $1", [uuid(id), enabled]));
}

export interface HistoryRow {
  public_id: string;
  status: string;
  created_at: Date;
  problems: number;
}
export const monitorHistory = (pool: Pool, userId: string, id: string): Promise<{ monitor: MonitorView; history: HistoryRow[] } | null> =>
  asUser(pool, userId, async (db) => {
    const m = await db.query<MonitorView>(`select ${COLUMNS} from monitors m where m.id = $1`, [uuid(id)]);
    if (!m.rows[0]) return null;
    const h = await db.query<HistoryRow>(
      `select public_id, status, created_at,
         (select count(*)::int from jsonb_array_elements(coalesce(report -> 'findings', '[]'::jsonb)) f where f ->> 'severity' in ('critical', 'error')) as problems
       from scans where monitor_id = $1 order by created_at desc limit 30`,
      [id],
    );
    return { monitor: m.rows[0], history: h.rows };
  });

// Alert settings -------------------------------------------------------------------------------------------------------

export interface AlertSettings {
  email_enabled: boolean;
  webhook_url: string | null;
}
const ensureSettings = (db: Db, userId: string) => db.query("insert into alert_settings (user_id) values ($1) on conflict (user_id) do nothing", [userId]);

export const getSettings = (pool: Pool, userId: string): Promise<AlertSettings> =>
  asUser(pool, userId, async (db) => {
    const { rows } = await db.query<AlertSettings>("select email_enabled, webhook_url from alert_settings");
    return rows[0] ?? { email_enabled: true, webhook_url: null };
  });

export const setEmail = (pool: Pool, userId: string, enabled: boolean): Promise<unknown> =>
  asUser(pool, userId, (db) =>
    db.query("insert into alert_settings (user_id, email_enabled) values ($1, $2) on conflict (user_id) do update set email_enabled = excluded.email_enabled", [
      userId,
      enabled,
    ]),
  );

/** Saves a webhook and returns its new signing secret, which is shown once. An empty URL removes it. */
export async function setWebhook(pool: Pool, userId: string, url: string, policy: NetPolicy = PUBLIC_ONLY): Promise<string | null> {
  const clean = url.trim();
  await ensureSettings(pool, userId);
  if (!clean) {
    await pool.query("update alert_settings set webhook_url = null, webhook_secret = null where user_id = $1", [userId]);
    return null;
  }
  try {
    const u = checkUrl(clean, policy);
    if (u.protocol !== "https:" && policy === PUBLIC_ONLY) throw new Error("webhooks need https");
    await resolvePinned(bareHost(u), portOf(u), policy);
  } catch (e) {
    throw new UserError(400, "bad_webhook", `This webhook address can't be used: ${(e as Error).message}.`);
  }
  const secret = `whsec_${randomBytes(24).toString("base64url")}`;
  await pool.query("update alert_settings set webhook_url = $2, webhook_secret = $3 where user_id = $1", [userId, clean, secret]);
  return secret;
}

export async function unsubscribe(pool: Pool, token: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(token)) return false;
  const { rowCount } = await pool.query("update alert_settings set email_enabled = false where unsubscribe_token = $1", [token]);
  return rowCount === 1;
}

export interface DeliveryRow {
  id: string;
  channel: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: Date;
  target: string;
}
export const listDeliveries = (pool: Pool, userId: string): Promise<DeliveryRow[]> =>
  asUser(
    pool,
    userId,
    async (db) =>
      (
        await db.query<DeliveryRow>(
          `select d.id, d.channel, d.status, d.attempts, d.last_error, d.created_at, m.target
           from deliveries d join alerts a on a.id = d.alert_id join monitors m on m.id = a.monitor_id order by d.created_at desc limit 20`,
        )
      ).rows,
  );

// Saved reports and data deletion --------------------------------------------------------------------------------------

export async function saveReport(pool: Pool, userId: string, publicId: string, saved: boolean): Promise<void> {
  // The report may have been made by anyone, so it is looked up by its unguessable id first.
  const { rows } = await pool.query<{ id: string }>("select id from scans where public_id = $1", [publicId]);
  if (!rows[0]) throw new UserError(404, "not_found", "This report was not found.");
  const sql = saved
    ? "insert into saved_reports (user_id, scan_id) values ($1, $2) on conflict do nothing"
    : "delete from saved_reports where user_id = $1 and scan_id = $2";
  await asUser(pool, userId, (db) => db.query(sql, [userId, rows[0]!.id]));
}
export const isSaved = (pool: Pool, userId: string, publicId: string): Promise<boolean> =>
  pool
    .query("select 1 from saved_reports r join scans s on s.id = r.scan_id where r.user_id = $1 and s.public_id = $2", [userId, publicId])
    .then((r) => (r.rowCount ?? 0) > 0);

export async function listSaved(pool: Pool, userId: string): Promise<{ public_id: string; target: string; created_at: Date }[]> {
  const { rows } = await pool.query<{ public_id: string; target: string; created_at: Date }>(
    "select s.public_id, s.target, s.created_at from saved_reports r join scans s on s.id = r.scan_id where r.user_id = $1 order by r.created_at desc limit 50",
    [userId],
  );
  return rows;
}

/** Removes the account. Every table with personal data cascades from it. */
export async function deleteAccount(pool: Pool, userId: string): Promise<void> {
  await pool.query("delete from rate_limits where key = any($1)", [[`monitor:${userId}`, `scan:user:${userId}`]]);
  await pool.query("delete from auth.users where id = $1", [userId]);
}

// Badges ---------------------------------------------------------------------------------------------------------------

export type BadgeState = "passing" | "needs attention" | "unknown";
export const BADGE_MAX_AGE_DAYS = 14;

export async function badgeState(pool: Pool, badgeId: string, now = new Date()): Promise<BadgeState | null> {
  if (!/^[0-9a-f]{64}$/.test(badgeId)) return null;
  const { rows } = await pool.query<{ baseline: Known[] | null; last_success_at: Date | null; report_status: string | null }>(
    `select baseline, last_success_at, (select status from scans s where s.id = m.last_scan_id) as report_status
     from monitors m where badge_id = $1 and badge_enabled`,
    [badgeId],
  );
  const m = rows[0];
  if (!m) return null;
  if (!m.last_success_at || !m.baseline || now.getTime() - m.last_success_at.getTime() > BADGE_MAX_AGE_DAYS * 86_400_000) return "unknown";
  return isAffected(m.baseline) ? "needs attention" : "passing";
}
