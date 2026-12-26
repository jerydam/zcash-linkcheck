import { getScan } from "@zcash-linkcheck/worker/scans";
import { pool } from "../../../../../lib/server.ts";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const scan = await getScan(pool(), (await params).id);
  return Response.json(scan ?? { error: { code: "not_found", message: "This report doesn't exist or has expired." } }, {
    status: scan ? 200 : 404,
    headers: { "cache-control": "no-store" },
  });
}
