"use server";
import { allow } from "@zcash-linkcheck/worker/db";
import { addMonitor, deleteAccount, removeMonitor, saveReport, setBadge, setEmail, setWebhook, unsubscribe } from "@zcash-linkcheck/worker/monitors";
import { createScan, UserError } from "@zcash-linkcheck/worker/scans";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { authClient, currentUser, requireUser, signInReady } from "./auth.ts";
import { m } from "./messages.ts";
import { ipKey, policy, pool, siteUrl } from "./server.ts";
import { wakeWorker } from "./wake.ts";

export interface FormState {
  ok?: string;
  error?: string;
  secret?: string;
  /** What was typed, so an error doesn't empty the box. */
  value?: string;
}
const text = (f: FormData, name: string): string => {
  const v = f.get(name);
  return typeof v === "string" ? v : "";
};
const explain = (e: unknown, value?: string): FormState => {
  if (e instanceof UserError) return { error: e.message, ...(value ? { value } : {}) };
  console.error("action:", (e as Error).message);
  return { error: m.dashboard.error, ...(value ? { value } : {}) };
};

export async function startScan(_: FormState, form: FormData): Promise<FormState> {
  const target = text(form, "target");
  let id: string;
  try {
    const user = await currentUser();
    id = (await createScan(pool(), target, { ipKey: await ipKey(), userId: user?.id }, policy())).id;
    wakeWorker();
  } catch (e) {
    return explain(e, target);
  }
  redirect(`/scan/${id}`);
}

export async function sendLink(_: FormState, form: FormData): Promise<FormState> {
  if (!signInReady()) return { error: m.login.off };
  const email = text(form, "email").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: m.login.bad, value: email };
  const key = await ipKey();
  if (!(await allow(pool(), `login:ip:${key}`, 10, 3600)) || !(await allow(pool(), `login:mail:${await mailKey(email)}`, 5, 3600)))
    return { error: m.login.limited, value: email };
  const { error } = await (await authClient()).auth.signInWithOtp({ email, options: { emailRedirectTo: `${siteUrl()}/auth/confirm` } });
  if (error) {
    console.error("sign-in link:", error.code ?? error.message);
    return { error: m.login.failed, value: email };
  }
  // The same answer for every address, so nobody can find out who has an account.
  return { ok: m.login.sent };
}
async function mailKey(email: string): Promise<string> {
  const { createHmac } = await import("node:crypto");
  return createHmac("sha256", process.env["IP_HASH_SECRET"]!).update(email).digest("base64url").slice(0, 22);
}

export async function confirmLink(_: FormState, form: FormData): Promise<FormState> {
  if (!signInReady()) return { error: m.login.off };
  const token = text(form, "token_hash");
  if (!/^[\w-]{20,200}$/.test(token)) return { error: m.login.expired };
  const { error } = await (await authClient()).auth.verifyOtp({ type: "email", token_hash: token });
  if (error) return { error: m.login.expired };
  redirect("/dashboard");
}

export async function signOut(): Promise<void> {
  await (await authClient()).auth.signOut({ scope: "local" });
  redirect("/");
}

export async function watch(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const target = text(form, "target");
  try {
    await addMonitor(pool(), user.id, target, policy());
    wakeWorker();
  } catch (e) {
    return explain(e, target);
  }
  revalidatePath("/dashboard");
  return { ok: m.dashboard.added };
}
export async function watchFromReport(form: FormData): Promise<void> {
  const user = await requireUser();
  try {
    await addMonitor(pool(), user.id, text(form, "target"), policy());
    wakeWorker();
  } catch (e) {
    if (!(e instanceof UserError)) throw e; // already watched, or the list is full: the list shows both
  }
  redirect("/dashboard");
}
export async function unwatch(form: FormData): Promise<void> {
  const user = await requireUser();
  await removeMonitor(pool(), user.id, text(form, "id"));
  revalidatePath("/dashboard");
  redirect("/dashboard");
}
export async function toggleBadge(form: FormData): Promise<void> {
  const user = await requireUser();
  const id = text(form, "id");
  await setBadge(pool(), user.id, id, text(form, "on") === "on");
  revalidatePath(`/dashboard/${id}`);
}
export async function saveEmail(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  await setEmail(pool(), user.id, text(form, "email") === "on");
  revalidatePath("/dashboard");
  return { ok: m.dashboard.saved };
}
export async function saveWebhook(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const url = text(form, "url");
  try {
    const secret = await setWebhook(pool(), user.id, url, policy());
    revalidatePath("/dashboard");
    return secret ? { ok: m.dashboard.secret, secret, value: url } : { ok: m.dashboard.webhookOff };
  } catch (e) {
    return explain(e, url);
  }
}
export async function toggleSaved(form: FormData): Promise<void> {
  const user = await requireUser();
  const id = text(form, "id");
  await saveReport(pool(), user.id, id, text(form, "save") === "yes");
  revalidatePath(`/scan/${id}`);
}
export async function removeAccount(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (text(form, "confirm").trim().toLowerCase() !== "delete") return { error: m.dashboard.deleteWrong };
  await (await authClient()).auth.signOut({ scope: "global" });
  await deleteAccount(pool(), user.id);
  redirect("/?deleted=1");
}
export async function stopEmails(_: FormState, form: FormData): Promise<FormState> {
  return (await unsubscribe(pool(), text(form, "token"))) ? { ok: m.unsubscribe.done } : { error: m.unsubscribe.bad };
}
