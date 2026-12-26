import { m } from "../lib/messages.ts";

export function Safety() {
  return (
    <aside className="safety" aria-labelledby="safety-title">
      <h2 id="safety-title">{m.safety.title}</h2>
      <p>{m.safety.body}</p>
    </aside>
  );
}

/** Long addresses may break anywhere, but nowhere else. */
export const Long = ({ children }: { children: string }) => <code className="long">{children}</code>;

export const Out = ({ href, children }: { href: string; children: React.ReactNode }) =>
  /^https?:\/\//.test(href) ? (
    <a href={href} rel="noopener noreferrer nofollow">
      {children}
    </a>
  ) : (
    <>{children}</>
  );

export const day = (d: Date | string): string => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const minute = (d: Date | string): string =>
  `${new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`;

type Blocks = { title: string; lead: string; sections: { h?: string; p?: readonly string[]; list?: readonly string[]; code?: string }[] };
export function Article({ doc }: { doc: Blocks }) {
  return (
    <article className="prose wrap">
      <h1>{doc.title}</h1>
      <p className="lead">{doc.lead}</p>
      {doc.sections.map((s, i) => (
        <div key={i}>
          {s.h && <h2>{s.h}</h2>}
          {s.p?.map((p) => (
            <p key={p}>{p}</p>
          ))}
          {s.list && (
            <ul>
              {s.list.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          )}
          {s.code && (
            <pre tabIndex={0}>
              <code>{s.code}</code>
            </pre>
          )}
        </div>
      ))}
    </article>
  );
}
