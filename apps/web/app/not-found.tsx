import Link from "next/link";
import { m } from "../lib/messages.ts";

export default function NotFound() {
  return (
    <div className="wrap prose">
      <h1>{m.notFound.title}</h1>
      <p>{m.notFound.body}</p>
      <p>
        <Link href="/">{m.notFound.home}</Link>
      </p>
    </div>
  );
}
