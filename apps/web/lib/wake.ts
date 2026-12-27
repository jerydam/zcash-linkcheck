import "server-only";
import { after } from "next/server";

/** Calls the worker's health page. On a free plan the worker sleeps when nobody visits, and this starts it again. */
export async function pingWorker(): Promise<void> {
  const url = process.env["WORKER_URL"];
  if (!url) return;
  // The call alone wakes it. Starting can take a minute, so the answer doesn't matter here.
  await fetch(`${url.replace(/\/$/, "")}/healthz`, { cache: "no-store", signal: AbortSignal.timeout(8000) }).catch(() => {});
}
/** The same, after the visitor has their answer. */
export const wakeWorker = (): void => after(pingWorker);
