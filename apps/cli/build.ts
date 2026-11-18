/**
 * Builds the npm package `postjr` into apps/cli/npm: one ESM file that plain
 * Node runs, with the workspace packages and Effect bundled in. npm/package.json
 * and npm/README.md are the published ones; only npm/postjr.js is generated.
 * Run `npm pack` in apps/cli/npm to make the tarball.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const here = import.meta.dir
const out = join(here, "npm")

const result = await Bun.build({ entrypoints: [join(here, "src/main.ts")], target: "node", format: "esm", outdir: out, naming: "postjr.js" })

if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}

const file = join(out, "postjr.js")
const bundle = readFileSync(file, "utf8")

// The source's own shebang names bun; the published file runs on node.
writeFileSync(file, `#!/usr/bin/env node\n${bundle.replace(/^#!.*\n/, "")}`)

// --version comes from main.ts, so the two numbers must not drift apart.
const version = String(JSON.parse(readFileSync(join(out, "package.json"), "utf8")).version)

if (!readFileSync(join(here, "src/main.ts"), "utf8").includes(`version: "${version}"`)) {
  console.error(`apps/cli/npm/package.json says ${version}, but src/main.ts reports another version.`)
  process.exit(1)
}

console.log(`Built ${file}`)
