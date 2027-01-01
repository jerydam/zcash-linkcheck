import { type AddressCheck, type AddressIssue, checkAddress } from "./address.ts";
import { classify, HIDDEN_SURFACES, type Place, TESTNET_CONTEXT } from "./classify.ts";
import { readHtml, type Segment } from "./html.ts";
import { findIntegrations, type IntegrationHit } from "./integrations.ts";
import { activeUpgrade, REGISTRY, type Registry, type Upgrade, upcoming } from "./registry.ts";
import { RULES } from "./rules.ts";
import { findSecrets, redact, redactor } from "./secrets.ts";
import { type Confidence, type Document, type Finding, type Location, type RuleId, SEVERITIES, type Severity, type Surface, type Via } from "./types.ts";
import { parsePaymentUri } from "./uri.ts";

export interface ScanOptions {
  height: number;
  /** Unix seconds. */
  time: number;
  includeTests?: boolean;
  registry?: Registry;
}
export interface ScanResult {
  findings: Finding[];
  hidden: number;
  /** Set when the address limit was reached, so later addresses were not checked. */
  truncated: boolean;
  /** Set when the repo is itself the source of a zcashd-style node. ZLC008, ZLC009 and ZLC014 are then left out. */
  nodeSource: boolean;
}

const TOKEN = /[A-Za-z0-9]{26,1200}/g;
const ADDRESS_PREFIX = /^(?:t[123m]|tex1|textest1|z[ct]|zs1|ztestsapling1|u1|utest1|zu1|zutest1|tu1|tutest1)/i;
const URI = /zcash:[^\s"'<>`\\{}[\]|^]{1,4000}/gi;
/** Template code and shortened examples are not links. */
const NOT_LITERAL = /\$|%[sdv@]|\.\.\.|…|xxxx|\(|\*{2}/i;
const ZCASH_EVIDENCE = /zcash|\bzec\b|zallet|zebrad|\bzs1|\bshielded address/i;
/** Coins that copied Zcash's code kept its older address formats. Unified addresses are Zcash's own. */
const SHARED_FORMAT = /^(?:t[13]|zc|zs1)/;
const OTHER_TICKER = /\b(?:ZCL|ZEN|BTCP|KMD|HUSH|ARRR|ZER)\b[^A-Za-z0-9]{1,20}$/;
const OTHER_NAME = /\b(?:zclassic|horizen|zencash|bitcoin ?private|pirate ?chain|komodo)\b/i;
const OTHER_FILE = /(?:^|\/)(?:zcl|zclassic|zen|zencash|horizen|btcp|kmd|komodo|hush|arrr|pirate)(?:[-_.][\w.-]*)?$/i;
const CONTEXT = 250;
/** How close a mention of Zcash must be to a key or phrase that other coins use too. */
const NEAR = 600;
const MAX_LOCATIONS = 50;
const SURFACE_ORDER: Surface[] = ["live_payment", "production_code", "documentation", "test_fixture", "history"];
/** Checking an address takes real time, so a page can't make us check an endless list. */
const MAX_ADDRESSES = 150;

interface Hit {
  ruleId: RuleId;
  subject: string;
  /** Identity for merging when the subject is not unique, such as secrets. */
  key: string;
  severity: Severity;
  confidence: Confidence;
  explanation: string;
  fix: string;
  sources: string[];
  upgrade?: Upgrade;
  location: Location;
}

/** 53-bit string hash (cyrb53): identifies findings between scans. Not used for security. */
function hash(s: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, "0");
}

/** Finds the line of an offset: its number, counted from 1, and where it starts. */
function lineIndex(text: string): (offset: number) => { number: number; start: number } {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { number: lo + 1, start: starts[lo]! };
  };
}

function snippet(safe: (from: number, to: number) => string, length: number, start: number, end: number): string {
  return safe(Math.max(0, start - 60), Math.min(length, end + 40))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}

/** Is this address labelled as another coin's, in its own line or by its file's name? */
function otherCoin(text: string, at: number, path: string): boolean {
  const before = text.slice(Math.max(0, at - 120), at);
  const line = before.slice(before.lastIndexOf("\n") + 1);
  if (OTHER_TICKER.test(line) || OTHER_FILE.test(path)) return true;
  // The closest name counts: in "Zclassic: t1…, Zcash: t1…" the second address is Zcash's.
  const other = [...line.matchAll(new RegExp(OTHER_NAME, "gi"))].at(-1)?.index ?? -1;
  return other > Math.max(line.toLowerCase().lastIndexOf("zcash"), line.lastIndexOf("ZEC"));
}

const severityOn = (base: Severity, surface: Surface): Severity =>
  surface === "documentation" && (base === "error" || base === "critical") ? "warning" : base;

export class Scanner {
  readonly hits: Hit[] = [];
  private readonly reg: Registry;
  private readonly cache = new Map<string, AddressCheck>();
  private readonly opts: ScanOptions;
  private truncated = false;
  /** The repo is the source of zcashd or a similar node, so its own commands are not a dependency on it. */
  private nodeSource = false;
  constructor(opts: ScanOptions) {
    this.opts = opts;
    this.reg = opts.registry ?? REGISTRY;
  }

  private check(address: string): AddressCheck {
    const known = this.cache.get(address);
    if (known) return known;
    if (this.cache.size >= MAX_ADDRESSES) {
      this.truncated = true;
      return { valid: false, receivers: [], issues: [], verdicts: {} };
    }
    const result = checkAddress(address, { height: this.opts.height, time: this.opts.time, registry: this.reg });
    if (result.valid || result.network) this.cache.set(address, result);
    return result;
  }

  document(doc: Document): void {
    const evidence = ZCASH_EVIDENCE.test(doc.text) || ZCASH_EVIDENCE.test(doc.path);
    const lineAt = lineIndex(doc.text);
    if (/\.(?:cpp|cc|h)$/.test(doc.path) && doc.text.includes("CRPCCommand")) this.nodeSource = true;
    const testFrom = /\.rs$/.test(doc.path) ? doc.text.indexOf("#[cfg(test)]") : -1;
    const previews = /\.(?:kt|swift)$/.test(doc.path) && /[@#]Preview/.test(doc.text);
    /** Sample data in a UI preview is never shown to people. Blocks end at a brace in the first column. */
    const inPreview = (at: number): boolean => {
      if (!previews) return false;
      const from = Math.max(doc.text.lastIndexOf("@Preview", at), doc.text.lastIndexOf("#Preview", at));
      return from >= 0 && !doc.text.slice(from, at).includes("\n}");
    };
    let segments: Segment[];
    let pageContext = "";
    if (doc.format === "html") {
      const html = readHtml(doc.text);
      segments = html.segments;
      pageContext = html.title;
    } else segments = [{ text: doc.text, start: 0, via: "source", exact: true, hint: "" }];

    // On a web page the words asking for a payment often sit in the elements around the address.
    const around = segments.map((s, i) => {
      if (doc.format !== "html") return "";
      let before = "";
      for (let j = i - 1; j >= 0 && j >= i - 12 && before.length < CONTEXT; j--) if (segments[j]!.via === "text") before = `${segments[j]!.text} ${before}`;
      let after = "";
      for (let j = i + 1; j < segments.length && j <= i + 6 && after.length < CONTEXT / 2; j++)
        if (segments[j]!.via === "text") after += ` ${segments[j]!.text}`;
      return `${s.hint} ${before.slice(-CONTEXT)} ${after.slice(0, CONTEXT / 2)}`;
    });

    segments.forEach((seg, i) => {
      let safe: ReturnType<typeof redactor> | undefined;
      let segmentLine: ReturnType<typeof lineIndex> | undefined;
      const locate = (start: number, end: number, via: Via, secret = false): { place: Place; location: Location; context: string } => {
        const near = seg.text.slice(Math.max(0, start - CONTEXT), Math.min(seg.text.length, end + CONTEXT / 2));
        const context = `${near} ${around[i]}`;
        const offset = seg.exact ? seg.start + start : seg.start;
        const lineStart = (segmentLine ??= lineIndex(seg.text))(start).start;
        const place: Place = {
          doc,
          via,
          context,
          line: seg.text.slice(lineStart, lineStart + 300),
          inTestBlock: (testFrom >= 0 && offset > testFrom) || inPreview(offset),
        };
        const location: Location = { path: redact(doc.path), line: lineAt(offset).number, surface: classify(place), via };
        if (!secret) location.snippet = snippet((safe ??= redactor(seg.text)), seg.text.length, start, end);
        return { place, location, context: `${context} ${pageContext}` };
      };
      this.secrets(
        seg.text,
        (s, e) => evidence && (doc.format === "html" || ZCASH_EVIDENCE.test(doc.path) || ZCASH_EVIDENCE.test(seg.text.slice(Math.max(0, s - NEAR), e + NEAR))),
        (s, e) => locate(s, e, seg.via, true).location,
      );
      const covered = this.uris(seg.text, (s, e) => locate(s, e, "uri"));
      this.addresses(seg.text, doc.path, covered, (s, e) => locate(s, e, seg.via));
      if (seg.via === "source" || seg.via === "script" || (seg.via === "text" && /zcash/i.test(seg.text))) {
        const isDoc = seg.via === "text" || /\.(?:md|mdx|rst|txt|adoc|html?)$/i.test(doc.path);
        for (const hit of findIntegrations(doc.path, seg.text, isDoc, this.reg.methods))
          this.integration(hit, locate(hit.offset, hit.offset + hit.subject.length, seg.via).location);
      }
    });

    for (const qr of doc.qr ?? []) {
      const at = (): { place: Place; location: Location; context: string } => {
        const context = `scan to pay ${pageContext}`;
        const place: Place = { doc, via: "qr", context: pageContext, line: "" };
        return {
          place,
          context,
          location: { path: redact(doc.path), surface: classify(place), via: "qr", snippet: `QR code: ${redact(qr.image).slice(0, 200)}` },
        };
      };
      this.secrets(
        qr.text,
        () => true,
        () => at().location,
      );
      const covered = this.uris(qr.text, at);
      this.addresses(qr.text, doc.path, covered, at);
    }
  }

  private secrets(text: string, evidence: (s: number, e: number) => boolean, locate: (s: number, e: number) => Location): void {
    for (const s of findSecrets(text)) {
      if (s.shared && !evidence(s.start, s.end)) continue;
      const location = locate(s.start, s.end);
      this.add("ZLC012", s.type, location, {
        confidence: s.shared ? "medium" : "high",
        key: `${s.type}@${location.path}:${location.line ?? ""}`,
        detail: `This looks like a ${s.type}.`,
      });
    }
  }

  private uris(text: string, locate: (s: number, e: number) => { location: Location; context: string }): [number, number][] {
    const covered: [number, number][] = [];
    for (const m of text.matchAll(URI)) {
      if (/[A-Za-z0-9]/.test(text[m.index - 1] ?? "")) continue;
      const raw = m[0].replace(/[.,;:!?)*_]+$/, "");
      const body = raw.slice(6).replace(/^\/\//, "");
      const first = /^[A-Za-z0-9]*/.exec(body)![0];
      const literal = (ADDRESS_PREFIX.test(first) && first.length >= 26) || /^\?address(?:\.\d+)?=[A-Za-z0-9]{26}/.test(body);
      if (!literal || NOT_LITERAL.test(m[0]) || /^(?:\$|\{|%|…|\.\.)/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 2))) continue;
      const end = m.index + raw.length;
      covered.push([m.index, end]);
      const { location, context } = locate(m.index, end);
      const result = parsePaymentUri(raw);
      if (!result.ok) {
        const shown = redact(raw).slice(0, 300);
        this.add("ZLC006", shown, location, { detail: `The problem: ${result.error}.` });
      }
      for (const p of result.payments) if (p.decoded.ok) this.address(p.address, location, context);
    }
    return covered;
  }

  private addresses(text: string, path: string, covered: [number, number][], locate: (s: number, e: number) => { location: Location; context: string }): void {
    for (const m of text.matchAll(TOKEN)) {
      if (!ADDRESS_PREFIX.test(m[0]) || covered.some(([s, e]) => m.index >= s && m.index < e)) continue;
      if (SHARED_FORMAT.test(m[0]) && otherCoin(text, m.index, path)) continue;
      if (!this.check(m[0]).valid) continue;
      const { location, context } = locate(m.index, m.index + m[0].length);
      this.address(m[0], location, context);
    }
  }

  private address(address: string, location: Location, context: string): void {
    const result = this.check(address);
    if (result.network === "test") {
      if (location.surface === "live_payment" && !TESTNET_CONTEXT.test(context) && !TESTNET_CONTEXT.test(location.path))
        this.add("ZLC007", address, location, {});
      return;
    }
    for (const issue of result.issues) this.issue(issue, address, location);
  }

  private issue(issue: AddressIssue, subject: string, location: Location): void {
    if (issue.ruleId === "ZLC011" && issue.upgrade) return this.upcoming(issue.upgrade, subject, location);
    this.add(issue.ruleId, subject, location, { upgrade: issue.upgrade, detail: issue.detail });
  }

  private upcoming(u: Upgrade, subject: string, location: Location): void {
    const when = u.date ? ` It is planned for ${u.date}.` : "";
    const status = u.status === "proposed" ? "This is only a proposal and may not happen." : `It is scheduled for block ${u.height?.toLocaleString("en-US")}.`;
    this.add("ZLC011", subject, location, {
      upgrade: u,
      key: `${u.id}:${subject}`,
      explanation: `${u.name}. ${u.summary} ${status}${u.status === "proposed" ? "" : when}`,
      sources: u.sources,
    });
  }

  private integration(hit: IntegrationHit, location: Location): void {
    const upgrade = activeUpgrade(this.reg, hit.ruleId, this.opts.height);
    if (!upgrade) {
      for (const u of upcoming(this.reg, "zcashd", this.opts.height)) this.upcoming(u, hit.subject, location);
      return;
    }
    if (hit.method) {
      const { status, replacement } = hit.method;
      const fix =
        status === "not_yet"
          ? `Zallet doesn't provide ${hit.subject} yet and may add it later.${replacement ? ` Until then, use ${replacement}.` : " Check its status page before you migrate."}`
          : replacement
            ? replacement.startsWith("nothing: ")
              ? `Move the wallet to Zallet and remove this call. ${replacement.slice(9)}.`
              : `Move the wallet to Zallet. In place of ${hit.subject}, use ${replacement}.`
            : `Zallet has no replacement for ${hit.subject}. Remove the call, or see the status page for alternatives.`;
      this.add("ZLC008", hit.subject, location, {
        upgrade,
        confidence: hit.confidence,
        severity: status === "not_yet" || hit.confidence === "low" ? "warning" : "error",
        fix,
      });
    } else
      this.add(hit.ruleId, hit.subject, location, {
        upgrade,
        confidence: hit.confidence,
        detail: hit.detail ?? `This uses ${hit.what}.`,
        ...(hit.key ? { key: hit.key } : {}),
        ...(hit.fix ? { fix: hit.fix } : {}),
        ...(hit.severity ? { severity: hit.severity } : {}),
      });
  }

  private add(
    ruleId: RuleId,
    subject: string,
    location: Location,
    o: {
      upgrade?: Upgrade | undefined;
      detail?: string | undefined;
      explanation?: string;
      confidence?: Confidence;
      severity?: Severity;
      fix?: string;
      key?: string;
      sources?: string[];
    },
  ): void {
    const rule = RULES[ruleId];
    const hit: Hit = {
      ruleId,
      subject,
      key: o.key ?? subject,
      severity: severityOn(o.severity ?? rule.severity, location.surface),
      confidence: o.confidence ?? "high",
      explanation: o.explanation ?? (o.detail ? `${rule.why} ${o.detail}` : rule.why),
      fix: o.fix ?? rule.fix,
      sources: o.sources ?? rule.sources,
      location,
    };
    if (o.upgrade) hit.upgrade = o.upgrade;
    this.hits.push(hit);
  }

  result(): ScanResult {
    const merged = new Map<string, Finding>();
    const hidden = new Set<string>();
    for (const h of this.hits) {
      if (this.nodeSource && (h.ruleId === "ZLC008" || h.ruleId === "ZLC009" || h.ruleId === "ZLC014")) continue;
      const id = `${h.ruleId}|${h.key}`;
      if (!this.opts.includeTests && HIDDEN_SURFACES.has(h.location.surface)) {
        hidden.add(id);
        continue;
      }
      const known = merged.get(id);
      if (!known) {
        const f: Finding = {
          ruleId: h.ruleId,
          severity: h.severity,
          confidence: h.confidence,
          title: RULES[h.ruleId].title,
          subject: h.subject,
          explanation: h.explanation,
          fix: h.fix,
          sources: h.sources,
          locations: [h.location],
          height: this.opts.height,
          ruleVersion: this.reg.version,
          fingerprint: hash(id),
        };
        if (h.upgrade) f.upgradeId = h.upgrade.id;
        merged.set(id, f);
        continue;
      }
      if (SEVERITIES.indexOf(h.severity) < SEVERITIES.indexOf(known.severity)) known.severity = h.severity;
      if (h.confidence === "high" || (h.confidence === "medium" && known.confidence === "low")) known.confidence = h.confidence;
      const same = known.locations.some((l) => l.path === h.location.path && l.line === h.location.line);
      if (!same && known.locations.length < MAX_LOCATIONS) known.locations.push(h.location);
    }
    for (const f of merged.values()) f.locations.sort((a, b) => SURFACE_ORDER.indexOf(a.surface) - SURFACE_ORDER.indexOf(b.surface));
    const findings = [...merged.values()].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.ruleId.localeCompare(b.ruleId));
    return { findings, hidden: [...hidden].filter((id) => !merged.has(id)).length, truncated: this.truncated, nodeSource: this.nodeSource };
  }
}

/** Scans documents and returns merged findings. Pure: no network, files or clock. */
export function scanDocuments(docs: Iterable<Document>, opts: ScanOptions): ScanResult {
  const s = new Scanner(opts);
  for (const d of docs) s.document(d);
  return s.result();
}
