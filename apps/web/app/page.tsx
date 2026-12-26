import { HEIGHT_CONFIG, RULES } from "@zcash-linkcheck/core";
import { AddressCheck } from "../components/AddressCheck.tsx";
import { OneField } from "../components/forms.tsx";
import { day, Long, Safety } from "../components/ui.tsx";
import { startScan } from "../lib/actions.ts";
import { m } from "../lib/messages.ts";

const h = m.home;

export default async function Home({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const { deleted } = await searchParams;
  const { height, date } = HEIGHT_CONFIG.lastKnown;
  const rule = RULES.ZLC001;
  return (
    <>
      {deleted && (
        <div className="wrap">
          <p className="msg good" role="status">
            <strong>{m.deleted.title}.</strong> {m.deleted.body}
          </p>
        </div>
      )}
      <section className="hero">
        <div className="wrap split">
          <div>
            <h1>{h.title}</h1>
            <p className="lead">{h.lead}</p>
            <OneField
              big
              action={startScan}
              id="target"
              name="target"
              label={h.label}
              placeholder={h.placeholder}
              button={h.button}
              busy={h.busy}
              hint={h.hint}
            />
          </div>
          <figure className="sample" aria-labelledby="sample-title">
            <figcaption id="sample-title">
              {h.exampleTitle} <small>{h.exampleNote}</small>
            </figcaption>
            <p className="sample-title">{rule.title}</p>
            <p>
              <Long>zs1z7rejlpsa98s2rrrfkwmaxu53e4ue0ulcrw0h4x5g8jl04tak0d3mm47vdtahatqrlkngh9sly</Long>
            </p>
            <p className="hint">{h.exampleWhere}</p>
            <p>{rule.why}</p>
          </figure>
        </div>
      </section>
      <section className="wrap split block">
        <div>
          <h2>{h.addressTitle}</h2>
          <AddressCheck heightNote={h.heightNote(height.toLocaleString("en-US"), day(date))} />
        </div>
        <Safety />
      </section>
      <section className="wrap block">
        <h2>{h.forTitle}</h2>
        <ul className="looks">
          {h.forItems.map((i) => (
            <li key={i.title}>
              <h3>{i.title}</h3>
              <p>{i.body}</p>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
