import { readdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"

const [label] = process.argv.slice(2)

if (!label) throw new Error("Usage: bun e2e/layout-shift-report.ts <label>")

const dir = join(import.meta.dirname, "results", "layout-shift", label)
const files = (await readdir(dir)).filter((file) => file.endsWith(".json") && file !== "report.json")

// SAFETY: each fragment is serialized from measure's Result by the matching audit tests.
const results = await Promise.all(files.map(async (file) => JSON.parse(await readFile(join(dir, file), "utf8")) as {
    name: string
    route: string
    width: string
    video: string
    error: string | null
    cls: number
    shifts: Array<{ t: number; value: number; phase: string; afterInput: boolean; sources: Array<{ node: string; interactive: boolean; from: object | null; to: object | null }> }>
  }))

results.sort((a, b) => a.name.localeCompare(b.name) || a.width.localeCompare(b.width))

await writeFile(join(dir, "report.json"), JSON.stringify(results, null, 2))

const lines = [`# Layout shifts: ${label}`, "", "| Target | Width | CLS on load | Shift count | Interactive shifts | After-input count |", "| --- | --- | ---: | ---: | ---: | ---: |"]

for (const result of results) {
  lines.push(`| ${result.name} | ${result.width} | ${result.cls} | ${result.shifts.length} | ${result.shifts.filter((s) => s.sources.some((source) => source.interactive)).length} | ${result.shifts.filter((s) => s.afterInput).length} |`)
}

for (const result of results) {
  lines.push("", `## ${result.name} (${result.width})`, "", `Route \`${result.route}\` · video \`${result.video}\``)

  if (result.error) lines.push("", `**Error:** ${result.error}`)

  for (const shift of result.shifts) {
    lines.push("", `- **${shift.t}ms**, score ${shift.value} (${shift.phase}${shift.afterInput ? ", after input" : ""})`)

    for (const source of shift.sources) lines.push(`  - \`${source.node}\` ${JSON.stringify(source.from)} → ${JSON.stringify(source.to)}${source.interactive ? " (interactive)" : ""}`)
  }

  if (!result.shifts.length) lines.push("", "No shifts recorded.")
}

await writeFile(join(dir, "report.md"), `${lines.join("\n")}\n`)

await rm(join(dir, ".video"), { recursive: true, force: true })

console.log(join(dir, "report.md"))
