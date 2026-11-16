import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { cp, mkdir, readdir } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export default async function globalSetup() {
  if (process.env.E2E_MAP) process.env.E2E_MAP_RUN_ID = randomUUID()

  const directory = dirname(fileURLToPath(import.meta.url))
  const webBuildEnv = { ...process.env }

  if (process.env.E2E_MAP) webBuildEnv.VITE_SOURCEMAP = "true"

  execFileSync("bun", ["run", "--cwd", "../apps/web", "build"], {
    stdio: "inherit",
    env: webBuildEnv,
  })

  if (process.env.E2E_MAP) {
    const snapshot = `results/map-sources-${process.env.E2E_MAP_RUN_ID}`
    await mkdir(snapshot, { recursive: true })
    await cp("../apps/web/dist", snapshot, { recursive: true })

    if (!(await readdir(`${snapshot}/assets`)).some((filename) => filename.endsWith(".map"))) {
      throw new Error("E2E_MAP web build did not produce source maps")
    }

    process.env.E2E_WEB_ASSET_DIR = resolve(directory, snapshot)
  }

  // The site specs read apps/site/dist, which the Site Worker also serves.
  execFileSync("bun", ["run", "--cwd", "../apps/site", "build"], { stdio: "inherit" })
}
