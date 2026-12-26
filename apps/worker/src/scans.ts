import { randomBytes } from "node:crypto";
import type { Report, ScanStatus } from "@zcash-linkcheck/core";
import { FetchError, type NetPolicy, parseTarget, PUBLIC_ONLY, type Target, targetName } from "@zcash-linkcheck/fetchers";
import { allow, type Db, type Pool, tx } from "./db.ts";
import { enqueue } from "./queue.ts";

export type JobStatus = "queued" | "running" | ScanStatus;
export interface ScanView {
  id: string;
  status: JobStatus;
  target: string;
  createdAt: string;
  expiresAt: string;
  report: Report | null;
}

/** An error whose message is safe and useful to show to the person who made the request. */
export class UserError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const RECENT_MINUTES = 15;
const MAX_QUEUED = 500;
const IP_PER_HOUR = 20;
const USER_PER_HOUR = 60;

export interface CleanTarget {
  target: Target;
  name: string;
  key: string;
  type: "url" | "github";
}

export function cleanTarget(input: unknown, policy: NetPolicy = PUBLIC_ONLY): CleanTarget {
  if (typeof input !== "string" || !input.trim()) throw new UserError(400, "bad_target", "Enter a web address or a GitHub repo.");
  if (input.length > 2000) throw new UserError(400, "bad_target", "That address is too long.");
  let target: Target;
  try {
    target = parseTarget(input, false, policy);
  } catch (e) {
    const why = e instanceof FetchError || e instanceof Error ? e.message : "";
    throw new UserError(400, "bad_target", `This can't be scanned: ${why}.`);
  }
  if (target.type === "local") throw new UserError(400, "bad_target", "Enter a web address or a GitHub repo.");
  const name = targetName(target);
  return { target, name, type: target.type, key: target.type === "github" ? name.toLowerCase() : name.replace(/\/$/, "") };
}

/** Names an opt-out row could use for this target: the host and its parents, or the GitHub owner and repo. */
export function optOutNames(t: Target): string[] {
  if (t.type === "github") return [`github.com/${t.owner}`.toLowerCase(), `github.com/${t.owner}/${t.name}`.toLowerCase()];
  if (t.type === "local") return [];
  const parts = new URL(t.url).hostname.toLowerCase().replace(/\.$/, "").split(".");
  return parts.map((_, i) => parts.slice(i).join(".")).filter((h) => h.includes("."));
}
export const optedOut = async (db: Db | Pool, t: Target): Promise<boolean> =>
  ((await db.query("select 1 from opt_outs where target = any($1) limit 1", [optOutNames(t)])).rowCount ?? 0) > 0;

/** What counts as one visitor: an IPv4 address, or a whole IPv6 /64, which is what one customer usually gets. */
export function visitorUnit(ip: string): string {
  if (!ip.includes(":") || /^::ffff:[\d.]+$/i.test(ip)) return ip.replace(/^::ffff:/i, "");
  const [head = "", tail] = ip.toLowerCase().split("::");
  const left = head.split(":").filter(Boolean);
  const right = (tail ?? "").split(":").filter(Boolean);
  const all = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return all
    .slice(0, 4)
    .map((x) => x.replace(/^0+(?=.)/, ""))
    .join(":");
}

export const newPublicId = (): string => randomBytes(24).toString("base64url");

/** Starts a scan, or returns the recent one of the same target. */
export async function createScan(
  pool: Pool,
  input: unknown,
  who: { ipKey: string; userId?: string | undefined },
  policy?: NetPolicy,
): Promise<{ id: string; reused: boolean }> {
  const t = cleanTarget(input, policy);
  const ok = who.userId ? await allow(pool, `scan:user:${who.userId}`, USER_PER_HOUR, 3600) : await allow(pool, `scan:ip:${who.ipKey}`, IP_PER_HOUR, 3600);
  if (!ok) throw new UserError(429, "rate_limited", "You've started a lot of scans. Please try again in an hour.");
  if (await optedOut(pool, t.target)) throw new UserError(403, "opted_out", "The owner of this site asked us not to scan it.");
  return tx(pool, async (db) => {
    // Two identical requests at the same moment wait for each other here, so only one scan is made.
    await db.query("select pg_advisory_xact_lock(hashtextextended($1, 1))", [t.key]);
    const recent = await db.query<{ public_id: string }>(
      `select public_id from scans where target_key = $1 and user_id is null and status in ('queued', 'running', 'complete', 'partial')
       and created_at > now() - make_interval(mins => $2) order by created_at desc limit 1`,
      [t.key, RECENT_MINUTES],
    );
    if (recent.rows[0]) return { id: recent.rows[0].public_id, reused: true };
    const { rows } = await db.query<{ n: number }>("select count(*)::int as n from jobs where status = 'queued'");
    if (rows[0]!.n >= MAX_QUEUED) throw new UserError(503, "busy", "Many scans are waiting right now. Please try again in a few minutes.");
    return { id: await insertScan(db, t), reused: false };
  });
}

export async function insertScan(db: Db, t: Pick<CleanTarget, "name" | "key" | "type">, monitor?: { id: string; userId: string }): Promise<string> {
  const { rows } = await db.query<{ id: string; public_id: string }>(
    "insert into scans (public_id, target, target_key, target_type, user_id, monitor_id) values ($1, $2, $3, $4, $5, $6) returning id, public_id",
    [newPublicId(), t.name, t.key, t.type, monitor?.userId ?? null, monitor?.id ?? null],
  );
  await enqueue(db, "scan", rows[0]!.id, 2);
  return rows[0]!.public_id;
}

/** Reports are unlisted: the id is the only key. Expired ones are gone unless somebody saved them. */
export async function getScan(db: Db | Pool, publicId: string): Promise<ScanView | null> {
  if (!/^[\w-]{32,64}$/.test(publicId)) return null;
  const { rows } = await db.query<{ public_id: string; status: JobStatus; target: string; created_at: Date; expires_at: Date; report: Report | null }>(
    `select public_id, status, target, created_at, expires_at, report from scans s where public_id = $1
     and (expires_at > now() or exists (select 1 from saved_reports r where r.scan_id = s.id))`,
    [publicId],
  );
  const r = rows[0];
  return r
    ? { id: r.public_id, status: r.status, target: r.target, createdAt: r.created_at.toISOString(), expiresAt: r.expires_at.toISOString(), report: r.report }
    : null;
}
