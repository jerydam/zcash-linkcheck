import { isSaved } from "@zcash-linkcheck/worker/monitors";
import { getScan } from "@zcash-linkcheck/worker/scans";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Progress } from "../../../components/Progress.tsx";
import { Report } from "../../../components/Report.tsx";
import { day, Long, Safety } from "../../../components/ui.tsx";
import { toggleSaved, watchFromReport } from "../../../lib/actions.ts";
import { currentUser, signInReady } from "../../../lib/auth.ts";
import { m } from "../../../lib/messages.ts";
import { pool } from "../../../lib/server.ts";

// The target is left out of the title, which browsers keep in their history.
export const metadata: Metadata = { title: "Report", robots: { index: false, follow: false } };

export default async function ScanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const scan = await getScan(pool(), id);
  if (!scan) notFound();
  const user = await currentUser();
  const saved = user ? await isSaved(pool(), user.id, id) : false;
  return (
    <div className="wrap report">
      <h1 className="target">
        <Long>{scan.target.replace(/^https?:\/\//, "").replace(/\/$/, "")}</Long>
      </h1>
      {scan.report ? (
        <>
          <Report r={scan.report} />
          <div className="actions">
            {user && (
              <form action={toggleSaved}>
                <input type="hidden" name="id" value={id} />
                <button name="save" value={saved ? "no" : "yes"}>
                  {saved ? m.scan.unsave : m.scan.save}
                </button>
              </form>
            )}
            {signInReady() && (
              <form action={watchFromReport}>
                <input type="hidden" name="target" value={scan.target} />
                <button>{m.scan.watch}</button>
              </form>
            )}
          </div>
          <p className="hint">{m.scan.unlisted(day(scan.expiresAt))}</p>
        </>
      ) : (
        <>
          <Progress id={id} initial={scan.status} />
          <noscript>
            <p>{m.scan.noScript}</p>
          </noscript>
        </>
      )}
      <Safety />
    </div>
  );
}
