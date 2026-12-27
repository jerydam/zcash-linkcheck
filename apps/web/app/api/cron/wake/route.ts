import { createHash, timingSafeEqual } from "node:crypto";
import { pingWorker } from "../../../../lib/wake.ts";

const hash = (s: string) => createHash("sha256").update(s).digest();

/** Vercel calls this once a day (vercel.json), so that a sleeping worker still does its weekly checks. */
export async function GET(request: Request): Promise<Response> {
  const secret = process.env["CRON_SECRET"];
  if (!secret || !timingSafeEqual(hash(request.headers.get("authorization") ?? ""), hash(`Bearer ${secret}`)))
    return new Response("not allowed", { status: 401 });
  await pingWorker();
  return new Response("ok");
}
