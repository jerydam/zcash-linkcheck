import type { Metadata } from "next";
import { OneButton } from "../../../components/forms.tsx";
import { confirmLink } from "../../../lib/actions.ts";
import { m } from "../../../lib/messages.ts";

export const metadata: Metadata = { title: m.login.confirmTitle, robots: { index: false }, referrer: "no-referrer" };

/** Signing in takes a button press, because mail scanners open links and would use up the token. */
export default async function Confirm({ searchParams }: { searchParams: Promise<{ token_hash?: string }> }) {
  const { token_hash } = await searchParams;
  return (
    <div className="wrap narrow">
      <h1>{m.login.confirmTitle}</h1>
      <p>{m.login.confirmBody}</p>
      <OneButton
        action={confirmLink}
        name="token_hash"
        value={typeof token_hash === "string" ? token_hash : ""}
        label={m.login.confirmButton}
        busy={m.dashboard.busy}
      />
    </div>
  );
}
