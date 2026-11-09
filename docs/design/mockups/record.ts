/**
 * Records the canvas-c fan-out (edges drawing out from the post to its groups
 * and accounts) as canvas-c-fanout.webm, then a GIF through the ffmpeg that
 * is on PATH, if one is. Run after render.ts: `bun docs/design/mockups/record.ts`.
 */
import { createRequire } from "node:module"
import { readdir, rename, rm } from "node:fs/promises"
import { fileURLToPath } from "node:url"

const require = createRequire(new URL("../../../e2e/", import.meta.url))

// SAFETY: the require resolves from e2e/, whose Playwright this names; CommonJS require gives it no type.
const { chromium } = require("@playwright/test") as typeof import("@playwright/test")

const here = new URL("./", import.meta.url)
const dir = fileURLToPath(new URL("video-tmp/", here))
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir, size: { width: 1440, height: 900 } } })
const page = await context.newPage()

await page.goto(new URL("html/canvas-c-both.html#anim", here).href)

await page.evaluate(() => document.fonts.ready)

await page.waitForTimeout(2800)

await context.close()

await browser.close()

const [recorded] = await readdir(dir)
const webm = fileURLToPath(new URL("canvas-c-fanout.webm", here))

await rename(`${dir}${recorded}`, webm)

await rm(dir, { recursive: true })

// Playwright's own ffmpeg has no GIF muxer, so the GIF needs a system ffmpeg; without one the webm stands alone.
const ffmpeg = Bun.which("ffmpeg")

if (!ffmpeg) {
  console.log("wrote", webm, "(no ffmpeg on PATH, so no GIF)")
  process.exit(0)
}

const gif = fileURLToPath(new URL("canvas-c-fanout.gif", here))
const filters = "fps=15,scale=1080:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=3"
const proc = Bun.spawn([ffmpeg, "-y", "-i", webm, "-vf", filters, "-loop", "0", gif], { stdout: "pipe", stderr: "pipe" })
const code = await proc.exited

if (code !== 0) throw new Error(`ffmpeg failed (${code}): ${await new Response(proc.stderr).text()}`)

console.log("wrote", webm, "and", gif, Bun.file(gif).size, "bytes")
