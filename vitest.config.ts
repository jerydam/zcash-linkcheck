import { defineConfig } from "vitest/config";

// Local tests run Chromium without its own sandbox, which many Linux systems block. Production does not.
process.env["ZLC_CHROMIUM_NO_SANDBOX"] = "1";

export default defineConfig({
  test: { include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts", "test/**/*.test.ts"], testTimeout: 20_000, maxWorkers: 3 },
});
