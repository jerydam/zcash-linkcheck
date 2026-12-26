import { RULES } from "@zcash-linkcheck/core";
import type { Metadata } from "next";
import Link from "next/link";
import { m } from "../../lib/messages.ts";

export const metadata: Metadata = { title: m.rules.title, description: m.rules.lead };

export default function Rules() {
  return (
    <div className="wrap">
      <h1>{m.rules.title}</h1>
      <p className="lead">{m.rules.lead}</p>
      <ul className="rules">
        {Object.values(RULES).map((r) => (
          <li key={r.id}>
            <span className={`sev ${r.severity}`}>{m.rules.severities[r.severity]}</span>
            <div>
              <h2>
                <Link href={`/rules/${r.id}`}>
                  {r.id}: {r.title}
                </Link>
              </h2>
              <p>{r.what}</p>
            </div>
          </li>
        ))}
      </ul>
      <p className="hint">{m.rules.docs}</p>
    </div>
  );
}
