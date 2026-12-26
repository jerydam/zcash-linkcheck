import { monitorHistory } from "@zcash-linkcheck/worker/monitors";
import { UserError } from "@zcash-linkcheck/worker/scans";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Copy } from "../../../components/forms.tsx";
import { Long, minute } from "../../../components/ui.tsx";
import { toggleBadge } from "../../../lib/actions.ts";
import { requireUser } from "../../../lib/auth.ts";
import { m } from "../../../lib/messages.ts";
import { pool, siteUrl } from "../../../lib/server.ts";

const d = m.dashboard;
export const metadata: Metadata = { title: d.history, robots: { index: false } };

export default async function History({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const found = await monitorHistory(pool(), user.id, (await params).id).catch((e: unknown) => {
    if (e instanceof UserError) return null;
    throw e;
  });
  if (!found) notFound();
  const { monitor, history } = found;
  const badge = `${siteUrl()}/badge/${monitor.badge_id}`;
  return (
    <div className="wrap">
      <p>
        <Link href="/dashboard">{d.back}</Link>
      </p>
      <h1 className="target">
        <Long>{monitor.target.replace(/^https?:\/\//, "").replace(/\/$/, "")}</Long>
      </h1>
      <h2>{d.history}</h2>
      <div className="scroll" tabIndex={0} role="region" aria-label={d.history}>
        <table>
          <thead>
            <tr>
              <th scope="col">{d.when}</th>
              <th scope="col">{d.result}</th>
              <th scope="col">{d.problems}</th>
            </tr>
          </thead>
          <tbody>
            {history.map((h) => {
              const read = h.status === "complete" || h.status === "partial";
              return (
                <tr key={h.public_id}>
                  <td>
                    <Link href={`/scan/${h.public_id}`}>{minute(h.created_at)}</Link>
                  </td>
                  <td>{d.statuses[h.status]}</td>
                  <td>{read ? h.problems : "–"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <section className="group">
        <h2>{d.badge}</h2>
        <p>{d.badgeBody}</p>
        <form action={toggleBadge} className="switch">
          <input type="hidden" name="id" value={monitor.id} />
          <label>
            <input type="checkbox" name="on" defaultChecked={monitor.badge_enabled} /> {d.badgeOn}
          </label>
          <button>{d.emailSave}</button>
        </form>
        {monitor.badge_enabled && (
          <p>
            <img src={`/badge/${monitor.badge_id}`} alt={d.badge} height={20} /> <Copy text={`![Zcash links](${badge})`} label={d.badgeCopy} />
          </p>
        )}
      </section>
    </div>
  );
}
