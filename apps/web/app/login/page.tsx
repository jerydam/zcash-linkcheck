import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OneField } from "../../components/forms.tsx";
import { Safety } from "../../components/ui.tsx";
import { sendLink } from "../../lib/actions.ts";
import { currentUser, signInReady } from "../../lib/auth.ts";
import { m } from "../../lib/messages.ts";

export const metadata: Metadata = { title: m.login.title };

export default async function Login() {
  if (await currentUser()) redirect("/dashboard");
  return (
    <div className="wrap narrow">
      <h1>{m.login.title}</h1>
      <p className="lead">{signInReady() ? m.login.lead : m.login.off}</p>
      {signInReady() && (
        <OneField
          action={sendLink}
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          label={m.login.email}
          button={m.login.button}
          busy={m.login.busy}
        />
      )}
      <Safety />
    </div>
  );
}
