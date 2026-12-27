import { createScan, UserError } from "@zcash-linkcheck/worker/scans";
import { currentUser } from "../../../../lib/auth.ts";
import { ipKey, policy, pool, siteUrl } from "../../../../lib/server.ts";
import { wakeWorker } from "../../../../lib/wake.ts";

const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });

export async function POST(request: Request): Promise<Response> {
  const text = await request.text();
  if (text.length > 10_000) return fail(413, "too_large", "The request is too large.");
  let target: unknown;
  try {
    target = (JSON.parse(text) as { target?: unknown } | null)?.target;
  } catch {
    return fail(400, "bad_json", 'Send JSON such as {"target": "https://example.com"}.');
  }
  try {
    const user = await currentUser();
    const { id, reused } = await createScan(pool(), target, { ipKey: await ipKey(), userId: user?.id }, policy());
    if (!reused) wakeWorker();
    return Response.json({ id, url: `${siteUrl()}/scan/${id}`, apiUrl: `${siteUrl()}/api/v1/scans/${id}` }, { status: reused ? 200 : 202 });
  } catch (e) {
    if (e instanceof UserError) return fail(e.status, e.code, e.message);
    console.error("create scan:", (e as Error).message);
    return fail(500, "internal", "Something went wrong on our side. Please try again.");
  }
}
