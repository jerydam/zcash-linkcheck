import type { Metadata } from "next";
import { OneButton } from "../../components/forms.tsx";
import { stopEmails } from "../../lib/actions.ts";
import { m } from "../../lib/messages.ts";

export const metadata: Metadata = { title: m.unsubscribe.title, robots: { index: false }, referrer: "no-referrer" };

export default async function Unsubscribe({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return (
    <div className="wrap narrow">
      <h1>{m.unsubscribe.title}</h1>
      <p>{m.unsubscribe.body}</p>
      <OneButton action={stopEmails} name="token" value={typeof token === "string" ? token : ""} label={m.unsubscribe.button} busy={m.dashboard.busy} />
    </div>
  );
}
