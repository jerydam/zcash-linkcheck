import { type RpcMethod, RPC_METHODS } from "./registry.ts";
import { findBadArguments } from "./rpc-args.ts";
import type { Confidence, Severity } from "./types.ts";

export interface IntegrationHit {
  ruleId: "ZLC008" | "ZLC009" | "ZLC014";
  subject: string;
  offset: number;
  confidence: Confidence;
  method?: RpcMethod;
  what?: string;
  /** Separates findings with the same subject. */
  key?: string;
  detail?: string;
  fix?: string;
  severity?: Severity;
}

interface Retired {
  methods: Map<string, RpcMethod>;
  pattern: RegExp;
}
const compiled = new WeakMap<readonly RpcMethod[], Retired>();
/** The methods nothing serves any more, with one pattern that finds them all. */
function retired(all: readonly RpcMethod[]): Retired {
  let r = compiled.get(all);
  if (!r) {
    const methods = new Map(all.filter((m) => !m.registered).map((m) => [m.name, m]));
    const names = [...methods.keys()].sort((a, b) => b.length - a.length);
    // Without any name the pattern must match nothing, not everything.
    r = { methods, pattern: names.length ? new RegExp(`(?<![A-Za-z0-9_])(?:${names.join("|")})(?![A-Za-z0-9_])`, "g") : /(?!)/g };
    compiled.set(all, r);
  }
  return r;
}
/** Names only Zcash ever used. All others also exist in Bitcoin and need more evidence. */
const ZCASH_ONLY = /^(?:z_|zc)/;
const NODE_EVIDENCE = /zcashd|zcash-cli|zcash\.conf|\.zcash\b|zcash[\w -]{0,20}rpc|rpc[\w -]{0,20}zcash|zec[_-]?rpc|\b1?8232\b/i;
/** The same for calls to a node that may have moved to Zebra already. */
const ZCASH_NODE = new RegExp(`${NODE_EVIDENCE.source}|\\bzebrad?\\b|\\bzallet\\b|\\bzakura\\b`, "i");
const NEAR_LINES = 60;
const MAX_BARE_NAMES = 6;
const NODE_SETTING =
  /^\s*(?:daemon|server|gen|genproclimit|equihashsolver|txindex|insightexplorer|experimentalfeatures|lightwalletd|addnode|connect|listen|maxconnections|datadir|walletbackup|exportdir|allowdeprecated|i-am-aware[\w-]*|mineraddress|regtest|rest|zmqpub\w+|(?:block|wallet|txexpiry|alert)notify)\s*=/im;
/** zcash.conf itself and the names templates give it, such as zcash.conf.j2 or zcashd-mainnet.conf.example. */
const NODE_CONF = /(?:^|\/)zcashd?(?:[-_.]\w{1,20})?\.conf(?:\.(?:template|tmpl|tpl|j2|jinja2?|erb|ejs|hbs|in|dist|default|example|sample))?$/i;

interface Hook {
  what: string;
  fix: string;
}
const INDEXER = "Zebra's indexer gRPC service (set indexer_listen_addr in zebrad.toml)";
const HOOKS: Record<string, Hook> = {
  zmqpubhashblock: {
    what: "zcashd's ZMQ block messages",
    fix: `Zebra has no ZMQ. Use the ChainTipChange stream of ${INDEXER}, or block_notify_command in zebrad.toml.`,
  },
  zmqpubrawblock: { what: "zcashd's ZMQ block messages", fix: `Zebra has no ZMQ. Use the NonFinalizedStateChange stream of ${INDEXER}.` },
  zmqpubhashtx: { what: "zcashd's ZMQ transaction messages", fix: `Zebra has no ZMQ. Use the MempoolChange stream of ${INDEXER}.` },
  zmqpubrawtx: {
    what: "zcashd's ZMQ transaction messages",
    fix: `Zebra has no ZMQ. Use the MempoolChange stream of ${INDEXER}, and getrawtransaction for the contents.`,
  },
  blocknotify: {
    what: "zcashd's block hook",
    fix: "Use block_notify_command in the [notify] section of zebrad.toml. It also replaces %s with the block hash, and runs only once the node has caught up.",
  },
  walletnotify: {
    what: "zcashd's wallet hook",
    fix: "Zallet accepts notify in the [external] section of its config, but doesn't run it yet. Ask the wallet for new payments on a timer until it does.",
  },
  txexpirynotify: {
    what: "zcashd's expiry hook",
    fix: `Nothing replaces it. The MempoolChange stream of ${INDEXER} reports expired transactions as invalidated.`,
  },
  alertnotify: { what: "zcashd's alert hook", fix: "Remove it. Zcash no longer sends alerts." },
};
const HOOK = new RegExp(`(?<![\\w])(-{0,2})(${Object.keys(HOOKS).join("|")})(?=\\s{0,3}=)`, "g");
const REST = /\/rest\/(?:tx\/|block\/|headers\/|getutxos\b|chaininfo\.json|mempool\/(?:info|contents)\.json)/g;
const OTHER_COIN = /bitcoind?\b|litecoind?\b|dogecoind?\b|\bdashd?\b/i;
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

/** The line around a position. Of a very long line, such as minified code, only the part close by. */
function lineOf(text: string, at: number): string {
  const before = text.slice(Math.max(0, at - 1000), at);
  const after = text.slice(at, at + 1000);
  const end = after.indexOf("\n");
  return before.slice(before.lastIndexOf("\n") + 1) + (end < 0 ? after : after.slice(0, end));
}

/**
 * Tells whether a pattern matches within NEAR_LINES of a position. Lines and matches are looked up once per text, because
 * reading the surroundings again for every match would let one long line keep the scanner busy for minutes.
 */
function nearby(text: string): (re: RegExp, at: number) => boolean {
  let breaks: number[] | undefined;
  const known = new Map<RegExp, number[]>();
  /** How many entries of a sorted list are below a value. */
  const below = (list: number[], value: number): number => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]! < value) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return (re, at) => {
    breaks ??= Array.from(text.matchAll(/\n/g), (m) => m.index);
    let lines = known.get(re);
    if (!lines) {
      lines = Array.from(text.matchAll(new RegExp(re.source, `${re.flags}g`)), (m) => below(breaks!, m.index));
      known.set(re, lines);
    }
    const line = below(breaks, at);
    return (lines[below(lines, line - NEAR_LINES + 1)] ?? Infinity) < line + NEAR_LINES;
  };
}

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
export function findIntegrations(path: string, text: string, isDoc: boolean, methods: readonly RpcMethod[] = RPC_METHODS): IntegrationHit[] {
  if (COMPAT.test(text) || COMPAT.test(path)) return [];
  const out: IntegrationHit[] = [];
  const skip = (line: string) => isDoc && NEGATED.test(line);
  const hasEvidence = NODE_EVIDENCE.test(text);
  const weak: IntegrationHit[] = [];
  const zcashCallers = new Set<string>();
  const far: { caller: string; hit: IntegrationHit }[] = [];

  const { methods: RETIRED, pattern } = retired(methods);
  const near = nearby(text);

  for (const m of text.matchAll(pattern)) {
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
        const caller = form === "strong" ? callerOf(text, m.index) : null;
        if (!near(NODE_EVIDENCE, m.index)) {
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
  const isConf = NODE_CONF.test(path);
  if (isConf && NODE_SETTING.test(text)) out.push({ ruleId: "ZLC009", subject: "zcash.conf", offset: 0, confidence: "high", what: "a zcashd config file" });
  for (const m of text.matchAll(HOOK)) {
    const line = lineOf(text, m.index);
    const name = m[2]!;
    // In a config file the setting starts its line; "#blocknotify=" is switched off. Elsewhere only the flag form counts.
    if (isConf ? !/^\s*$/.test(line.slice(0, line.indexOf(name))) : !m[1] || OTHER_COIN.test(line) || !near(NODE_EVIDENCE, m.index)) continue;
    if (skip(line)) continue;
    out.push({ ruleId: "ZLC009", subject: name, offset: m.index + m[1]!.length, confidence: isConf ? "high" : "medium", ...HOOKS[name]! });
  }
  for (const m of text.matchAll(REST)) {
    const line = lineOf(text, m.index);
    if (skip(line) || OTHER_COIN.test(line) || !near(ZCASH_NODE, m.index)) continue;
    out.push({
      ruleId: "ZLC009",
      subject: "/rest/",
      offset: m.index,
      confidence: "medium",
      what: "zcashd's REST interface",
      fix: "Zebra has no REST interface. Ask for the same data over JSON-RPC, for example with getblock, getrawtransaction or getblockchaininfo.",
    });
  }
  for (const a of findBadArguments(text, (at) => near(ZCASH_NODE, at))) {
    if (skip(lineOf(text, a.offset))) continue;
    const sure = a.problem !== "no-policy";
    // Leaving the policy out is right for a private payment. It only deserves a note in code that still expects zcashd.
    if (!sure && (/zallet/i.test(text) || !near(NODE_EVIDENCE, a.offset))) continue;
    out.push({
      ruleId: "ZLC014",
      subject: a.method,
      key: `${a.method}:${a.problem}`,
      offset: a.offset,
      confidence: a.method === "z_sendmany" && sure ? "high" : "medium",
      severity: sure ? "error" : "notice",
      detail: a.detail,
      fix: a.fix,
    });
  }
  return out;
}
