import { defineConfig } from "@playwright/test";

const port = Number(process.env["E2E_PORT"] ?? 3100);
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 3,
  fullyParallel: true,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${port}`, trace: "retain-on-failure" },
  webServer: {
    command: "node scripts/dev.ts --built",
    url: `http://localhost:${port}/robots.txt`,
    env: { PORT: String(port), ZLC_DEV_HEIGHT: "3715220" },
    timeout: 60_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
  },
});
