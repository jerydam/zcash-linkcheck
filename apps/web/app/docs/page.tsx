import type { Metadata } from "next";
import { Article } from "../../components/ui.tsx";
import { docs } from "../../lib/messages.ts";
import { siteUrl } from "../../lib/server.ts";

export const metadata: Metadata = { title: "Docs" };
export default function Docs() {
  return <Article doc={docs(siteUrl())} />;
}
