import { HEIGHT_CONFIG, REGISTRY } from "@zcash-linkcheck/core";
import type { Metadata } from "next";
import Link from "next/link";
import { day, Out } from "../../components/ui.tsx";
import { m } from "../../lib/messages.ts";

const u = m.upgrades;
export const metadata: Metadata = { title: u.title, description: u.lead };
const ORDER = { proposed: 0, scheduled: 1, active: 2, withdrawn: 3 };

export default function Upgrades() {
  const { height, date } = HEIGHT_CONFIG.lastKnown;
  const list = [...REGISTRY.upgrades].sort((a, b) => ORDER[a.status] - ORDER[b.status] || (b.height ?? 0) - (a.height ?? 0));
  return (
    <div className="wrap">
      <h1>{u.title}</h1>
      <p className="lead">{u.lead}</p>
      <p className="hint">{u.current(height.toLocaleString("en-US"), day(date))}</p>
      <ol className="timeline">
        {list.map((x) => (
          <li key={x.id} id={x.id} className={x.status}>
            <p className="status">{u.status[x.status]}</p>
            <div>
              <h2>{x.name}</h2>
              <p>{x.summary}</p>
              <p className="hint">
                {x.height ? `${u.height} ${x.height.toLocaleString("en-US")}` : u.noHeight}
                {x.date && x.status !== "proposed" ? `, ${day(x.date)}` : ""}. {u.checked} {day(x.lastChecked)}.
              </p>
              <p className="tags">
                {x.affects.map((r) => (
                  <Link key={r} href={`/rules/${r}`}>
                    {r}
                  </Link>
                ))}
                {x.sources.map((s) => (
                  <Out key={s} href={s}>
                    {s.replace("https://", "")}
                  </Out>
                ))}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
