import type { Metadata } from "next";
import { Article } from "../../components/ui.tsx";
import { responsible } from "../../lib/messages.ts";

export const metadata: Metadata = { title: responsible.title };
export default function Page() {
  return <Article doc={responsible} />;
}
