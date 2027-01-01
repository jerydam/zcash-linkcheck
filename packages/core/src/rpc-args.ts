/** Finds calls whose arguments Zebra or Zallet reject, although zcashd accepted them. Only literal values are judged. */

export interface ArgumentHit {
  method: "getblock" | "z_sendmany";
  problem: "boolean-verbosity" | "fee" | "legacy-policy" | "no-policy";
  offset: number;
  detail: string;
  fix: string;
}

const METHOD = /(?<![A-Za-z0-9_])(?:getblock|z_sendmany)(?![A-Za-z0-9_])/g;
/** Longest argument list we read. Longer ones are not judged. */
const MAX = 2000;
const CLOSES: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const SPREAD = /^(?:\.\.\.|\*)/;

/**
 * Splits the list that starts just after an opening bracket into its top-level parts.
 * Returns null if it has no end within reach, because half a list proves nothing.
 */
export function splitArguments(text: string, from: number, close: string): string[] | null {
  const parts: string[] = [];
  const open: string[] = [];
  let quote = "";
  let start = from;
  const end = Math.min(text.length, from + MAX);
  for (let i = from; i < end; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c in CLOSES) open.push(CLOSES[c]!);
    else if (open.length ? c === open[open.length - 1] : c === close) {
      if (open.length) open.pop();
      else {
        const last = text.slice(start, i).trim();
        if (last || parts.length) parts.push(last);
        // A trailing comma adds nothing.
        if (parts.at(-1) === "") parts.pop();
        return parts;
      }
    } else if (c === "," && !open.length) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  return null;
}

/** Splits the rest of a shell command into words. A continued line counts as the same command. */
function shellWords(text: string, from: number): string[] {
  const words: string[] = [];
  let word = "";
  let quote = "";
  let any = false;
  const end = Math.min(text.length, from + MAX);
  const push = () => {
    if (any) words.push(word);
    word = "";
    any = false;
  };
  for (let i = from; i < end; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === quote) quote = "";
      else word += c;
    } else if (c === "\\") {
      if (text[i + 1] === "\n") i++;
      else word += text[++i] ?? "";
    } else if (c === '"' || c === "'") {
      quote = c;
      any = true;
    } else if (/[\n;|&)`<>]/.test(c)) break;
    else if (c === " " || c === "\t") push();
    else {
      word += c;
      any = true;
    }
  }
  if (quote) return [];
  push();
  return words;
}

/** The list a variable was given shortly before the call. Null if there is none, or if it may have changed since. */
function assignedList(text: string, at: number, name: string): string[] | null {
  const from = Math.max(0, at - MAX);
  const before = text.slice(from, at);
  const assign = new RegExp(`(?<![\\w$.])${name.replace(/\$/g, "\\$&")}(?:\\s{0,3}:\\s{0,3}[\\w<>[\\], ]{1,40})?\\s{0,3}:?=\\s{0,3}\\[`, "g");
  const last = [...before.matchAll(assign)].at(-1);
  if (!last) return null;
  const start = last.index + last[0].length;
  // Any other use of the variable, such as params.push(fee), may change the list.
  const list = splitArguments(text, from + start, "]");
  const uses = before.slice(start).match(new RegExp(`(?<![\\w$.])${name.replace(/\$/g, "\\$&")}\\s{0,3}(?:\\.|\\[|\\+?=)`));
  return uses ? null : list;
}
const PARAMS =
  /^\s{0,40},\s{0,40}(?:["'`]?[\w-]{1,20}["'`]?\s{0,3}[:=]\s{0,3}["'`]?[\w.-]{1,40}["'`]?\s{0,3},\s{0,40})?["'`]?params["'`]?\s{0,3}[:=]\s{0,3}(\[|[A-Za-z_$][\w$]{0,60})/;
const IDENTIFIER = /^[A-Za-z_$][\w$]{0,60}$/;

/** The arguments of a call, or null if this is not a call or they can't be read. */
function argumentsAt(text: string, at: number, name: string): string[] | null {
  const end = at + name.length;
  const before = text.slice(Math.max(0, at - 200), at);
  const shell = /(?:zcash-cli|zallet(?:\s+-{1,2}\S+){0,6}\s+rpc)(?:\s+-{1,2}\S+){0,6}\s+$/.exec(before);
  if (shell) return /\s/.test(text[end] ?? "") ? shellWords(text, end) : null;
  // node.getblock(hash, true)
  if (/\.$/.test(before) && text[end] === "(") return splitArguments(text, end + 1, ")");
  if (!/["'`]$/.test(before) || !/["'`]/.test(text[end] ?? "")) return null;
  const rest = text.slice(end + 1, end + 160);
  // {"method": "getblock", "params": [hash, true]}
  if (/method["'`]?\s{0,3}[:=]\s{0,3}["'`]$/i.test(before)) {
    // At most one other member, such as an id, may stand between the two.
    const params = PARAMS.exec(rest);
    if (!params) return null;
    return params[1] === "[" ? splitArguments(text, end + 1 + params[0].length, "]") : assignedList(text, at, params[1]!);
  }
  // rpc("getblock", [hash, true]) and rpc("getblock", hash, true)
  if (!/[\w$\])]\s{0,2}\(\s{0,40}["'`]$/.test(before)) return null;
  const comma = /^\s{0,40},\s{0,40}/.exec(rest);
  if (!comma) return null;
  const first = end + 1 + comma[0].length;
  if (text[first] === "[") return splitArguments(text, first + 1, "]");
  const args = splitArguments(text, first, ")");
  // rpc("getblock", params), with the list built just above
  return (args?.[0] && IDENTIFIER.test(args[0]) && assignedList(text, at, args[0])) || args;
}

const unquote = (s: string): string => s.replace(/^(["'`])(.*)\1$/s, "$2");

/** `isZcash` says whether a method that Bitcoin has too is called on a Zcash node here. */
export function findBadArguments(text: string, isZcash: (at: number) => boolean): ArgumentHit[] {
  const out: ArgumentHit[] = [];
  for (const m of text.matchAll(METHOD)) {
    const args = argumentsAt(text, m.index, m[0]);
    if (!args) continue;
    if (m[0] === "getblock") {
      const value = args[1];
      if (!value || args.slice(0, 2).some((a) => SPREAD.test(a)) || !/^(?:true|false)$/i.test(value) || !isZcash(m.index)) continue;
      const number = /^true$/i.test(value) ? 1 : 0;
      out.push({
        method: "getblock",
        problem: "boolean-verbosity",
        offset: m.index,
        detail: `It passes ${value} as the detail level. Zebra accepts only a number there and rejects the call.`,
        fix: `Pass ${number} instead of ${value}. It means the same: ${number ? "a JSON object" : "the raw block as hex"}.`,
      });
      continue;
    }
    if (args.length < 2 || args.slice(0, 5).some((a) => SPREAD.test(a))) continue;
    const fee = args[3] === undefined ? "" : unquote(args[3]);
    const policy = args[4] === undefined ? "" : unquote(args[4]);
    const hit = (problem: ArgumentHit["problem"], detail: string, fix: string) => out.push({ method: "z_sendmany", problem, offset: m.index, detail, fix });
    if (/^\d+(?:\.\d*)?(?:e-?\d+)?$/i.test(fee) || /^\.\d+$/.test(fee))
      hit("fee", `It sets the fee to ${fee}. Zallet always works out the fee itself and rejects any other value than null.`, "Pass null as the fee.");
    if (policy === "LegacyCompat")
      hit(
        "legacy-policy",
        'It uses the privacy policy "LegacyCompat", which Zallet rejects.',
        "Name the policy the payment needs, such as AllowRevealedRecipients to pay a transparent address. Choose the strictest one that works.",
      );
    else if (args.length < 5)
      hit(
        "no-policy",
        "It names no privacy policy. Zallet then uses FullPrivacy and refuses any payment that would reveal something, such as one to or from a transparent address. zcashd was more lenient.",
        "If this payment touches a transparent address or moves between pools, name the policy it needs as the fifth argument. Otherwise nothing has to change.",
      );
  }
  return out;
}
