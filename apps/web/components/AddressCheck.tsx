"use client";
import Link from "next/link";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { m } from "../lib/messages.ts";
import type { AddressAnswer } from "./address.worker.ts";

const h = m.home;

export function AddressCheck({ heightNote }: { heightNote: string }) {
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<AddressAnswer | "error" | null>(null);
  const worker = useRef<Worker | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); // nothing is ever sent
    const input = e.currentTarget.elements.namedItem("address") as HTMLInputElement;
    if (!input.value.trim()) return;
    worker.current ??= new Worker(new URL("./address.worker.ts", import.meta.url), { type: "module" });
    setBusy(true);
    setAnswer(null);
    worker.current.onmessage = (r: MessageEvent<AddressAnswer>) => {
      setBusy(false);
      setAnswer(r.data);
      if (r.data.kind === "secret") input.value = "";
    };
    worker.current.onerror = () => {
      setBusy(false);
      setAnswer("error");
    };
    worker.current.postMessage(input.value);
  };

  return (
    <div>
      {/* No name on the box and no action: without JavaScript the address would otherwise end up in our logs. */}
      <form onSubmit={submit} className="field">
        <label htmlFor="address">{h.addressLabel}</label>
        <div className="row">
          <input id="address" autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby="address-hint" />
          <button type="submit" disabled={busy}>
            {busy ? h.addressBusy : h.addressButton}
          </button>
        </div>
        <p className="hint" id="address-hint">
          {h.addressBody}
        </p>
      </form>
      <div role="status" className="answer">
        {answer === "error" && <p className="msg bad">{h.addressError}</p>}
        {answer && answer !== "error" && <Answer a={answer} />}
        {answer && answer !== "error" && answer.kind !== "secret" && answer.kind !== "bad" && <p className="hint">{heightNote}</p>}
      </div>
    </div>
  );
}

function Answer({ a }: { a: AddressAnswer }) {
  if (a.kind === "secret") return <p className="msg bad">{h.addressSecret}</p>;
  if (a.kind === "bad") return <p className="msg bad">{h.addressBad}</p>;
  if (a.kind === "testnet") return <p className="msg bad">{h.addressTestnet}</p>;
  return (
    <>
      {a.kind === "good" && <p className="msg good">{h.addressGood}</p>}
      {a.issues.map((i) => (
        <div key={i.id} className={`msg ${i.severity === "error" ? "bad" : i.severity === "warning" ? "warn" : "note"}`}>
          <strong>{i.title}</strong>
          <p>{i.why}</p>
          <p>{i.fix}</p>
          <Link href={`/rules/${i.id}`}>{i.id}</Link>
        </div>
      ))}
      <p>
        {h.receivers}: {a.receivers.join(", ")}.
      </p>
    </>
  );
}
