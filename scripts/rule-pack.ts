// Writes rules/pack.json, the single file that brings new rules to an installed tool. Run: pnpm rules:pack
import { writeFileSync } from "node:fs";
import { serializePack } from "../packages/core/src/registry.ts";

writeFileSync(new URL("../rules/pack.json", import.meta.url), serializePack());
console.log("Wrote rules/pack.json");
