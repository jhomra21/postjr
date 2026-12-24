import { execFileSync, spawnSync } from "node:child_process"
import { readFileSync, existsSync } from "node:fs"
import { resolve } from "node:path"
import { auditSpecs } from "./playwright.config.ts"

const root = resolve(import.meta.dirname, "..")
const here = import.meta.dirname
const extraArgs = process.argv.slice(2)
const dryRunAt = extraArgs.indexOf("--dry-run")
const dryRun = dryRunAt >= 0

if (dryRun) extraArgs.splice(dryRunAt, 1)

const baseAt = extraArgs.indexOf("--base")
const base = baseAt >= 0 ? extraArgs[baseAt + 1] : undefined

if (baseAt >= 0) extraArgs.splice(baseAt, 2)

const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim()

const changed = dryRun && extraArgs.length
  ? extraArgs.splice(0)
  : base
  ? [...new Set([
    ...git("diff", "--name-only", base, "--").split(/\r?\n/).filter(Boolean),
    ...execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root, encoding: "utf8" }).trimEnd().split(/\r?\n/).filter(Boolean).map((line) => line.slice(3).split(" -> ").at(-1)!),
  ])]
  : (() => {
    const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root, encoding: "utf8" }).trimEnd()

    if (status) return status.split(/\r?\n/).map((line) => line.slice(3).split(" -> ").at(-1)!)

    return git("diff", "--name-only", "HEAD~1..HEAD", "--")
  })()

const allSpecs = [...new Set(execFileSync("bunx", ["playwright", "test", "--list"], { cwd: here, encoding: "utf8" })
  .split(/\r?\n/)
  .map((line) => line.match(/^\s+([^:\s]+\.ts):\d+:\d+/)?.[1])
  .filter((spec): spec is string => spec !== undefined && (spec.endsWith(".spec.ts") || spec === "setup.ts"))
  .map((spec) => `specs/${spec}`))]

const excluded = new Set<string>(auditSpecs.map((name) => `specs/${name}`))
const browserSpecs = allSpecs.filter((spec) => !excluded.has(spec))
const knownSpecs = new Set(browserSpecs)
const testMapPath = resolve(here, "test-map.json")

// SAFETY: globalTeardown writes test-map.json with a files object of string arrays.
const mapData = (existsSync(testMapPath) ? JSON.parse(readFileSync(testMapPath, "utf8")) : { files: {} }) as { files: Record<string, string[]>; specs?: string[] }

const mapping = mapData.files

// A spec that ran but recorded no web source (its own browser context, say) is not known to miss the app, so it counts as unmeasured and runs on every web change.
const covering = new Set(Object.values(mapping).flat())
const measuredSpecs = new Set((mapData.specs ?? []).filter((spec) => covering.has(spec)).map((spec) => `specs/${spec}`))

const selected = new Set<string>()
let full = false
let everyBrowserSpec = false

const docsOnly = (file: string) => /\.(md|png|jpe?g|gif|svg|webp)$/i.test(file) || file.startsWith("docs/")

for (const file of changed) {
  if (docsOnly(file)) {
    console.log(`${file}: documentation or image, no browser tests`)
  } else if (/^e2e[\\/]specs[\\/].+\.spec\.ts$/.test(file)) {
    const spec = file.replace(/\\/g, "/")

    if (excluded.has(spec)) console.log(`${file}: audit spec, excluded from normal runs`)
    else {
      selected.add(spec)
      console.log(`${file}: changed spec, run itself`)
    }
  } else if (/^e2e[\\/]tear[\\/]/.test(file)) {
    console.log(`${file}: Tear test, run bun run test:tear, no browser tests`)
  } else if (/^apps[\\/]web[\\/]src[\\/]/.test(file)) {
    const fileSpecs = mapping[file.replace(/\\/g, "/")]

    if (/^apps[\\/]web[\\/]src[\\/](styles\.css)$/.test(file) || !fileSpecs?.length) {
      everyBrowserSpec = true
      console.log(`${file}: shared page asset or missing from runtime map, run all browser specs`)
    } else {
      const specs = fileSpecs

      for (const spec of specs ?? []) if (knownSpecs.has(`specs/${spec}`)) selected.add(`specs/${spec}`)
      const unmeasured = browserSpecs.filter((spec) => !measuredSpecs.has(spec))

      for (const spec of unmeasured) selected.add(spec)
      console.log(`${file}: runtime map lists ${specs?.length ?? 0} spec(s); ${unmeasured.length} unmeasured spec(s) added`)
    }
  } else if (/^apps[\\/]web[\\/]index\.html$/.test(file) || /^apps[\\/]web[\\/]public[\\/]/.test(file)) {
    everyBrowserSpec = true
    console.log(`${file}: loaded by every page, run all browser specs`)
  } else {
    full = true
    console.log(`${file}: shared/server/configuration change, run full browser suite`)
  }
}

if (everyBrowserSpec) for (const spec of browserSpecs) selected.add(spec)

if (full) {
  selected.clear()

  for (const spec of browserSpecs) selected.add(spec)
}

const specs = [...selected].sort()

console.log(`Plan: ${specs.length} spec file(s)${full ? " (full suite)" : ""}`)

if (dryRun) process.exit(0)

if (!specs.length) process.exit(0)

const result = spawnSync("bunx", ["playwright", "test", ...specs, ...extraArgs], { cwd: here, stdio: "inherit", env: process.env })

process.exit(result.status ?? 1)
