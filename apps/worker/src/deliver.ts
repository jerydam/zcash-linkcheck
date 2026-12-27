import { createHmac, timingSafeEqual } from "node:crypto";
import { type NetPolicy, PUBLIC_ONLY, safeFetch } from "@zcash-linkcheck/fetchers";
import type { Pool } from "./db.ts";
import type { Changes, Known } from "./diff.ts";
import type { Job } from "./queue.ts";

export interface DeliveryConfig {
  siteUrl: string;
  resendKey: string;
  /** Resend's API, or the local stand-in. */
  resendUrl: string;
  from: string;
  policy?: NetPolicy;
}
export interface AlertPayload {
  target: string;
  reportId: string;
  changes: Changes;
}
export const DELIVERY_ATTEMPTS = 6;
/** 1 minute, 5 minutes, 30 minutes, 2 hours, 12 hours. */
export const backoff = (attempt: number): number => [60, 300, 1800, 7200, 43_200][attempt - 1] ?? 43_200;

/** `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">` */
export function sign(secret: string, body: string, time = Math.floor(Date.now() / 1000)): string {
  return `t=${time},v1=${createHmac("sha256", secret).update(`${time}.${body}`).digest("hex")}`;
}
/** For receivers, and our own tests. Refuses signatures older than five minutes. */
export function verify(secret: string, body: string, header: string, now = Math.floor(Date.now() / 1000)): boolean {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header);
  if (!m || Math.abs(now - Number(m[1])) > 300) return false;
  return timingSafeEqual(Buffer.from(sign(secret, body, Number(m[1]))), Buffer.from(header));
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const oneLine = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").trim();
const short = (s: string): string => (s.length > 60 ? `${s.slice(0, 40)}…${s.slice(-12)}` : s);
const host = (target: string): string => target.replace(/^https?:\/\/(?:www\.)?/, "").replace(/\/$/, "");

export function emailContent(p: AlertPayload, siteUrl: string, unsubscribeUrl: string): { subject: string; text: string; html: string } {
  const c = p.changes;
  const name = oneLine(host(p.target)).slice(0, 80);
  const subject = c.new.length
    ? `New Zcash problem on ${name}`
    : c.worse.length
      ? `A Zcash problem got worse on ${name}`
      : c.upgrades.length
        ? `An upcoming Zcash upgrade affects ${name}`
        : `Zcash problem fixed on ${name}`;
  const all: [string, string[]][] = [
    ["New", c.new.map(line)],
    ["Worse than before", c.worse.map(line)],
    ["Fixed", c.fixed.map(line)],
    ["Coming up", c.upgrades.map((u) => `${u.name}, at block ${u.height.toLocaleString("en-US")}${u.date ? `, expected ${u.date}` : ""}`)],
  ];
  const groups = all.filter(([, l]) => l.length > 0);
  const link = `${siteUrl}/scan/${p.reportId}`;
  const safety = "We never ask for a seed phrase, private key or viewing key. Anyone who offers to move your funds for you is a scammer.";
  return {
    subject,
    text: [
      `Changes on ${oneLine(p.target)}`,
      "",
      ...groups.flatMap(([t, l]) => [`${t}:`, ...l.map((x) => `- ${x}`), ""]),
      `See the report and how to fix it: ${link}`,
      "",
      safety,
      "",
      `Stop these emails: ${unsubscribeUrl}`,
    ].join("\n"),
    html: `<!doctype html><html lang="en"><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#1b2330;max-width:36rem">
<p>Changes on <strong>${esc(oneLine(p.target))}</strong></p>
${groups.map(([t, l]) => `<h2 style="font-size:1rem">${t}</h2><ul>${l.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`).join("\n")}
<p><a href="${esc(link)}">See the report and how to fix it</a></p>
<p>${safety}</p>
<p style="font-size:.85rem"><a href="${esc(unsubscribeUrl)}">Stop these emails</a></p></body></html>`,
  };
}
const line = (k: Known): string => `${k.title}: ${oneLine(short(k.subject))}`;

class PermanentError extends Error {}

/** Sends one alert over one channel. Throws when it should be tried again. */
export async function deliver(pool: Pool, job: Job, cfg: DeliveryConfig): Promise<void> {
  const { rows } = await pool.query<{
    id: string;
    alert_id: string;
    channel: "email" | "webhook";
    status: string;
    payload: AlertPayload;
    created_at: Date;
    email: string | null;
    email_enabled: boolean;
    webhook_url: string | null;
    webhook_secret: string | null;
    unsubscribe_token: string;
  }>(
    `select d.id, d.alert_id, d.channel, d.status, a.payload, a.created_at, u.email, s.email_enabled, s.webhook_url, s.webhook_secret, s.unsubscribe_token
     from deliveries d join alerts a on a.id = d.alert_id join auth.users u on u.id = d.user_id join alert_settings s on s.user_id = d.user_id where d.id = $1`,
    [job.ref],
  );
  const d = rows[0];
  if (!d || d.status === "sent") return;
  const record = (status: string, error: string | null) =>
    pool.query("update deliveries set status = $2, last_error = $3, attempts = $4, sent_at = case when $2 = 'sent' then now() end where id = $1", [
      d.id,
      status,
      error?.slice(0, 300) ?? null,
      job.attempts,
    ]);
  // Settings may have changed while this was waiting.
  const wanted = d.channel === "email" ? d.email_enabled && d.email : d.webhook_url && d.webhook_secret;
  if (!wanted) return void (await record("cancelled", "turned off before it was sent"));
  try {
    if (d.channel === "email") {
      if (!cfg.resendKey || !cfg.from) throw new PermanentError("email is not set up on this server");
      const page = `${cfg.siteUrl}/unsubscribe?token=${d.unsubscribe_token}`;
      const oneClick = `${cfg.siteUrl}/api/v1/unsubscribe?token=${d.unsubscribe_token}`;
      const res = await fetch(`${cfg.resendUrl}/emails`, {
        method: "POST",
        headers: { authorization: `Bearer ${cfg.resendKey}`, "content-type": "application/json", "idempotency-key": d.id },
        body: JSON.stringify({
          from: cfg.from,
          to: [d.email],
          ...emailContent(d.payload, cfg.siteUrl, page),
          headers: { "List-Unsubscribe": `<${oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok)
        throw new (res.status >= 400 && res.status < 500 && res.status !== 429 ? PermanentError : Error)(
          `the email service answered with status ${res.status}`,
        );
    } else {
      const body = JSON.stringify({
        id: d.alert_id,
        type: "monitor.changed",
        createdAt: d.created_at.toISOString(),
        target: d.payload.target,
        reportUrl: `${cfg.siteUrl}/scan/${d.payload.reportId}`,
        changes: d.payload.changes,
      });
      const res = await safeFetch(d.webhook_url!, {
        policy: cfg.policy ?? PUBLIC_ONLY,
        method: "POST",
        body,
        headers: { "content-type": "application/json", "x-linkcheck-id": d.alert_id, "x-linkcheck-signature": sign(d.webhook_secret!, body) },
        timeoutMs: 10_000,
        maxBytes: 100_000,
        maxRedirects: 0,
      });
      if (res.status >= 300) throw new Error(`the webhook answered with status ${res.status}`);
    }
  } catch (e) {
    const last = e instanceof PermanentError || job.attempts >= job.max_attempts;
    await record(last ? "failed" : "pending", (e as Error).message);
    if (e instanceof PermanentError) return;
    throw e;
  }
  await record("sent", null);
}
