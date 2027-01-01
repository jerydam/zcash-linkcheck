// Packs the command-line tool, installs it in an empty folder and runs it, as a user of npm would.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "zlc-pack-"));
const run = (cmd: string, args: string[], cwd = dir) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
try {
  run("pnpm", ["--dir", "packages/cli", "pack", "--pack-destination", dir], process.cwd());
  const tarball = readdirSync(dir).find((f) => f.endsWith(".tgz"))!;
  writeFileSync(join(dir, "package.json"), '{"private":true}');
  run("npm", ["install", "--omit=optional", "--no-audit", "--no-fund", "--ignore-scripts", `./${tarball}`]);
  const out = run(join(dir, "node_modules/.bin/zcash-linkcheck"), ["rules"]);
  if (!out.includes("ZLC001")) throw new Error("the installed tool did not list its rules");
  console.log("The packed tool installs and runs.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
