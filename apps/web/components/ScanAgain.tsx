"use client";
import { useActionState } from "react";
import type { FormState } from "../lib/actions.ts";
import { m } from "../lib/messages.ts";

export function ScanAgain({ action, target }: { action: (s: FormState, f: FormData) => Promise<FormState>; target: string }) {
  const [state, act, busy] = useActionState(action, {});
  return (
    <form action={act}>
      <input type="hidden" name="target" value={target} />
      <button disabled={busy}>{busy ? m.home.busy : m.scan.again}</button>
      {state.error && <p role="alert">{state.error}</p>}
    </form>
  );
}
