// Drafts one private message per project from `batch` results. Nothing is sent. Usage: node scripts/owner-notes.ts <batch-folder> [out-folder]
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Finding, FUNDS_SAFE, type Location, type Report } from "../packages/core/src/index.ts";

const MAX_ITEMS = 4;
/** The proposed Sapling pause is worth a sentence only before its date. */
const PAUSE = "2027-01-12";
const SHOWN = new Set<Location["surface"]>(["live_payment", "production_code"]);

const shown = (f: Finding): Location[] => f.locations.filter((l) => SHOWN.has(l.surface));
const isLive = (f: Finding): boolean => f.locations.some((l) => l.surface === "live_payment");
const place = (l: Location): string => `${l.path}${l.line ? `, line ${l.line}` : ""}`;

export function draft(r: Report, today: string): { rank: number; text: string } | null {
  const serious = r.findings.filter((f) => (f.severity === "error" || f.severity === "critical") && shown(f).length);
  if (!serious.length) return null;
  const secret = serious.some((f) => f.ruleId === "ZLC012");
  const items = serious.filter((f) => f.ruleId !== "ZLC012").sort((a, b) => Number(isLive(b)) - Number(isLive(a)));
  const live = items.some(isLive);
  const old = items.some((f) => f.ruleId === "ZLC001");
  const about = live ? "a Zcash payment problem" : items.length ? "Zcash code that stopped working" : "something that should be private";
  const lines = items.slice(0, MAX_ITEMS).map((f) => {
    const at = shown(f);
    const more = at.length > 1 ? ` (and ${at.length - 1} more)` : "";
    return `- ${f.title}\n  Found: ${f.subject}\n  Where: ${place(at[0]!)}${more}\n  Fix: ${f.fix.replace(FUNDS_SAFE, "").trim()}`;
  });
  const text = [
    `To: (private contact for ${r.target})`,
    `Subject: ${about[0]!.toUpperCase()}${about.slice(1)} on ${r.target}`,
    "",
    "Hi,",
    "",
    live
      ? "People trying to pay you in Zcash may not be getting through. A network upgrade changed which addresses work, and nothing on your page would have told you."
      : items.length
        ? "Part of your Zcash code relies on software that has been retired, so it may fail the next time it runs."
        : "Your project seems to show a Zcash key in public.",
    ...(lines.length ? ["", ...lines] : []),
    ...(items.length > MAX_ITEMS ? [`- and ${items.length - MAX_ITEMS} more, which I can send you`] : []),
    ...(secret ? ["", "There also seems to be a Zcash key or seed phrase in public. I haven't copied it, and I can tell you where it is."] : []),
    ...(old ? ["", "Money already received at the old address is not lost."] : []),
    ...(old && today < PAUSE
      ? [
          "There is also a proposal to pause transfers out of that older pool from 12 January. It isn't decided, but if you still hold funds there, moving them before then is the safe choice.",
        ]
      : []),
    "",
    "I found this with zcash-linkcheck, a free open-source checker I maintain: https://github.com/jerydam/zcash-linkcheck",
    "If I've read it wrong, please tell me and I'll correct the tool. If you do fix it, a one-line reply would help me. I won't name your project without asking.",
    "",
    "I'll never ask for a seed phrase or key, and nobody who offers to help should.",
    "",
    "Thanks,",
    "(your name)",
    "",
  ].join("\n");
  return { rank: live ? 0 : secret ? 1 : 2, text };
}

if (import.meta.main) {
  const [from, to = join(from ?? "", "notes")] = process.argv.slice(2);
  if (!from) throw new Error("name the folder that `batch --out` wrote");
  mkdirSync(to, { recursive: true });
  const notes = readdirSync(from)
    .filter((f) => f.endsWith(".json") && f !== "summary.json")
    .flatMap((f) => {
      const n = draft(JSON.parse(readFileSync(join(from, f), "utf8")) as Report, new Date().toISOString().slice(0, 10));
      return n ? [{ ...n, file: f.replace(/\.json$/, ".txt") }] : [];
    })
    .sort((a, b) => a.rank - b.rank || a.file.localeCompare(b.file));
  notes.forEach((n, i) => writeFileSync(join(to, `${String(i + 1).padStart(2, "0")}-${n.file}`), n.text));
  console.log(`Wrote ${notes.length} drafts to ${to}, payment pages first. Check each finding yourself before you send anything.`);
}
