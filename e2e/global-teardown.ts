import { readdir, readFile, rm, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"
import { Schema } from "effect"

export default async function globalTeardown() {
  if (!process.env.E2E_MAP) return

  const directory = dirname(fileURLToPath(import.meta.url))
  const runId = process.env.E2E_MAP_RUN_ID

  if (!runId) throw new Error("E2E_MAP_RUN_ID was not set by global setup")

  const parts = (await readdir(resolve(directory, "results"))).filter((name) => name.startsWith(`map-worker-${runId}-`) && name.endsWith(".jsonl"))
  const files = new Map<string, Set<string>>()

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

  await rm(resolve(directory, "results", `map-sources-${runId}`), { recursive: true, force: true })

  if (!files.size) throw new Error("E2E_MAP completed without recording any web source coverage")

  await writeFile(resolve(directory, "test-map.json"), `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    files: Object.fromEntries([...files].sort(([a], [b]) => a.localeCompare(b)).map(([file, specs]) => [file, [...specs].sort()])),
  }, null, 2)}\n`)
}
