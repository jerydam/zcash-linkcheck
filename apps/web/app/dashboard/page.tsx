import { isAffected } from "@zcash-linkcheck/worker/diff";
import { getSettings, listDeliveries, listMonitors, listSaved, MAX_MONITORS, type MonitorView } from "@zcash-linkcheck/worker/monitors";
import type { Metadata } from "next";
import Link from "next/link";
import { EmailSwitch, OneField } from "../../components/forms.tsx";
import { day, Long, minute } from "../../components/ui.tsx";
import { removeAccount, saveEmail, saveWebhook, signOut, unwatch, watch } from "../../lib/actions.ts";
import { requireUser } from "../../lib/auth.ts";
import { m } from "../../lib/messages.ts";
import { pool } from "../../lib/server.ts";

const d = m.dashboard;
export const metadata: Metadata = { title: d.title, robots: { index: false } };

function State({ x }: { x: MonitorView }) {
  if (!x.last_status) return <span className="state none">{d.never}</span>;
  if (!x.baseline) return <span className="state none">{d.states.unread}</span>;
  const bad = isAffected(x.baseline);
  return (
    <>
      <span className={`state ${bad ? "bad" : "good"}`}>{bad ? d.states.bad : d.states.ok}</span>
      {x.last_status !== "complete" && <span className="state none">{d.statuses[x.last_status]}</span>}
    </>
  );
}

export default async function Dashboard() {
  const user = await requireUser();
  const p = pool();
  const [monitors, settings, log, saved] = await Promise.all([
    listMonitors(p, user.id),
    getSettings(p, user.id),
    listDeliveries(p, user.id),
    listSaved(p, user.id),
  ]);
  return (
    <div className="wrap">
      <div className="heading">
        <h1>{d.title}</h1>
        <form action={signOut}>
          <span className="hint">
            {d.signedIn} {user.email}
          </span>{" "}
          <button>{d.signOut}</button>
        </form>
      </div>
      <p className="lead">{d.lead}</p>
      <OneField
        action={watch}
        id="target"
        name="target"
        label={d.add}
        placeholder={m.home.placeholder}
        button={d.addButton}
        busy={d.busy}
        hint={d.count(monitors.length, MAX_MONITORS)}
      />
      {monitors.length === 0 ? (
        <p className="empty">{d.empty}</p>
      ) : (
        <ul className="monitors">
          {monitors.map((x) => (
            <li key={x.id}>
              <h2>
                <Long>{x.target.replace(/^https?:\/\//, "").replace(/\/$/, "")}</Long>
              </h2>
              <p>
                <State x={x} />
              </p>
              <p className="hint">
                {x.last_success_at ? `${d.lastGood} ${day(x.last_success_at)}. ` : ""}
                {d.next} {day(x.next_scan_at)}.
              </p>
              <div className="actions">
                {x.last_public_id && <Link href={`/scan/${x.last_public_id}`}>{d.report}</Link>}
                <Link href={`/dashboard/${x.id}`}>{d.history}</Link>
                <form action={unwatch}>
                  <input type="hidden" name="id" value={x.id} />
                  <button aria-label={`${d.remove} ${x.target}`}>{d.remove}</button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
      <section className="group">
        <h2>{d.alerts}</h2>
        <EmailSwitch action={saveEmail} on={settings.email_enabled} />
        <OneField
          action={saveWebhook}
          id="url"
          name="url"
          type="url"
          label={d.webhook}
          hint={d.webhookHint}
          value={settings.webhook_url ?? ""}
          required={false}
          button={d.webhookSave}
          busy={d.busy}
        />
        <h3>{d.log}</h3>
        {log.length === 0 ? (
          <p className="hint">{d.logEmpty}</p>
        ) : (
          <ul className="places">
            {log.map((x) => (
              <li key={x.id}>
                {minute(x.created_at)}: {d.channel[x.channel]}, {d.delivery[x.status]}, <Long>{x.target}</Long>
                {x.last_error ? ` (${x.last_error})` : ""}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="group">
        <h2>{d.savedReports}</h2>
        {saved.length === 0 ? (
          <p className="hint">{d.savedEmpty}</p>
        ) : (
          <ul className="places">
            {saved.map((x) => (
              <li key={x.public_id}>
                <Link href={`/scan/${x.public_id}`}>{x.target}</Link>, {day(x.created_at)}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="group">
        <h2>{d.deleteTitle}</h2>
        <p>{d.deleteBody}</p>
        <OneField danger action={removeAccount} id="confirm" name="confirm" label={d.deleteLabel} button={d.deleteButton} busy={d.busy} />
      </section>
    </div>
  );
}
