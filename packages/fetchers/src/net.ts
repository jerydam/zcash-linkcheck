import { lookup as dnsLookup, Resolver } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, isIPv4 } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { APP } from "@zcash-linkcheck/core";

export const USER_AGENT = `${APP.name}/${APP.version} (+${APP.homepage})`;

export type FetchErrorCode = "refused" | "dns" | "timeout" | "too_large" | "redirects" | "network" | "aborted";
export class FetchError extends Error {
  readonly code: FetchErrorCode;
  constructor(code: FetchErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** What outbound requests may reach. Tests and local development pass their own; there is no environment switch. */
export interface NetPolicy {
  resolve(host: string): Promise<string[]>;
  allowIp(ip: string, port: number): boolean;
  allowPort(port: number): boolean;
}

const blocked4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  blocked4.addSubnet(net, bits, "ipv4");
blocked4.addAddress("168.63.129.16", "ipv4"); // Azure's platform service sits on a public-looking address

const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
const blocked6 = new BlockList();
for (const [net, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const)
  blocked6.addSubnet(net, bits, "ipv6");

/** True only for addresses on the public internet. IPv6 is an allow list, so mapped and translated IPv4 is refused. */
export function isPublicIp(ip: string): boolean {
  if (isIPv4(ip)) return !blocked4.check(ip, "ipv4");
  if (isIP(ip) !== 6 || ip.includes("%")) return false;
  return global6.check(ip, "ipv6") && !blocked6.check(ip, "ipv6");
}

const dns = new Resolver({ timeout: 4000, tries: 2 });

/**
 * Asks DNS directly. The system lookup runs on a few shared threads, so one slow name server would hold up every scan.
 * IPv6 answers get a moment to arrive, but are not waited for when IPv4 has answered: only a checked address is ever used.
 */
async function resolveHost(host: string): Promise<string[]> {
  const v6 = dns.resolve6(host).catch(() => [] as string[]);
  const v4 = await dns.resolve4(host).catch(() => [] as string[]);
  if (v4.length) return [...v4, ...(await Promise.race([v6, new Promise<string[]>((r) => setTimeout(() => r([]), 200))]))];
  const six = await v6;
  return six.length ? six : (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);
}

export const PUBLIC_ONLY: NetPolicy = {
  resolve: resolveHost,
  allowIp: (ip) => isPublicIp(ip),
  allowPort: (port) => port === 80 || port === 443,
};

export const portOf = (u: URL): number => (u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80);
export const bareHost = (u: URL): string => u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");

export function checkUrl(input: string | URL, policy: NetPolicy = PUBLIC_ONLY): URL {
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    throw new FetchError("refused", "that isn't a valid web address");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new FetchError("refused", "only http and https addresses are allowed");
  if (u.username || u.password) throw new FetchError("refused", "addresses with a user name or password are not allowed");
  if (!policy.allowPort(portOf(u))) throw new FetchError("refused", "only ports 80 and 443 are allowed");
  return u;
}

/** Resolves a host and returns one IP to connect to. If any answer is private, the host is refused. */
export async function resolvePinned(host: string, port: number, policy: NetPolicy): Promise<string> {
  let ips: string[];
  if (isIP(host)) ips = [host];
  else {
    try {
      ips = await policy.resolve(host);
    } catch {
      throw new FetchError("dns", "the site's name could not be found");
    }
  }
  if (ips.length === 0) throw new FetchError("dns", "the site's name could not be found");
  if (!ips.every((ip) => policy.allowIp(ip, port))) throw new FetchError("refused", "that address is on a private or reserved network");
  return ips.find((ip) => isIPv4(ip)) ?? ips[0]!;
}

export interface FetchOptions {
  policy?: NetPolicy;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  /** Limit for the whole exchange, including redirects. */
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
  /** Called before each request, including redirects. May wait or throw. */
  before?: (url: URL) => Promise<void> | void;
}
export interface FetchResult {
  url: string;
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function open(u: URL, ip: string, o: FetchOptions, signal: AbortSignal): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const family = isIPv4(ip) ? 4 : 6;
    const req = (u.protocol === "https:" ? https : http).request(
      u,
      {
        method: o.method ?? "GET",
        agent: false,
        signal,
        headers: { "user-agent": USER_AGENT, "accept-encoding": "gzip, deflate, br", ...o.headers },
        // The connection goes to the address that was checked, whatever DNS says a moment later.
        lookup: (_host, opts, cb) => {
          if (opts.all) (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: ip, family }]);
          else (cb as unknown as (e: null, a: string, f: number) => void)(null, ip, family);
        },
        maxHeaderSize: 32_768,
      },
      resolve,
    );
    req.on("error", reject);
    req.end(o.body);
  });
}

/** Undoes content-encoding as a stream, so callers can stop at a size limit. */
function decoded(res: http.IncomingMessage): AsyncIterable<Buffer> {
  const enc = (res.headers["content-encoding"] ?? "").trim().toLowerCase();
  if (enc === "" || enc === "identity") return res;
  const z = enc === "gzip" || enc === "x-gzip" ? createGunzip() : enc === "br" ? createBrotliDecompress() : enc === "deflate" ? createInflate() : null;
  if (!z) throw new FetchError("network", "the site used an unknown compression");
  res.on("error", (e) => z.destroy(e));
  return res.pipe(z);
}

function wrap(e: unknown, timedOut: boolean, outer?: AbortSignal): FetchError {
  if (e instanceof FetchError) return e;
  if (outer?.aborted) return new FetchError("aborted", "the scan was stopped");
  if (timedOut) return new FetchError("timeout", "the site took too long to answer");
  const code = (e as NodeJS.ErrnoException).code ?? "";
  if (/CERT|TLS|SSL|ALTNAME/.test(code)) return new FetchError("network", "the site's security certificate is not valid");
  return new FetchError("network", "the connection failed");
}

/** Fetches with every protection applied, handing the decoded body to `read`. */
export async function safeStream<T>(
  url: string | URL,
  o: FetchOptions,
  read: (body: AsyncIterable<Buffer>, res: Omit<FetchResult, "body">) => Promise<T>,
): Promise<T> {
  const policy = o.policy ?? PUBLIC_ONLY;
  const timer = AbortSignal.timeout(o.timeoutMs ?? 15_000);
  const signal = o.signal ? AbortSignal.any([timer, o.signal]) : timer;
  let res: http.IncomingMessage | undefined;
  try {
    let u = checkUrl(url, policy);
    for (let hop = 0; ; hop++) {
      await o.before?.(u);
      const ip = await resolvePinned(bareHost(u), portOf(u), policy);
      signal.throwIfAborted();
      res = await open(u, ip, o, signal);
      const status = res.statusCode ?? 0;
      const to = res.headers.location;
      if (status >= 300 && status < 400 && to) {
        res.destroy();
        if (hop >= (o.maxRedirects ?? 5)) throw new FetchError("redirects", "the site redirects too many times");
        u = checkUrl(new URL(to, u), policy);
        continue;
      }
      return await read(decoded(res), { url: u.href, status, headers: res.headers });
    }
  } catch (e) {
    throw wrap(e, timer.aborted, o.signal);
  } finally {
    res?.destroy();
  }
}

/** Yields chunks until the limit, then throws. Counts decoded bytes, so a small compressed bomb is caught too. */
export async function* limited(body: AsyncIterable<Buffer>, max: number): AsyncGenerator<Buffer> {
  let n = 0;
  for await (const chunk of body) {
    n += chunk.length;
    if (n > max) throw new FetchError("too_large", "the response is too large");
    yield chunk;
  }
}

export const safeFetch = (url: string | URL, o: FetchOptions = {}): Promise<FetchResult> =>
  safeStream(url, o, async (body, res) => {
    const parts: Buffer[] = [];
    for await (const c of limited(body, o.maxBytes ?? 3_000_000)) parts.push(c);
    return { ...res, body: Buffer.concat(parts) };
  });

/** At most one request per second to each host, shared by everything in a process. */
export class HostLimiter {
  private readonly next = new Map<string, number>();
  private readonly gapMs: number;
  constructor(gapMs = 1000) {
    this.gapMs = gapMs;
  }
  async wait(host: string, gapMs = this.gapMs): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.next.get(host) ?? 0);
    this.next.set(host, at + gapMs);
    if (this.next.size > 5000) for (const [h, t] of this.next) if (t < now) this.next.delete(h);
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }
}
