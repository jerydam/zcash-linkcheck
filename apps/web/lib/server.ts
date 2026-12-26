import "server-only";
import { createHmac } from "node:crypto";
import { type NetPolicy, PUBLIC_ONLY } from "@zcash-linkcheck/fetchers";
import { createPool, type Pool } from "@zcash-linkcheck/worker/db";
import { headers } from "next/headers";

export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. See docs/SETUP.md.`);
  return v;
}

const shared = globalThis as { zlcPool?: Pool; zlcPolicy?: NetPolicy };
export const pool = (): Pool => (shared.zlcPool ??= createPool(env("DATABASE_URL"), 5));
export const siteUrl = (): string => env("SITE_URL").replace(/\/$/, "");

/** Local development puts its own policy here, from its own process, to reach the example sites. Production never does. */
export const policy = (): NetPolicy => shared.zlcPolicy ?? PUBLIC_ONLY;

/** A keyed hash of the visitor's address. The address itself is never stored. */
export async function ipKey(): Promise<string> {
  const h = await headers();
  const name = process.env["CLIENT_IP_HEADER"] ?? "x-vercel-forwarded-for";
  const ip = (h.get(name) ?? "").split(",")[0]!.trim() || "unknown";
  // One IPv6 customer usually has a whole /64.
  const unit = ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip;
  return createHmac("sha256", env("IP_HASH_SECRET")).update(unit).digest("base64url").slice(0, 22);
}
