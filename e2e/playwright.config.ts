import { defineConfig } from "@playwright/test"

const WORKER_PORT = 8790
const FAKE_PORT = 4311

export default defineConfig({
  testDir: "specs",
  outputDir: "results/artifacts",
  // One Worker, one fake network, shared state: run specs in order.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "report" }], ["json", { outputFile: "results/run.json" }]],
  use: {
    baseURL: `http://localhost:${WORKER_PORT}`,
    trace: "on",
    screenshot: "on",
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {},
  },
  projects: [
    { name: "setup", testMatch: /setup\.ts/ },
    { name: "e2e", dependencies: ["setup"], use: { storageState: "results/owner.json" } },
  ],
  webServer: [
    {
      command: `bun fake-provider.ts`,
      url: `http://127.0.0.1:${FAKE_PORT}/health`,
      env: { FAKE_PROVIDER_PORT: String(FAKE_PORT), RECEIPTS_FILE: "results/receipts.jsonl" },
      reuseExistingServer: false,
      stdout: "pipe",
    },
    {
      command: `bun run --cwd ../apps/web build && bun start-worker.ts .state ${WORKER_PORT}`,
      url: `http://localhost:${WORKER_PORT}/v1/health`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
      gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
    },
  ],
})
