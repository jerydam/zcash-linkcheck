"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { m } from "../lib/messages.ts";

/** Asks for the status until the scan is over, then loads the report. */
export function Progress({ id, initial }: { id: string; initial: string }) {
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const [lost, setLost] = useState(false);
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      let wait = 1500;
      try {
        const r = await fetch(`/api/v1/scans/${id}`, { cache: "no-store" });
        const body = (await r.json()) as { status?: string };
        if (stop) return;
        setLost(false);
        if (r.status === 404 || (body.status && body.status !== "queued" && body.status !== "running")) return router.refresh();
        if (body.status) setStatus(body.status);
      } catch {
        if (stop) return;
        setLost(true);
        wait = 5000;
      }
      timer = setTimeout(() => void ask(), wait);
    };
    timer = setTimeout(() => void ask(), 1000);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [id, router]);
  return (
    <div role="status" className="progress">
      <span className="bar" aria-hidden="true" />
      <p>{status === "queued" ? m.scan.queued : m.scan.running}</p>
      {lost && <p>{m.scan.pollFailed}</p>}
    </div>
  );
}
