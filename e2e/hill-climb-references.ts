/**
 * Downloads the competitor reference screenshots listed in docs/design/hill-climb/references/sources.md
 * into docs/design/hill-climb/references/<app>/ and stamps each row with the day it was fetched:
 *
 *   bun e2e/hill-climb-references.ts
 *
 * A row is `| <app>/<file> | <source URL> | <fetched> | <what it shows> |`. The images are third-party and git-ignored; only sources.md is committed.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import { fileURLToPath } from "node:url"

const root = new URL("../docs/design/hill-climb/references/", import.meta.url)
const sources = new URL("sources.md", root)
const today = new Date().toISOString().slice(0, 10)
const row = /^\| (?<file>[\w-]+\/[\w.-]+) \| (?<url>https:\/\/\S+) \| (?<fetched>[^|]*) \| (?<note>[^|]*) \|$/

const lines = (await readFile(sources, "utf8")).split("\n")
let failed = 0

for (const [i, line] of lines.entries()) {
  const match = row.exec(line)

  if (!match?.groups) continue
  // SAFETY: the row pattern has exactly these three named groups, all required, so each is a string whenever it matched.
  const { file, url, note } = match.groups as Record<"file" | "url" | "note", string>
  const response = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (J-Post design references)" } })

  if (!response.ok) {
    console.error(`${response.status} ${url}`)
    failed++
    continue
  }

  const target = new URL(file, root)
  await mkdir(dirname(fileURLToPath(target)), { recursive: true })
  await writeFile(target, new Uint8Array(await response.arrayBuffer()))
  lines[i] = `| ${file} | ${url} | ${today} | ${note.trim()} |`
  console.log(`ok ${file}`)
}

await writeFile(sources, lines.join("\n"))

if (failed > 0) process.exit(1)
