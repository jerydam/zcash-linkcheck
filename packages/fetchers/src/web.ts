import { type Document, readHtml } from "@zcash-linkcheck/core";
import robotsParser from "robots-parser";
import { readQr } from "./images.ts";
import { checkUrl, FetchError, type FetchResult, safeFetch, USER_AGENT } from "./net.ts";
import { renderPage } from "./render.ts";
import { emptyCoverage, type Sink, type SourceOptions, type SourceResult } from "./source.ts";

const MAX_EXTRA_PAGES = 20;
const MAX_IMAGES = 8;
const PRIORITY = /donat|support|sponsor|contribut|\bpay|payment|checkout|\btips?\b|fund|zcash|\bzec\b|shielded|crypto|wallet/i;
const SECOND = /contact|about|faq|help|shop|store|cart|get-involved|give/i;
const QR_HINT = /qr|zcash|\bzec\b|donat|address|shielded|\bpay/i;
const NOT_PAGES = /\.(?:pdf|zip|gz|png|jpe?g|gif|svg|webp|mp[34]|webm|css|js|json|xml|rss|ico|woff2?|exe|dmg|apk|deb|rpm|sig|asc)$/i;

const site = (host: string): string => host.toLowerCase().replace(/^www\./, "");
const canonical = (u: URL): string => {
  const c = new URL(u);
  c.hash = "";
  return c.href.replace(/\/$/, "");
};
const priority = (hint: string): number => (PRIORITY.test(hint) ? 0 : SECOND.test(hint) ? 1 : 2);
const blockedStatus = (s: number): boolean => s === 401 || s === 403 || s === 429 || s === 451;
const isHtml = (r: FetchResult): boolean =>
  /text\/html|xhtml/i.test(r.headers["content-type"] ?? "") || /^\s*<(?:!doctype html|html)/i.test(r.body.toString("latin1", 0, 200));

class RobotsError extends FetchError {
  constructor() {
    super("refused", "robots.txt doesn't allow this page");
  }
}

/** Reads a page and up to 20 more from the same site, payment pages first. */
export async function readWeb(target: string, sink: Sink, o: SourceOptions): Promise<SourceResult> {
  const coverage = emptyCoverage();
  const missed = (path: string, reason: string) => void coverage.missed.push({ path, reason });
  const end = Date.now() + o.budgetMs;
  const left = () => end - Date.now();
  const signal = o.signal ? { signal: o.signal } : {};
  let start: URL;
  try {
    start = checkUrl(target, o.policy);
  } catch (e) {
    return { status: "failed", reason: (e as Error).message, coverage };
  }

  const robots = new Map<string, { allowed(url: string): boolean; gapMs?: number }>();
  const get = (url: string | URL, maxBytes: number, accept: string, checkRobots = true) =>
    safeFetch(url, {
      policy: o.policy,
      timeoutMs: Math.max(1000, Math.min(coverage.scanned ? 10_000 : 18_000, left())),
      maxBytes,
      headers: { accept },
      ...signal,
      before: async (u) => {
        if (checkRobots && !(await rules(u)).allowed(u.href)) throw new RobotsError();
        await o.limiter.wait(u.host, robots.get(u.origin)?.gapMs);
      },
    });
  const rules = async (u: URL) => {
    const known = robots.get(u.origin);
    if (known) return known;
    let entry: { allowed(url: string): boolean; gapMs?: number } = { allowed: () => true };
    const url = new URL("/robots.txt", u).href;
    try {
      const r = await get(url, 500_000, "text/plain", false);
      if (r.status >= 500)
        entry = { allowed: () => false }; // RFC 9309: a failing robots.txt means "disallow"
      else if (r.status < 300) {
        const parsed = robotsParser(url, r.body.toString("utf8"));
        const delay = parsed.getCrawlDelay(USER_AGENT);
        entry = { allowed: (x) => parsed.isAllowed(x, USER_AGENT) !== false, ...(delay && delay > 1 ? { gapMs: Math.min(10, delay) * 1000 } : {}) };
      }
    } catch (e) {
      // A connection problem shows up again, with a clearer message, when the page itself is fetched.
      if (e instanceof FetchError && (e.code === "too_large" || e.code === "redirects")) entry = { allowed: () => false };
    }
    robots.set(u.origin, entry);
    return entry;
  };

  let first: FetchResult;
  try {
    first = await get(start, 3_000_000, "text/html,*/*;q=0.5");
  } catch (e) {
    if (e instanceof RobotsError) return { status: "blocked", reason: "the site's robots.txt doesn't allow scans", coverage };
    const f = e as FetchError;
    return { status: f.code === "timeout" ? "timed_out" : "failed", reason: f.message, coverage };
  }
  if (blockedStatus(first.status)) return { status: "blocked", reason: `the site answered with status ${first.status}`, coverage };
  if (first.status >= 400) return { status: "failed", reason: `the site answered with status ${first.status}`, coverage };
  const head = first.body.toString("utf8", 0, 5000);
  if (/<title>\s*(?:just a moment|attention required|verify you are human)/i.test(head))
    return { status: "blocked", reason: "the site shows a bot check instead of its page", coverage };

  const home = site(new URL(first.url).host);
  const queue: { url: string; rank: number }[] = [];
  const seen = new Set([canonical(start), canonical(new URL(first.url))]);
  const images: { src: string; page: string; rank: number }[] = [];
  const seenImages = new Set<string>();

  const page = async (r: FetchResult): Promise<void> => {
    coverage.scanned++;
    (coverage.pages ??= []).push(r.url);
    if (!isHtml(r)) {
      if (!r.body.subarray(0, 8000).includes(0)) sink({ path: r.url, kind: "web", format: "text", text: r.body.toString("utf8") });
      return;
    }
    const doc: Document & { qr: { text: string; image: string }[] } = { path: r.url, kind: "web", format: "html", text: r.body.toString("utf8"), qr: [] };
    let info = readHtml(doc.text);
    if (info.visibleLength < 200 && info.scripts > 0) {
      if (!o.chromium) missed(r.url, "this page needs JavaScript to show its content");
      else {
        try {
          const shown = await renderPage(r.url, { chromium: o.chromium, policy: o.policy, timeoutMs: Math.max(3000, Math.min(15_000, left())), ...signal });
          doc.text = shown.html;
          info = readHtml(doc.text);
          if (shown.qr) doc.qr.push({ text: shown.qr, image: "shown on the page" });
        } catch {
          missed(r.url, "this page needs JavaScript and could not be displayed");
        }
      }
    }
    for (const l of info.links) {
      let u: URL;
      try {
        u = new URL(l.href, r.url);
      } catch {
        continue;
      }
      if (!/^https?:$/.test(u.protocol) || site(u.host) !== home || NOT_PAGES.test(u.pathname) || seen.has(canonical(u))) continue;
      seen.add(canonical(u));
      queue.push({ url: u.href, rank: priority(`${u.pathname}${u.search} ${l.text}`) });
    }
    const payPage = PRIORITY.test(new URL(r.url).pathname);
    for (const src of info.images) {
      if (src.startsWith("data:")) {
        const m = /^data:image\/(?:png|jpe?g|gif);base64,/i.exec(src.slice(0, 40));
        const text = m && src.length < 3_000_000 ? readQr(Buffer.from(src.slice(m[0].length), "base64")) : null;
        if (text) doc.qr.push({ text, image: "image inside the page" });
        continue;
      }
      let u: URL;
      try {
        u = new URL(src, r.url);
      } catch {
        continue;
      }
      if (!/^https?:$/.test(u.protocol) || seenImages.has(u.href)) continue;
      seenImages.add(u.href);
      const hinted = QR_HINT.test(u.pathname);
      if (hinted || payPage) images.push({ src: u.href, page: r.url, rank: hinted ? 0 : 1 });
    }
    sink(doc);
  };

  await page(first);
  let extra = 0;
  let imagesRead = 0;
  while (!o.signal?.aborted && left() > 1500) {
    queue.sort((a, b) => a.rank - b.rank);
    images.sort((a, b) => a.rank - b.rank);
    const next = extra < MAX_EXTRA_PAGES ? queue[0] : undefined;
    const img = imagesRead < MAX_IMAGES ? images[0] : undefined;
    if (img && (!next || (img.rank === 0 && next.rank > 0))) {
      images.shift();
      imagesRead++;
      const looksLikeQr = /qr/i.test(img.src);
      try {
        const r = await get(img.src, 2_000_000, "image/png,image/jpeg,image/gif;q=0.9");
        const text = r.status < 300 ? readQr(r.body) : null;
        if (text) sink({ path: img.page, kind: "web", format: "text", text: "", qr: [{ text, image: img.src }] });
        else if (looksLikeQr) missed(img.src, "possible QR code that could not be read");
      } catch {
        if (looksLikeQr) missed(img.src, "image could not be loaded");
      }
      continue;
    }
    if (!next) break;
    queue.shift();
    extra++;
    try {
      const r = await get(next.url, 3_000_000, "text/html,*/*;q=0.5");
      const at = new URL(r.url);
      if (site(at.host) !== home || r.status === 404 || r.status === 410) continue;
      if (r.status >= 400) missed(next.url, `answered with status ${r.status}`);
      else if (canonical(at) === canonical(new URL(next.url)) || !seen.has(canonical(at))) {
        seen.add(canonical(at));
        await page(r);
      }
    } catch (e) {
      if (o.signal?.aborted) break;
      missed(next.url, e instanceof RobotsError ? "robots.txt doesn't allow this page" : (e as Error).message);
    }
  }
  for (const q of queue.filter((x) => x.rank === 0).slice(0, 20)) missed(q.url, "ran out of time or pages");
  const unread = queue.filter((x) => x.rank > 0).length;
  if (unread) coverage.note = `Read ${coverage.scanned} pages, payment pages first. ${unread} other pages were not read.`;
  return { status: coverage.missed.length ? "partial" : "complete", coverage };
}
