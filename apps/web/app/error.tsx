"use client";
import { m } from "../lib/messages.ts";

export default function Failed({ reset }: { reset: () => void }) {
  return (
    <div className="wrap prose" role="alert">
      <h1>{m.crash.title}</h1>
      <p>{m.crash.body}</p>
      <button className="primary" onClick={reset}>
        {m.crash.retry}
      </button>
    </div>
  );
}
