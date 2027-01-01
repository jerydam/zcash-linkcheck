#!/usr/bin/env node
import { main } from "./main.ts";

process.exitCode = await main(
  process.argv.slice(2),
  (s) => void process.stdout.write(s),
  (s) => void process.stderr.write(`${s}\n`),
);
