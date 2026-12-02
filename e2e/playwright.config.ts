import { defineConfig } from "@playwright/test"
import { availableParallelism, totalmem } from "node:os"
import { shiftSuffix } from "./ports.ts"

export const auditSpecs = [
  "break-ui.spec.ts",
  "hill-climb.spec.ts",
  "directory-shots.spec.ts",
  "demo-video.spec.ts",
  "media-bench.spec.ts",
  "network-shots.spec.ts",
  "guide-shots.spec.ts",
  "layout-shift.spec.ts",
] as const

// Each worker runs its own local Worker, fake network and Chromium; the video
// specs transcode in the browser. Eight ran out of memory in a small cloud
// container, so the default fits the machine: about 3 GiB per worker, at most 8.
// constrainedMemory() is the container's limit, which totalmem() does not see.
const memory = Math.min(totalmem(), process.constrainedMemory?.() || Infinity)
const defaultWorkers = Math.max(1, Math.min(8, availableParallelism(), Math.floor(memory / 3 / 1024 ** 3)))

// Playwright empties its output folder at the start of a run, so a run with a port shift keeps its own.
const suffix = shiftSuffix

const config: Parameters<typeof defineConfig>[0] = {
  testDir: "specs",
  testMatch: /(?:\.spec\.ts|setup\.ts)$/,
  outputDir: `results/artifacts${suffix}`,
  workers: Number(process.env.E2E_WORKERS ?? defaultWorkers),
  fullyParallel: true,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: `report${suffix}` }],
    ["json", { outputFile: `results/run${suffix}.json` }],
    ...(process.env.E2E_MAP ? [["./map-reporter.ts"] as const] : []),
  ],
  use: {
    // A trace and a screenshot are for reading a failure; the screenshots a check needs, specs save themselves (designShot, outputPath).
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {},
  },
  globalSetup: "./global-setup.ts",
  globalTeardown: "./global-teardown.ts",
}

if (!process.env.E2E_AUDITS) config.testIgnore = auditSpecs.map((spec) => `**/${spec}`)

export default defineConfig(config)
