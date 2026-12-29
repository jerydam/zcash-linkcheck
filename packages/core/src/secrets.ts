import { bech32, bech32m, createBase58check } from "@scure/base";
import { validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { sha256 } from "@noble/hashes/sha2.js";

export interface SecretMatch {
  type: string;
  start: number;
  end: number;
  /** These formats are shared with other coins, so they need nearby evidence of Zcash. */
  shared: boolean;
}

const b58 = createBase58check(sha256);
const HRP_TYPES: Record<string, string> = {
  "secret-extended-key-main": "Sapling spending key",
  "secret-extended-key-test": "Sapling spending key (testnet)",
  zxviews: "Sapling viewing key",
  zxviewtestsapling: "Sapling viewing key (testnet)",
  zivks: "Sapling incoming viewing key",
  zivktestsapling: "Sapling incoming viewing key (testnet)",
  uview: "unified full viewing key",
  uviewtest: "unified full viewing key (testnet)",
  uivk: "unified incoming viewing key",
  uivktest: "unified incoming viewing key (testnet)",
  uvf: "unified full viewing key",
  uvftest: "unified full viewing key (testnet)",
  uvi: "unified incoming viewing key",
  uvitest: "unified incoming viewing key (testnet)",
};
const BECH_KEY =
  /(?:secret-extended-key-(?:main|test)|zxviews|zxviewtestsapling|zivks|zivktestsapling|uviewtest|uview|uivktest|uivk|uvftest|uvf|uvitest|uvi)1[a-z0-9]{40,2000}/gi;
const B58_TOKEN = /[1-9A-HJ-NP-Za-km-z]{50,60}/g;
const WORDS = new Set(wordlist);
const PHRASE_LENGTHS = [24, 21, 18, 15, 12];

const isAlnum = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9]/.test(c);

function bechType(token: string): string | null {
  const lower = token.toLowerCase();
  const hrp = lower.slice(0, lower.lastIndexOf("1"));
  const type = HRP_TYPES[hrp];
  if (!type) return null;
  const codec = hrp.startsWith("u") ? bech32m : bech32;
  return codec.decodeUnsafe(lower as `${string}1${string}`, false) ? type : null;
}

function base58Type(token: string): { type: string; shared: boolean } | null {
  let p: Uint8Array;
  try {
    p = b58.decode(token);
  } catch {
    return null;
  }
  const [a, b, c] = p;
  if (p.length === 34 && a === 0xab && b === 0x36) return { type: "Sprout spending key", shared: false };
  if (p.length === 34 && a === 0xac && b === 0x08) return { type: "Sprout spending key (testnet)", shared: false };
  if (p.length === 67 && a === 0xa8 && b === 0xab && c === 0xd3) return { type: "Sprout viewing key", shared: false };
  if ((p.length === 33 || (p.length === 34 && p[33] === 1)) && a === 0x80) return { type: "transparent private key", shared: true };
  return null;
}

function seedPhrases(text: string): SecretMatch[] {
  const out: SecretMatch[] = [];
  let run: { w: string; start: number; end: number }[] = [];
  const flush = () => {
    for (let i = 0; i + 12 <= run.length;) {
      let step = 1;
      for (const n of PHRASE_LENGTHS) {
        const slice = run.slice(i, i + n);
        if (slice.length < n) continue;
        const words = slice.map((x) => x.w);
        // Public examples such as "abandon abandon ... about" repeat words; real phrases hardly ever do.
        if (new Set(words).size < n * 0.8 || !validateMnemonic(words.join(" "), wordlist)) continue;
        out.push({ type: `${n}-word seed phrase`, start: slice[0]!.start, end: slice[n - 1]!.end, shared: true });
        step = n;
        break;
      }
      i += step;
    }
    run = [];
  };
  const re = /[A-Za-z]{3,8}/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const w = m[0].toLowerCase();
    // Indentation doesn't count towards the distance: long phrases are often split over several lines of code.
    const gap = text.slice(last, Math.min(m.index, last + 200)).replace(/\s+/g, " ");
    // Words may be split by spaces, commas, quotes, numbering or line breaks, but not by other words.
    if (run.length && (gap.length > 12 || !/^[\s,"'`.)\]:;|+\d-]+$/.test(gap))) flush();
    if (WORDS.has(w)) run.push({ w, start: m.index, end: re.lastIndex });
    else flush();
    last = re.lastIndex;
  }
  flush();
  return out;
}

/** Finds keys and seed phrases. Callers must never output the matched text. */
export function findSecrets(text: string): SecretMatch[] {
  const out: SecretMatch[] = [];
  for (const m of text.matchAll(BECH_KEY)) {
    if (isAlnum(text[m.index - 1])) continue;
    const type = bechType(m[0]);
    if (type) out.push({ type, start: m.index, end: m.index + m[0].length, shared: false });
  }
  for (const m of text.matchAll(B58_TOKEN)) {
    if (isAlnum(text[m.index - 1]) || isAlnum(text[m.index + m[0].length])) continue;
    const hit = base58Type(m[0]);
    if (hit) out.push({ ...hit, start: m.index, end: m.index + m[0].length });
  }
  for (const m of text.matchAll(/ZiV[Kt][1-9A-HJ-NP-Za-km-z]{88,96}/g)) {
    const hit = base58Type(m[0]);
    if (hit) out.push({ ...hit, start: m.index, end: m.index + m[0].length });
  }
  return [...out, ...seedPhrases(text)].sort((a, b) => a.start - b.start);
}

const LOOKALIKES: [RegExp, string][] = [
  [/(?:secret-extended-key-|zxview|zivk|uview|uivk|uvf|uvi)[a-z]{0,12}1[a-z0-9]{12,}/gi, "possible key"],
  [/\b[5KL][1-9A-HJ-NP-Za-km-z]{50,51}\b/g, "possible private key"],
];

/**
 * Finds everything that must be hidden, in order and without overlaps. Includes anything that merely looks like a key,
 * checksum or not, because a cut-off or mistyped key still gives most of it away.
 */
function hiddenParts(text: string): { type: string; start: number; end: number }[] {
  const all: { type: string; start: number; end: number }[] = findSecrets(text);
  for (const [re, type] of LOOKALIKES) for (const m of text.matchAll(re)) all.push({ type, start: m.index, end: m.index + m[0].length });
  const out: { type: string; start: number; end: number }[] = [];
  for (const s of all.sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && s.start < last.end) last.end = Math.max(last.end, s.end);
    else out.push({ type: s.type, start: s.start, end: s.end });
  }
  return out;
}

/**
 * Prepares a text for safe excerpts. Secrets are found in the whole text first: a key that is cut in half can no longer
 * be recognised, so an excerpt must never be cut before this.
 */
export function redactor(text: string): (from?: number, to?: number) => string {
  const parts = hiddenParts(text);
  return (from = 0, to = text.length) => {
    let out = "";
    let at = from;
    for (const s of parts) {
      if (s.end <= from) continue;
      if (s.start >= to) break;
      out += `${text.slice(at, Math.max(at, s.start))}[redacted: ${s.type}]`;
      at = s.end;
    }
    return out + text.slice(at, Math.max(at, to));
  };
}

/** Replaces every secret with a label. */
export const redact = (text: string): string => redactor(text)();
