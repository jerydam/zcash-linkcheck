// Bundles the command-line tool and the Action into single files. Run: pnpm build:bundles
import { chmodSync, copyFileSync } from "node:fs";
import { build, type BuildOptions } from "esbuild";

const common: BuildOptions = {
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  // Only loaded for pages that need JavaScript, and too large to bundle.
  external: ["playwright-core"],
  legalComments: "eof",
  logLevel: "warning",
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
};
await build({ ...common, entryPoints: ["packages/cli/src/bin.ts"], outfile: "packages/cli/dist/cli.js" });
chmodSync("packages/cli/dist/cli.js", 0o755);
copyFileSync("LICENSE", "packages/cli/LICENSE");
await build({ ...common, entryPoints: ["packages/action/src/index.ts"], outfile: "packages/action/dist/index.js" });
console.log("Built packages/cli/dist/cli.js and packages/action/dist/index.js");
