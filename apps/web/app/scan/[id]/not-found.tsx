import Link from "next/link";
import { m } from "../../../lib/messages.ts";

export default function NotFound() {
  return (
    <div className="wrap prose">
      <h1>{m.scan.notFound}</h1>
      <p>{m.scan.notFoundBody}</p>
      <p>
        <Link href="/">{m.notFound.home}</Link>
      </p>
    </div>
  );
}
