import { countBySeverity, type Finding, GUIDANCE_URL, heightLine, politeNote, type Report as R, type Severity } from "@zcash-linkcheck/core";
import Link from "next/link";
import { startScan } from "../lib/actions.ts";
import { m } from "../lib/messages.ts";
import { Copy } from "./forms.tsx";
import { ScanAgain } from "./ScanAgain.tsx";
import { Long, Out } from "./ui.tsx";

const t = m.scan;
const OLD_ADDRESS = new Set(["ZLC001", "ZLC002", "ZLC003", "ZLC013"]);

export function Summary({ r }: { r: R }) {
  const c = countBySeverity(r.findings);
  const problems = c.critical + c.error;
  const found = [problems && t.problems(problems), c.warning && t.warnings(c.warning), c.notice + c.info && t.notes(c.notice + c.info)]
    .filter(Boolean)
    .join(", ");
  const [title, body, tone] =
    r.status === "complete"
      ? problems || c.warning
        ? [found, "", problems ? "bad" : "warn"]
        : [t.clean, t.cleanBody, "good"]
      : r.status === "partial"
        ? [problems || c.warning ? found : t.partial, t.partialBody, problems ? "bad" : "warn"]
        : r.status === "blocked"
          ? [t.blocked, t.blockedBody, "none"]
          : r.status === "timed_out"
            ? [t.timed_out, t.timedOutBody, "none"]
            : [t.failed, t.failedBody, "none"];
  return (
    <section className={`summary ${tone}`} data-status={r.status}>
      <h2>{title}</h2>
      {r.status === "partial" && (problems > 0 || c.warning > 0) && (
        <p>
          <strong>{t.partial}.</strong>
        </p>
      )}
      {body && <p>{body}</p>}
      {r.statusReason && (
        <p>
          {t.reason}: {r.statusReason}.
        </p>
      )}
      <p className="hint">{heightLine(r)}</p>
      {r.status !== "complete" && r.status !== "partial" && <ScanAgain action={startScan} target={r.target} />}
    </section>
  );
}

function One({ f }: { f: Finding }) {
  const secret = f.ruleId === "ZLC012";
  return (
    <article className={`finding ${f.severity}`}>
      <header>
        <h3>{f.title}</h3>
        <p className="tags">
          <Link href={`/rules/${f.ruleId}`}>{f.ruleId}</Link>
          <span>{t.surface[f.locations[0]?.surface ?? "documentation"]}</span>
          {f.confidence !== "high" && <span>{t.confidence[f.confidence]}</span>}
        </p>
      </header>
      <dl>
        <dt>{t.found}</dt>
        <dd>
          <Long>{f.subject}</Long> {!secret && <Copy text={f.subject} label={t.copyAddress} />}
        </dd>
        <dt>{t.where}</dt>
        <dd>
          <ul className="places">
            {f.locations.slice(0, 5).map((l, i) => (
              <li key={i}>
                <Out href={l.path}>{l.path}</Out>
                {l.line ? `, ${t.line(l.line)}` : ""}
                {t.via[l.via] ? `, ${t.via[l.via]}` : ""}
              </li>
            ))}
            {f.locations.length > 5 && <li>{t.more(f.locations.length - 5)}</li>}
          </ul>
        </dd>
        <dt>{t.why}</dt>
        <dd>{f.explanation}</dd>
        <dt>{t.fix}</dt>
        <dd>
          <p>{f.fix}</p>
          <Copy text={f.fix} label={t.copyFix} />
        </dd>
        <dt>{t.source}</dt>
        <dd>
          <Out href={f.sources[0]!}>{f.sources[0]}</Out>
        </dd>
      </dl>
    </article>
  );
}

const GROUPS: { title: string; of: Severity[] }[] = [
  { title: t.groups.critical, of: ["critical"] },
  { title: t.groups.error, of: ["error"] },
  { title: t.groups.warning, of: ["warning"] },
  { title: t.groups.notice, of: ["notice", "info"] },
];

export function Report({ r }: { r: R }) {
  const real = r.findings.some((f) => f.severity === "critical" || f.severity === "error");
  return (
    <>
      <Summary r={r} />
      {r.findings.some((f) => OLD_ADDRESS.has(f.ruleId)) && (
        <section className="box">
          <h2>{t.lost}</h2>
          <p>
            {t.lostBody} <Out href={GUIDANCE_URL}>{t.lostLink}</Out>.
          </p>
        </section>
      )}
      {GROUPS.map(({ title, of }) => {
        const list = r.findings.filter((f) => of.includes(f.severity));
        return (
          list.length > 0 && (
            <section key={title} className="group">
              <h2>
                {title} <span className="count">{list.length}</span>
              </h2>
              {list.map((f) => (
                <One key={f.fingerprint} f={f} />
              ))}
            </section>
          )
        );
      })}
      {r.coverage.missed.length > 0 && (
        <section className="group">
          <h2>{t.missedTitle}</h2>
          <ul className="places">
            {r.coverage.missed.slice(0, 25).map((x, i) => (
              <li key={i}>
                <Long>{x.path}</Long>: {x.reason}
              </li>
            ))}
            {r.coverage.missed.length > 25 && <li>{t.missedMore(r.coverage.missed.length - 25)}</li>}
          </ul>
        </section>
      )}
      <section className="group coverage">
        {r.targetType === "url" && r.coverage.pages?.length ? (
          <details>
            <summary>{t.pagesTitle(r.coverage.pages.length)}</summary>
            <ul className="places">
              {r.coverage.pages.map((p) => (
                <li key={p}>
                  <Out href={p}>{p}</Out>
                </li>
              ))}
            </ul>
          </details>
        ) : (
          r.coverage.scanned > 0 && <p>{t.filesRead(r.coverage.scanned)}.</p>
        )}
        {r.coverage.note && <p className="hint">{r.coverage.note}</p>}
        {r.hidden > 0 && <p className="hint">{t.hidden(r.hidden)}</p>}
      </section>
      {real && (
        <section className="box">
          <p>{t.noteBody}</p>
          <Copy text={politeNote(r)} label={t.note} />
        </section>
      )}
    </>
  );
}
