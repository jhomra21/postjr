/**
 * Renders the round-2 mockups: each screen is written as a static HTML file
 * into html/ and screenshotted into this folder, desktop screens at 1440x900
 * and phone screens at 390x844, both at device scale factor 2. Run from the
 * repository root: `bun docs/design/round-2/mockups/render.ts [name...]`.
 * Playwright comes from e2e/, where it is already a dev dependency; the fonts
 * come from apps/web/public/fonts, so no network is needed.
 */
import { createRequire } from "node:module"
import { mkdir } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import {
  accountsScreen, commandScreen, composeScreen, departureAnim, firstRunScreen, phoneCompose, phoneFirstRun, phoneSidebar,
  shellCollapsedScreen, shellScreen, tabsAScreen, tabsBScreen, tabsCScreen, toastScreen,
} from "./src/screens.ts"

const require = createRequire(new URL("../../../../e2e/", import.meta.url))

// SAFETY: the require resolves from e2e/, whose Playwright this names; CommonJS require gives it no type.
const { chromium } = require("@playwright/test") as typeof import("@playwright/test")

const here = new URL("./", import.meta.url)
const htmlDir = new URL("html/", here)

await mkdir(htmlDir, { recursive: true })

const desktop = { width: 1440, height: 900 }
const phone = { width: 390, height: 844 }

const screens = {
  shell: { html: shellScreen(), viewport: desktop },
  "shell-collapsed": { html: shellCollapsedScreen(), viewport: desktop },
  command: { html: commandScreen(), viewport: desktop },
  compose: { html: composeScreen(), viewport: desktop },
  "first-run": { html: firstRunScreen(), viewport: desktop },
  accounts: { html: accountsScreen(), viewport: desktop },
  toast: { html: toastScreen(), viewport: desktop },
  "tabs-a-browser": { html: tabsAScreen(), viewport: desktop },
  "tabs-b-rail": { html: tabsBScreen(), viewport: desktop },
  "tabs-c-copies": { html: tabsCScreen(), viewport: desktop },
  "phone-compose": { html: phoneCompose(), viewport: phone },
  "phone-sidebar": { html: phoneSidebar(), viewport: phone },
  "phone-first-run": { html: phoneFirstRun(), viewport: phone },
  // The clip's page; record.ts films it, so it gets HTML but no PNG.
  departure: { html: departureAnim(), viewport: desktop },
}

const only = new Set(process.argv.slice(2))
const browser = await chromium.launch()

for (const [name, { html, viewport }] of Object.entries(screens)) {
  if (only.size && !only.has(name)) continue
  const file = new URL(`${name}.html`, htmlDir)
  await Bun.write(file, html)

  if (name === "departure") continue
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2 })
  await page.goto(file.href)
  await page.evaluate(() => document.fonts.ready)
  const loaded = await page.evaluate(() => [...document.fonts].flatMap((f) => (f.status === "loaded" ? [f.family] : [])))
  const overflow = await page.evaluate(() => ({ x: document.documentElement.scrollWidth, y: document.documentElement.scrollHeight }))
  await page.screenshot({ path: fileURLToPath(new URL(`${name}.png`, here)), fullPage: false })
  console.log(name, "fonts:", [...new Set(loaded)].join(", ") || "none", "scroll:", overflow.x, overflow.y)
  await page.close()
}

await browser.close()
