// Runs every check that CI runs. Independent ones run side by side. Usage: pnpm check
import { spawn } from "node:child_process";

interface Step {
  name: string;
  args: string[];
}
const pnpm = (name: string, ...args: string[]): Step => ({ name, args: ["pnpm", ...args] });

function run(s: Step): Promise<boolean> {
  const started = Date.now();
  return new Promise((resolve) => {
    let out = "";
    const p = spawn(s.args[0]!, s.args.slice(1), { stdio: ["ignore", "pipe", "pipe"] });
    p.stdout.on("data", (d: Buffer) => (out += d.toString()));
    p.stderr.on("data", (d: Buffer) => (out += d.toString()));
    p.on("close", (code) => {
      console.log(`${code === 0 ? "ok  " : "FAIL"} ${s.name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
      if (code !== 0) console.log(out.trim());
      resolve(code === 0);
    });
  });
}

const together = [
  pnpm("format", "format:check"),
  pnpm("lint", "lint"),
  pnpm("types", "typecheck"),
  pnpm("secrets", "secrets"),
  pnpm("dependency audit", "audit", "--prod", "--audit-level", "high"),
];
const ok = [...(await Promise.all(together.map(run)))];
// These use most of the machine, so they run one after another.
for (const s of [
  pnpm("unit and security tests", "test"),
  pnpm("build", "build"),
  pnpm("packed tool installs and runs", "test:pack"),
  { name: "Action bundle is up to date", args: ["git", "diff", "--exit-code", "--stat", "--", "packages/action/dist"] },
  pnpm("end-to-end tests", "test:e2e"),
])
  ok.push(await run(s));
const failed = ok.filter((x) => !x).length;
console.log(failed ? `${failed} checks failed.` : "All checks passed.");
process.exitCode = failed ? 1 : 0;
