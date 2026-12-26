import { unsubscribe } from "@zcash-linkcheck/worker/monitors";
import { pool } from "../../../../lib/server.ts";

/** One-click unsubscribe for mail apps (RFC 8058). Only POST changes anything, because link scanners follow GET links. */
export async function POST(request: Request): Promise<Response> {
  await unsubscribe(pool(), new URL(request.url).searchParams.get("token") ?? "");
  return new Response("ok");
}
export function GET(request: Request): Response {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  return new Response(null, { status: 302, headers: { location: `/unsubscribe?token=${encodeURIComponent(token)}` } });
}
