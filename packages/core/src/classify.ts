import type { Document, Surface, Via } from "./types.ts";

/*
 * Each pattern runs on a short, bounded string (a path, or a window of at most a few hundred characters).
 */
const FIXTURE_DIR =
  /(?:^|[/_.-])(?:tests?|__tests__|testing|testdata|test[-_]?data|test[-_]vectors?|vectors?|specs?|fixtures?|mocks?|__mocks__|snapshots?|__snapshots__|e2e|qa|regtest|emulators?|previews?|baseline)(?:[/_.-]|$)/i;
/** Names such as androidTest/, WalletTests/ and AddressTest.kt, which have no separator before "Test". */
const FIXTURE_CAMEL = /(?:^|\/)\w*[a-z0-9](?:Tests?|Fixtures?|Mocks?|Previews?)(?:\/|\.\w+$)|(?:^|\/)(?:Tests?|Mock|Fake)[A-Z]\w*\.\w+$/;
/** Pictures of an app show whatever was on screen. Nobody is asked to scan them. */
const SCREENSHOT = /screen[-_]?shots?|screen[-_]?caps?/i;
const HISTORY_PATH =
  /(?:^|\/)(?:changelogs?|changes|history|news|release[-_]?notes?|releases?|archives?|archived|deprecated|old|legacy|blog|posts?|press|\d{4}\/\d{2})(?:[/.]|$)/i;
const DOC_PATH =
  /(?:^|\/)(?:docs?|documentation|references?|spec|specification|wiki|learn|guides?|tutorials?|examples?|samples?|book|zips?|rfcs?|faq|api)(?:[/.]|$)|\/zip-\d+/i;
const EXPLORER_PATH = /\/(?:address(?:es)?|tx|transactions?|blocks?|accounts?|ua)(?:\/|$)/i;
const DOC_FILE = /\.(?:md|mdx|rst|txt|adoc|org|tex|ipynb)$/i;
const PAY_PATH = /(?:donat|support|sponsor|contribut|checkout|payment|\/pay(?:\/|$|\.)|\/tips?(?:\/|$|\.)|funding|give(?:\/|$|\.))/i;

const ASK =
  /\b(?:donat\w*|tip (?:us|me|jar)|tips? (?:are )?(?:welcome|appreciated)|support (?:us|me|this|the|our|my)|sponsor|buy (?:me|us) a|contribut\w* (?:to|via|zec|with)|send (?:zec|zcash|your|us|me)|pay (?:with|us|to|via|in)|checkout|fund (?:us|this|the|our))\b/i;
const WEAK_ASK = /\b(?:(?:zec|zcash|shielded|unified|payment|wallet|receiving) address|pay|payments?|send to|scan (?:to|with|this)|copy address)\b/i;
const SAMPLE = /\b(?:e\.g\.|example|sample|for instance|looks? like|such as|starts? with|placeholder|dummy|format|test vector|encoded as)\b/i;
export const TESTNET_CONTEXT = /\b(?:testnet|faucet|taz|regtest|test network|staging|devnet)\b/i;

const COMMENT = /^\s*(?:\/\/|\/\*|\*|#(?!!|\[|include|define)|--|;|<!--|"""|''')/;

export interface Place {
  doc: Document;
  via: Via;
  /** Text around the match, at most a few hundred characters each side. */
  context: string;
  /** The whole line, for source files. */
  line: string;
  /** True when the match sits after `#[cfg(test)]` or in a similar inline test block. */
  inTestBlock?: boolean;
}

function webPath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/** Decides what kind of place a match sits in. Order matters: an explicit request for money wins over the page type. */
export function classify(p: Place): Surface {
  const asks = ASK.test(p.context) && !SAMPLE.test(p.context);
  if (p.doc.kind === "web") {
    const path = webPath(p.doc.path);
    if (/test[-_]?vectors?/i.test(path)) return "test_fixture";
    if (EXPLORER_PATH.test(path)) return "documentation";
    if (asks) return "live_payment";
    if (HISTORY_PATH.test(path)) return "history";
    if (DOC_PATH.test(path)) return "documentation";
    if (PAY_PATH.test(path)) return "live_payment";
    if (SAMPLE.test(p.context)) return "documentation";
    if (p.via === "qr" || p.via === "uri") return "live_payment";
    return WEAK_ASK.test(p.context) ? "live_payment" : "documentation";
  }
  const path = p.doc.path;
  if (p.inTestBlock || FIXTURE_DIR.test(path) || FIXTURE_CAMEL.test(path)) return "test_fixture";
  if (p.via === "qr" && SCREENSHOT.test(path)) return "documentation";
  if (HISTORY_PATH.test(path)) return "history";
  if (asks) return "live_payment";
  if (DOC_FILE.test(path) || /^readme/i.test(path.split("/").pop() ?? "")) return "documentation";
  if (DOC_PATH.test(path)) return "documentation";
  if (p.doc.format === "html") return p.via === "qr" || p.via === "uri" || WEAK_ASK.test(p.context) ? "live_payment" : "documentation";
  if (COMMENT.test(p.line)) return "documentation";
  return "production_code";
}

export const HIDDEN_SURFACES: ReadonlySet<Surface> = new Set(["test_fixture", "history"]);
