import { badgeState } from "@zcash-linkcheck/worker/monitors";
import { pool } from "../../../lib/server.ts";

const COLOR = { passing: "#1a6b3c", "needs attention": "#9a3412", unknown: "#4b5563" };
const WIDTH = { passing: 58, "needs attention": 102, unknown: 62 };

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const state = await badgeState(pool(), (await params).id.replace(/\.svg$/, ""));
  if (!state) return new Response("not found", { status: 404 });
  const w = WIDTH[state];
  const left = 88;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${left + w}" height="20" role="img" aria-label="Zcash links: ${state}"><title>Zcash links: ${state}</title><rect width="${left}" height="20" fill="#374151"/><rect x="${left}" width="${w}" height="20" fill="${COLOR[state]}"/><g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,sans-serif" font-size="11"><text x="${left / 2}" y="14">Zcash links</text><text x="${left + w / 2}" y="14">${state}</text></g></svg>`;
  return new Response(svg, {
    headers: {
      "content-type": "image/svg+xml",
      "cache-control": "public, max-age=300",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
    },
  });
}
