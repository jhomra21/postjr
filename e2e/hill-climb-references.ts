/**
 * Downloads the competitor reference screenshots listed in docs/design/hill-climb/references/sources.md
 * into docs/design/hill-climb/references/<app>/, writes a first-frame PNG beside every non-PNG file, and stamps each row with the day it was fetched:
 *
 *   bun e2e/hill-climb-references.ts
 *
 * A row is `| <app>/<file> | <source URL> | <fetched> | <what it shows> |`. The images are third-party and git-ignored; only sources.md is committed.
 */
import { chromium } from "@playwright/test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import { fileURLToPath } from "node:url"

const root = new URL("../docs/design/hill-climb/references/", import.meta.url)
const sources = new URL("sources.md", root)
const today = new Date().toISOString().slice(0, 10)
const row = /^\| (?<file>[\w-]+\/[\w.-]+) \| (?<url>https:\/\/\S+) \| (?<fetched>[^|]*) \| (?<note>[^|]*) \|$/

const lines = (await readFile(sources, "utf8")).split(/\r?\n/)
let failed = 0
const browser = await chromium.launch()
const page = await browser.newPage()

/** Some viewers cannot open WebP or animated GIF: decode the first frame in Chromium and write it as a PNG next to the original. */
const writePng = async (target: URL, bytes: Uint8Array, mime: string) => {
  const dataUrl = await page.evaluate(async ([base64, type]) => {
    const img = new Image()
    img.src = `data:${type};base64,${base64}`
    await img.decode()
    const canvas = document.createElement("canvas")
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    canvas.getContext("2d")!.drawImage(img, 0, 0)

    return canvas.toDataURL("image/png")
  }, [Buffer.from(bytes).toString("base64"), mime] as const)

  await writeFile(new URL(target.href.replace(/\.[^./]+$/, ".png")), Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64"))
}

for (const [i, line] of lines.entries()) {
  const match = row.exec(line)

  if (!match?.groups) continue
  // SAFETY: the row pattern has exactly these three named groups, all required, so each is a string whenever it matched.
  const { file, url, note } = match.groups as Record<"file" | "url" | "note", string>
  const response = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (PostJr design references)" } })

  if (!response.ok) {
    console.error(`${response.status} ${url}`)
    failed++
    continue
  }

  const target = new URL(file, root)
  await mkdir(dirname(fileURLToPath(target)), { recursive: true })
  const bytes = new Uint8Array(await response.arrayBuffer())
  await writeFile(target, bytes)

  // A PNG source is already the PNG; the others get a first-frame copy beside them.
  if (!file.endsWith(".png")) await writePng(target, bytes, response.headers.get("content-type")?.split(";")[0] ?? "image/webp")
  lines[i] = `| ${file} | ${url} | ${today} | ${note.trim()} |`
  console.log(`ok ${file}`)
}

await browser.close()

await writeFile(sources, lines.join("\n"))

if (failed > 0) process.exit(1)
