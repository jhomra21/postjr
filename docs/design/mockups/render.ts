/**
 * Renders the redesign mockups: writes each screen as a static HTML file into
 * html/ and screenshots it at 1440x900 (device scale factor 2) into this
 * folder. Run from the repository root: `bun docs/design/mockups/render.ts`.
 * Playwright comes from e2e/, where it is already a dev dependency.
 */
import { createRequire } from "node:module"
import { mkdir } from "node:fs/promises"
import { monthScreen } from "./src/month.ts"
import { calm, ferry, pro } from "./src/styles.ts"
import { agendaScreen, shellScreen, weekScreen } from "./src/views.ts"
import { canvasBoard, canvasBoth, canvasGraph } from "./src/canvas.ts"
import { neutral } from "./src/styles.ts"

const require = createRequire(new URL("../../../e2e/", import.meta.url))

// SAFETY: the require resolves from e2e/, whose Playwright this names; CommonJS require gives it no type.
const { chromium } = require("@playwright/test") as typeof import("@playwright/test")

const here = new URL("./", import.meta.url)
const htmlDir = new URL("html/", here)

await mkdir(htmlDir, { recursive: true })

const screens = {
  "canvas-a-graph": canvasGraph(neutral),
  "canvas-b-board": canvasBoard(neutral),
  "canvas-c-both": canvasBoth(neutral, true),
  "style-1-calm": monthScreen(calm),
  "style-2-pro": monthScreen(pro),
  "style-3-ferry": monthScreen(ferry),
  "view-calendar-week": weekScreen(calm),
  "view-agenda": agendaScreen(calm),
  "view-shell": shellScreen(calm),
}

const only = new Set(process.argv.slice(2))
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })

for (const [name, html] of Object.entries(screens)) {
  if (only.size && !only.has(name)) continue
  const file = new URL(`${name}.html`, htmlDir)
  await Bun.write(file, html)
  await page.goto(file.href)
  await page.evaluate(() => document.fonts.ready)
  const loaded = await page.evaluate(() => [...document.fonts].flatMap((f) => (f.status === "loaded" ? [f.family] : [])))
  const overflow = await page.evaluate(() => ({ x: document.documentElement.scrollWidth, y: document.documentElement.scrollHeight }))
  await page.screenshot({ path: new URL(`${name}.png`, here).pathname.slice(1), fullPage: false })
  console.log(name, "fonts:", [...new Set(loaded)].join(", ") || "none", "scroll:", overflow.x, overflow.y)
}

await browser.close()
