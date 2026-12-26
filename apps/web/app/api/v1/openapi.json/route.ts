import { openapi } from "../../../../lib/openapi.ts";
import { siteUrl } from "../../../../lib/server.ts";

export const dynamic = "force-dynamic";
export const GET = () => Response.json(openapi(siteUrl()));
