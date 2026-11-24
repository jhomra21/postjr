/**
 * Renders the screenshots used by /guides/schedule-x-thread from the real composer:
 * `bun e2e/render-guide-shots.ts`.
 */
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const e2e = fileURLToPath(new URL(".", import.meta.url))

const result = spawnSync("bunx", ["playwright", "test", "specs/guide-shots.spec.ts"], {
  cwd: e2e,
  stdio: "inherit",
  env: { ...process.env, E2E_AUDITS: "1", E2E_WORKERS: "1", E2E_PORT_SHIFT: process.env.E2E_PORT_SHIFT ?? "500" },
})

if (result.status !== 0) throw new Error(`Guide screenshot capture failed (${result.status})`)
