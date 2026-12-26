// Fails if a credential is about to be published. Looks at every file git tracks or would add. Prints places, never values.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { findSecrets } from "../packages/core/src/secrets.ts";

const PATTERNS: [string, RegExp][] = [
  ["private key block", /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,})/],
  ["AWS key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ["Supabase secret key", /\bsb_secret_[A-Za-z0-9_-]{20,}/],
  ["Resend key", /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/],
  ["npm token", /\bnpm_[A-Za-z0-9]{36}\b/],
  ["JSON web token", /\beyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/],
  ["database address with a password", /postgres(?:ql)?:\/\/[^:\s/]+:(?!postgres@|<|\[|PASSWORD|password)[^@\s]{6,}@/],
];
/** Public test vectors, and tests that build fake keys on purpose. */
const KNOWN = /^(?:packages\/core\/test\/|fixtures\/|scripts\/make-fixtures\.ts$|packages\/[a-z]+\/dist\/)/;

const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" }).split("\0").filter(Boolean);
let bad = 0;
for (const f of new Set(files)) {
  let text: string;
  try {
    if (!statSync(f).isFile() || statSync(f).size > 3_000_000) continue;
    text = readFileSync(f, "utf8");
  } catch {
    continue; // deleted but still tracked
  }
  const at = (i: number) => `${f}:${text.slice(0, i).split("\n").length}`;
  const report = (what: string, i: number) => {
    bad++;
    console.error(`${at(i)}: possible ${what}`);
  };
  for (const [what, re] of PATTERNS) {
    const m = re.exec(text);
    if (m) report(what, m.index);
  }
  if (!KNOWN.test(f)) for (const s of findSecrets(text)) report(s.type, s.start);
  if (/(?:^|\/)\.env(?!\.example$)/.test(f)) report("environment file", 0);
}
console.log(bad ? `${bad} possible secrets found.` : `No secrets found in ${files.length} files.`);
process.exitCode = bad ? 1 : 0;
