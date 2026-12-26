import { HEIGHT_CONFIG, type HeightInfo } from "@zcash-linkcheck/core";
import { type NetPolicy, PUBLIC_ONLY, safeFetch } from "./net.ts";

export interface HeightSource {
  name: string;
  url: string;
  path: string[];
}

function pick(data: unknown, path: string[]): number | null {
  const [key, ...rest] = path;
  if (key === undefined) return typeof data === "number" && Number.isInteger(data) && data > 0 ? data : null;
  if (key === "*") {
    // A monitor lists many servers, some stuck or on another chain: the median is the network's height.
    const all = (Array.isArray(data) ? data : [])
      .map((x) => pick(x, rest))
      .filter((x): x is number => x !== null)
      .sort((a, b) => a - b);
    return all[Math.floor(all.length / 2)] ?? null;
  }
  return pick((data as Record<string, unknown> | null)?.[key], rest);
}

export function lastKnownHeight(): HeightInfo {
  const { height, date } = HEIGHT_CONFIG.lastKnown;
  return { height, source: "last-known", asOf: date };
}

/** The current height, if at least two sources agree. Otherwise the last known one, with a note saying so. */
export async function currentHeight(
  policy: NetPolicy = PUBLIC_ONLY,
  sources: HeightSource[] = HEIGHT_CONFIG.sources,
  known: HeightInfo = lastKnownHeight(),
): Promise<HeightInfo> {
  const read = async (s: HeightSource): Promise<number | null> => {
    try {
      const r = await safeFetch(s.url, { policy, timeoutMs: 6000 });
      return r.status === 200 ? pick(JSON.parse(r.body.toString("utf8")), s.path) : null;
    } catch {
      return null;
    }
  };
  const got = (await Promise.all(sources.map(read))).filter((x): x is number => x !== null).sort((a, b) => b - a);
  for (let i = 0; i + 1 < got.length; i++)
    if (got[i]! - got[i + 1]! <= HEIGHT_CONFIG.tolerance) return { height: got[i + 1]!, source: "live", asOf: new Date().toISOString() };
  const note = got.length < 2 ? "The current block height could not be confirmed." : "Public sources disagree on the current block height.";
  return { ...known, source: "last-known", note };
}
