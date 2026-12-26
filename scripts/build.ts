// Bundles the command-line tool and the Action into single files. Run: pnpm build:bundles
import { chmodSync, copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, type BuildOptions, type Metafile } from "esbuild";

const common: BuildOptions = {
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  // Only loaded for pages that need JavaScript, and too large to bundle.
  external: ["playwright-core"],
  legalComments: "eof",
  metafile: true,
  logLevel: "warning",
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
};
/** Writes the licences of everything inside a bundle next to it, as those licences ask. */
function licences(meta: Metafile, file: string): void {
  const dirs = new Set(Object.keys(meta.inputs).flatMap((p) => /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(p)?.[1] ?? []));
  const parts = [...dirs].map((dir) => {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name: string; version: string; license?: string };
    const text = readdirSync(dir).find((f) => /^(?:licen[cs]e|copying)/i.test(f));
    const body = text ? readFileSync(join(dir, text), "utf8").trim() : `Licence: ${pkg.license ?? "unknown"} (the package has no licence file)`;
    return `${pkg.name} ${pkg.version} (${pkg.license ?? "see below"})\n\n${body}`;
  });
  writeFileSync(file, `This bundle contains the following packages.\n\n${parts.sort().join(`\n\n${"-".repeat(72)}\n\n`)}\n`.replace(/\r\n?/g, "\n"));
}

const cli = await build({ ...common, entryPoints: ["packages/cli/src/bin.ts"], outfile: "packages/cli/dist/cli.js" });
chmodSync("packages/cli/dist/cli.js", 0o755);
copyFileSync("LICENSE", "packages/cli/LICENSE");
copyFileSync("README.md", "packages/cli/README.md");
licences(cli.metafile!, "packages/cli/dist/THIRD_PARTY_LICENSES.txt");
const action = await build({ ...common, entryPoints: ["packages/action/src/index.ts"], outfile: "packages/action/dist/index.js" });
licences(action.metafile!, "packages/action/dist/THIRD_PARTY_LICENSES.txt");
console.log("Built packages/cli/dist/cli.js and packages/action/dist/index.js");
