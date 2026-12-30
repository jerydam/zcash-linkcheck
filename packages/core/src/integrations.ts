import { type RpcMethod, RPC_METHODS } from "./registry.ts";
import type { Confidence } from "./types.ts";

export interface IntegrationHit {
  ruleId: "ZLC008" | "ZLC009";
  subject: string;
  offset: number;
  confidence: Confidence;
  method?: RpcMethod;
  what?: string;
}

const RETIRED = new Map(RPC_METHODS.filter((m) => !m.registered).map((m) => [m.name, m]));
const METHOD = new RegExp(`(?<![A-Za-z0-9_])(?:${[...RETIRED.keys()].sort((a, b) => b.length - a.length).join("|")})(?![A-Za-z0-9_])`, "g");
/** Names only Zcash ever used. All others also exist in Bitcoin and need more evidence. */
const ZCASH_ONLY = /^(?:z_|zc)/;
const NODE_EVIDENCE = /zcashd|zcash-cli|zcash\.conf|\.zcash\b|zcash[\w -]{0,20}rpc|rpc[\w -]{0,20}zcash|zec[_-]?rpc|\b1?8232\b/i;
const NEAR_LINES = 60;
const MAX_BARE_NAMES = 6;
const NODE_SETTING =
  /^\s*(?:daemon|server|gen|genproclimit|equihashsolver|txindex|insightexplorer|experimentalfeatures|lightwalletd|addnode|connect|listen|maxconnections|datadir|walletbackup|exportdir|allowdeprecated|i-am-aware[\w-]*|mineraddress|regtest|zmqpub\w+)\s*=/im;
/** Zebra can run zcashd as a sidecar for a while. A file about that mode uses zcashd on purpose. */
const COMPAT = /zcashd[-_]compat/i;
/** Text that says a thing is gone is not a use of it. */
const NEGATED =
  /\b(?:removed?|deprecated|omitted|retired|no longer|replaced?|replaces|instead of|not (?:supported|implemented|available|planned)|unsupported|end[- ]of[- ]life|superseded|migrat\w+|formerly|used to|obsolete)\b/i;

// "bin/zcashd" and the like are paths, not images. Image names are always lower case.
const IMAGE =
  /(?<![\w./-])(?:docker\.io\/|ghcr\.io\/)?(?!(?:s?bin|src|build|target|release|opt|usr|local)\/)[a-z0-9][a-z0-9._-]{0,60}\/zcashd(?::[\w.-]{1,60})?(?![\w/-])/g;
const IMAGE_LINE = /\b(?:image|from|docker|podman|container|repository)\b/i;

const INTEGRATIONS: { re: RegExp; subject: string; what: string }[] = [
  { re: /\bapt(?:-get)? (?:-\S+ ){0,4}install (?:[\w.+-]+ ){0,20}zcash(?![\w-])/g, subject: "apt package zcash", what: "the zcashd package" },
  { re: /\bdownload\.z\.cash\/downloads\/zcash-[\w.-]{1,60}/g, subject: "zcashd download", what: "a zcashd binary download" },
  { re: /(?<![\w/.-])(?:\.{0,2}\/[\w./-]{0,80}\/|\.\/)?zcashd(?= +-{1,2}[a-z])/g, subject: "zcashd command", what: "the zcashd program" },
  { re: /\bExecStart=\S{0,120}\bzcashd\b/g, subject: "zcashd command", what: "a service that starts zcashd" },
  {
    re: /(?:spawn|exec|execFile|Popen|run|Command::new|command|entrypoint|cmd)["']?\s{0,3}[:=(]\s{0,3}\[?\s{0,3}["']?(?:[\w./-]{0,60}\/)?zcashd["'\s,\]]/gi,
    subject: "zcashd command",
    what: "code that starts zcashd",
  },
  {
    re: /(?<![\w-])zcash-cli(?= +(?:--?[a-z]|[$"'{]|(?:z_|get|list|send|import|dump|export|generate|validate|backup|encrypt|wallet|add|create|sign|decode|submit|estimate|verify|lock|key|set|invalidate|reconsider)\w*|stop\b|help\b|ping\b))/g,
    subject: "zcash-cli",
    what: "the zcashd command-line client",
  },
  { re: /\bzcash-fetch-params\b/g, subject: "zcash-fetch-params", what: "a zcashd setup script" },
];

const lineOf = (text: string, at: number): string =>
  text.slice(text.lastIndexOf("\n", at - 1) + 1, (text.indexOf("\n", at) + 1 || text.length + 1) - 1).slice(0, 2000);

/** Does this look like a call, rather than a word in a sentence or the name of a local function? */
function callForm(text: string, at: number, name: string, line: string): "strong" | "weak" | null {
  const before = text.slice(Math.max(0, at - 40), at);
  const after = text.slice(at + name.length, at + name.length + 4);
  if (/(?:fn|def|func|function|async)\s*$|\bname["'`]?\s*[:=]\s*["'`]$/.test(before)) return null;
  if (/zcash-cli\b/.test(line.slice(0, line.indexOf(name)))) return "strong";
  if (/method["'`]?\s{0,3}[:=,]\s{0,3}["'`]$/i.test(before)) return "strong";
  if (/\.$/.test(before) && after.startsWith("(")) return "strong";
  if (/["'`]$/.test(before) && /^["'`]/.test(after))
    return /(?:rpc|call|request|command|execute|invoke)\w{0,20}\(\s{0,3}["'`]$/i.test(before) ? "strong" : "weak";
  return null;
}

/** The function or object a method goes through: `_rpc` in `_rpc("getbalance")`, `node` in `node.getbalance()`. */
function callerOf(text: string, at: number): string | null {
  const m = /([A-Za-z_$][\w$]{0,60})(?:\(\s{0,3}["'`]|\.)$/.exec(text.slice(Math.max(0, at - 80), at));
  return m ? m[1]! : null;
}

/** Finds zcashd methods and dependencies in one text. */
export function findIntegrations(path: string, text: string, isDoc: boolean): IntegrationHit[] {
  if (COMPAT.test(text) || COMPAT.test(path)) return [];
  const out: IntegrationHit[] = [];
  const skip = (line: string) => isDoc && NEGATED.test(line);
  const hasEvidence = NODE_EVIDENCE.test(text);
  const weak: IntegrationHit[] = [];
  const zcashCallers = new Set<string>();
  const far: { caller: string; hit: IntegrationHit }[] = [];

  for (const m of text.matchAll(METHOD)) {
    const name = m[0];
    const line = lineOf(text, m.index);
    const form = callForm(text, m.index, name, line);
    if (!form || skip(line) || (isDoc && form === "weak")) continue;
    let confidence: Confidence;
    if (ZCASH_ONLY.test(name)) confidence = form === "strong" ? "high" : "low";
    else {
      if (!hasEvidence) continue;
      if (/zcash-cli\b/.test(line)) confidence = "high";
      else {
        const from = nthNewline(text, m.index, -NEAR_LINES);
        const to = nthNewline(text, m.index, NEAR_LINES);
        const caller = form === "strong" ? callerOf(text, m.index) : null;
        if (!NODE_EVIDENCE.test(text.slice(from, to))) {
          if (caller) far.push({ caller, hit: { ruleId: "ZLC008", subject: name, offset: m.index, confidence: "medium", method: RETIRED.get(name)! } });
          continue;
        }
        if (caller) zcashCallers.add(caller);
        confidence = form === "strong" ? "medium" : "low";
      }
    }
    (form === "weak" ? weak : out).push({ ruleId: "ZLC008", subject: name, offset: m.index, confidence, method: RETIRED.get(name)! });
  }
  // A long file names its node once. Calls further down that go through the same function reach the same node.
  for (const { caller, hit } of far) if (zcashCallers.has(caller)) out.push(hit);
  // Many bare names in one file are a table of methods, such as an allow list or documentation, not calls.
  if (new Set(weak.map((w) => w.subject)).size <= MAX_BARE_NAMES) out.push(...weak);

  for (const m of text.matchAll(IMAGE)) {
    const line = lineOf(text, m.index);
    if (!IMAGE_LINE.test(line) || skip(line)) continue;
    out.push({ ruleId: "ZLC009", subject: m[0], offset: m.index, confidence: "high", what: "a zcashd Docker image" });
  }
  for (const { re, subject, what } of INTEGRATIONS) {
    for (const m of text.matchAll(re)) {
      if (skip(lineOf(text, m.index))) continue;
      out.push({ ruleId: "ZLC009", subject, offset: m.index, confidence: "high", what });
    }
  }
  // lightwalletd reads a zcash.conf too, to find Zebra. Only settings for running a node mean zcashd.
  if (/(?:^|\/)zcash\.conf$/i.test(path) && NODE_SETTING.test(text))
    out.push({ ruleId: "ZLC009", subject: "zcash.conf", offset: 0, confidence: "high", what: "a zcashd config file" });
  return out;
}

function nthNewline(text: string, at: number, n: number): number {
  let i = at;
  for (let k = 0; k < Math.abs(n); k++) {
    i = n < 0 ? text.lastIndexOf("\n", i - 1) : text.indexOf("\n", i + 1);
    if (i < 0) return n < 0 ? 0 : text.length;
  }
  return i;
}
