/**
 * Renders apps/site/public/og.png (1200x630) and apple-touch-icon.png (180x180) from apps/site/og.html and favicon.svg.
 * Run after changing the headline or the screenshots: `bun e2e/render-site-images.ts`.
 * The page is served with public/ as the root, so the stylesheet's /fonts URLs resolve as they do in production.
 */
import { chromium } from "@playwright/test"
import { fileURLToPath } from "node:url"

const site = fileURLToPath(new URL("../apps/site/", import.meta.url))
const pub = `${site}public/`

const server = Bun.serve({
  port: 0,
  fetch: async (request) => {
    const { pathname } = new URL(request.url)
    const file = pathname === "/og.html" ? Bun.file(`${site}og.html`) : Bun.file(`${pub}${pathname.replace(/^\/public\//, "")}`)

    return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 })
  },
})

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {})
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })

await page.goto(`${server.url}og.html`)

await page.evaluate(() => document.fonts.ready)

await page.screenshot({ path: `${pub}og.png` })

await page.setViewportSize({ width: 180, height: 180 })

await page.setContent(`<body style="margin:0"><img src="${server.url}favicon.svg" width="180" height="180" /></body>`)

await page.locator("img").evaluate((img: HTMLImageElement) => img.decode())

await page.screenshot({ path: `${pub}apple-touch-icon.png` })

await browser.close()

await server.stop()
