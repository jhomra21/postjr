import { defineConfig } from "@playwright/test"

export default defineConfig({
  testDir: "specs",
  testMatch: /(?:\.spec\.ts|setup\.ts)$/,
  outputDir: "results/artifacts",
  workers: Number(process.env.E2E_WORKERS ?? 8),
  fullyParallel: true,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "report" }], ["json", { outputFile: "results/run.json" }]],
  use: {
    baseURL: "http://localhost:8800",
    trace: "on",
    screenshot: "on",
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {},
  },
  globalSetup: "./global-setup.ts",
})
