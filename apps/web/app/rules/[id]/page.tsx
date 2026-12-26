import { type RuleId, RULES } from "@zcash-linkcheck/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Out } from "../../../components/ui.tsx";
import { m } from "../../../lib/messages.ts";

type Props = { params: Promise<{ id: string }> };
const find = async (p: Props["params"]) => {
  const id = (await p).id.toUpperCase();
  return Object.hasOwn(RULES, id) ? RULES[id as RuleId] : null;
};
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const r = await find(params);
  return r ? { title: `${r.id}: ${r.title}`, description: r.what } : {};
}

export default async function RulePage({ params }: Props) {
  const r = await find(params);
  if (!r) notFound();
  return (
    <article className="wrap prose">
      <p>
        <Link href="/rules">{m.rules.back}</Link>
      </p>
      <h1>{r.title}</h1>
      <p className="tags">
        <span>{r.id}</span>
        <span className={`sev ${r.severity}`}>{m.rules.severities[r.severity]}</span>
      </p>
      <h2>{m.rules.what}</h2>
      <p>{r.what}</p>
      <h2>{m.rules.why}</h2>
      <p>{r.why}</p>
      <h2>{m.rules.fix}</h2>
      <p>{r.fix}</p>
      <h2>{m.rules.sources}</h2>
      <ul>
        {r.sources.map((s) => (
          <li key={s}>
            <Out href={s}>{s}</Out>
          </li>
        ))}
      </ul>
    </article>
  );
}
