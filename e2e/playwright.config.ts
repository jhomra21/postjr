import { defineConfig } from "@playwright/test"
import { availableParallelism, totalmem } from "node:os"

// Each worker runs its own local Worker, fake network and Chromium; the video
// specs transcode in the browser. Eight ran out of memory in a small cloud
// container, so the default fits the machine: about 3 GiB per worker, at most 8.
// constrainedMemory() is the container's limit, which totalmem() does not see.
const memory = Math.min(totalmem(), process.constrainedMemory?.() || Infinity)
const defaultWorkers = Math.max(1, Math.min(8, availableParallelism(), Math.floor(memory / 3 / 1024 ** 3)))

export default defineConfig({
  testDir: "specs",
  testMatch: /(?:\.spec\.ts|setup\.ts)$/,
  outputDir: "results/artifacts",
  workers: Number(process.env.E2E_WORKERS ?? defaultWorkers),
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
