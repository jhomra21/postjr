import { readdir, readFile, rm, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"
import { Schema } from "effect"

export default async function globalTeardown() {
  if (!process.env.E2E_MAP) return

  const directory = dirname(fileURLToPath(import.meta.url))
  const runId = process.env.E2E_MAP_RUN_ID

  if (!runId) throw new Error("E2E_MAP_RUN_ID was not set by global setup")

  const results = resolve(directory, "results")
  const names = await readdir(results)
  const parts = names.filter((name) => name.startsWith(`map-worker-${runId}-`) && name.endsWith(".jsonl"))
  const specParts = names.filter((name) => name.startsWith(`map-specs-${runId}-`) && name.endsWith(".jsonl"))
  const files = new Map<string, Set<string>>()
  const specs = new Set<string>()

  for (const part of parts) {
    const content = await readFile(resolve(directory, "results", part), "utf8")

    for (const line of content.split(/\r?\n/).filter(Boolean)) {
      const records = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ file: Schema.String, spec: Schema.String })))(JSON.parse(line))

      for (const { file, spec } of records) {
        const specs = files.get(file) ?? new Set<string>()
        specs.add(spec)
        files.set(file, specs)
      }
    }

    await rm(resolve(directory, "results", part), { force: true })
  }

  for (const part of specParts) {
    const content = await readFile(resolve(results, part), "utf8")

    for (const line of content.split(/\r?\n/).filter(Boolean)) specs.add(Schema.decodeUnknownSync(Schema.String)(JSON.parse(line)))

    await rm(resolve(results, part), { force: true })
  }

  const threadFile = "apps/web/src/components/compose/Thread.tsx"
  const threadSpecs = files.get(threadFile) ?? new Set<string>()

  // These visible thread flows are a conservative dependency of the shared composer Thread component.
  for (const spec of ["composer-v2.spec.ts", "thread-parts.spec.ts", "thread-posts.spec.ts", "threads.spec.ts"]) {
    if (specs.has(spec)) threadSpecs.add(spec)
  }

  if (threadSpecs.size) files.set(threadFile, threadSpecs)

  await rm(resolve(results, `map-sources-${runId}`), { recursive: true, force: true })

  if (!files.size) throw new Error("E2E_MAP completed without recording any web source coverage")

  await writeFile(resolve(directory, "test-map.json"), `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    files: Object.fromEntries([...files].sort(([a], [b]) => a.localeCompare(b)).map(([file, specs]) => [file, [...specs].sort()])),
    specs: [...specs].sort(),
  }, null, 2)}\n`)
}
