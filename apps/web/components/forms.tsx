"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import type { FormState } from "../lib/actions.ts";
import { m } from "../lib/messages.ts";

type Action = (s: FormState, f: FormData) => Promise<FormState>;

/** One text box and one button, with the result announced to screen readers. */
export function OneField(p: {
  action: Action;
  id: string;
  name: string;
  label: string;
  button: string;
  busy: string;
  hint?: string;
  type?: string;
  placeholder?: string;
  value?: string;
  required?: boolean;
  big?: boolean;
  danger?: boolean;
  autoComplete?: string;
}) {
  const [state, act, busy] = useActionState(p.action, {});
  const error = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state.error) error.current?.focus();
  }, [state]);
  return (
    <form action={act} className={p.big ? "field big" : "field"} noValidate>
      <label htmlFor={p.id}>{p.label}</label>
      <div className="row">
        <input
          id={p.id}
          name={p.name}
          type={p.type ?? "text"}
          key={state.value ?? p.value ?? ""}
          defaultValue={state.value ?? p.value ?? ""}
          placeholder={p.placeholder}
          required={p.required ?? true}
          autoComplete={p.autoComplete ?? "off"}
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={state.error ? true : undefined}
          aria-describedby={[p.hint ? `${p.id}-hint` : "", state.error ? `${p.id}-error` : ""].filter(Boolean).join(" ") || undefined}
        />
        <button type="submit" className={p.danger ? "danger" : "primary"} disabled={busy}>
          {busy ? p.busy : p.button}
        </button>
      </div>
      {p.hint && (
        <p className="hint" id={`${p.id}-hint`}>
          {p.hint}
        </p>
      )}
      {state.error && (
        <p className="msg bad" id={`${p.id}-error`} role="alert" tabIndex={-1} ref={error}>
          {state.error}
        </p>
      )}
      <div role="status">{state.ok && <p className="msg good">{state.ok}</p>}</div>
      {state.secret && (
        <p className="secret">
          <code>{state.secret}</code> <Copy text={state.secret} label={m.scan.copyAddress} />
        </p>
      )}
    </form>
  );
}

/** A form with only a button, such as "Finish signing in". */
export function OneButton(p: { action: Action; name: string; value: string; label: string; busy: string }) {
  const [state, act, busy] = useActionState(p.action, {});
  return (
    <form action={act}>
      <input type="hidden" name={p.name} value={p.value} />
      {!state.ok && (
        <button className="primary" disabled={busy}>
          {busy ? p.busy : p.label}
        </button>
      )}
      {state.error && (
        <p className="msg bad" role="alert">
          {state.error}
        </p>
      )}
      <div role="status">{state.ok && <p className="msg good">{state.ok}</p>}</div>
    </form>
  );
}

export function EmailSwitch(p: { action: Action; on: boolean }) {
  const [state, act, busy] = useActionState(p.action, {});
  return (
    <form action={act} className="switch">
      <label>
        <input type="checkbox" name="email" defaultChecked={p.on} key={String(p.on)} /> {m.dashboard.emailOn}
      </label>
      <button disabled={busy}>{m.dashboard.emailSave}</button>
      <span role="status">{state.ok}</span>
    </form>
  );
}

export function Copy({ text, label }: { text: string; label: string }) {
  const [said, setSaid] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid(m.scan.copied);
    } catch {
      setSaid(m.scan.copyFailed);
    }
    setTimeout(() => setSaid(""), 2500);
  };
  return (
    <span className="copy">
      <button type="button" onClick={() => void copy()}>
        {label}
      </button>
      <span role="status">{said}</span>
    </span>
  );
}
