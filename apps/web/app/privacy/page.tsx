import type { Metadata } from "next";
import { Article } from "../../components/ui.tsx";
import { privacy } from "../../lib/messages.ts";

export const metadata: Metadata = { title: privacy.title };
export default function Page() {
  return <Article doc={privacy} />;
}
