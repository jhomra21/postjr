/**
 * Puts each network's reference capture (previews-reference.ts) beside our preview of a comparable post, at 1440 and
 * 390, as e2e/results/previews-v4/compare-<network>-<width>.png. Run `bun run e2e` first: it writes the "after" shots.
 *
 *   bun e2e/previews-compare.ts
 *
 * Failure modes: a shot is missing (the page shows a broken image, so the composite is visibly wrong, not silently empty).
 */
import { chromium } from "@playwright/test"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const RESULTS = fileURLToPath(new URL("./results/previews-v4/", import.meta.url))

/** The scenario of ours that has the same kind of content as the reference post. */
const SCENARIO = { x: "text-only", bluesky: "text-image", mastodon: "text-image", threads: "text-image", instagram: "video", linkedin: "text-image", tiktok: "video" }

const WIDTHS = [1440, 390] as const

const cell = (caption: string, src: string) =>
  `<figure style="margin:0;flex:1;min-width:0"><figcaption style="font:600 13px system-ui;padding:6px 0;color:#444">${caption}</figcaption><img src="data:image/png;base64,${readFileSync(src).toString("base64")}" style="max-width:100%;border:1px solid #ddd;display:block;background:#fff"></figure>`

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1000, height: 800 } })

for (const [network, scenario] of Object.entries(SCENARIO)) {
  for (const width of WIDTHS) {
    await page.setContent(`<body style="margin:0;padding:12px;background:#f3f3f3;display:flex;gap:16px;align-items:flex-start;font-family:system-ui">${cell(`reference (${network}, ${width})`, `${RESULTS}reference/${network}-${width}.png`)}${cell(`ours (${scenario}, ${width})`, `${RESULTS}after/${scenario}-${network}-${width}.png`)}</body>`)
    await page.waitForLoadState("load")
    await page.screenshot({ path: `${RESULTS}compare-${network}-${width}.png`, fullPage: true })
  }
}

await browser.close()
