/**
 * Renders the public site's images from apps/site:
 * - public/og.png (1200x630, the home page's share card) from apps/site/og.html, and apple-touch-icon.png (180x180) and icons/icon-192.png, icon-512.png from favicon.svg;
 * - public/og/<page>.png, one share card per page of apps/site/src/pages.ts (its card headline and line), drawn in the site's own type.
 * Run after changing the headline, a page's card text or the screenshots: `bun e2e/render-site-images.ts`.
 * The page is served with public/ as the root, so the stylesheet's /fonts URLs resolve as they do in production.
 */
import { chromium } from "@playwright/test"
import { mkdir } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { cardPath, ORIGIN } from "../apps/site/src/page.ts"
import { pages } from "../apps/site/src/pages.ts"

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

for (const size of [180, 192, 512]) {
  await page.setViewportSize({ width: size, height: size })

  await page.setContent(`<body style="margin:0"><img src="${server.url}favicon.svg" width="${size}" height="${size}" /></body>`)

  await page.locator("img").evaluate((img: HTMLImageElement) => img.decode())

  await mkdir(`${pub}icons`, { recursive: true })
  await page.screenshot({ path: size === 180 ? `${pub}apple-touch-icon.png` : `${pub}icons/icon-${size}.png` })
}

await page.setViewportSize({ width: 1200, height: 630 })

await mkdir(`${pub}og`, { recursive: true })

const esc = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

for (const entry of pages().filter((p) => p.path !== "/")) {
  const [headline, line] = entry.card

  await page.goto(`${server.url}og.html`)

  await page.evaluate(
    ([title, text, address]) => {
      document.body.innerHTML = `<div class="card"><div class="brand">PostJr</div><h1>${title}</h1><p>${text}</p><div class="wave"></div><div class="address">${address}</div></div>`
      document.head.insertAdjacentHTML(
        "beforeend",
        "<style>.card{position:absolute;inset:0;padding:64px 72px}.card h1{max-width:15ch;font-size:68px;line-height:1.05;margin-top:28px}.card p{max-width:30em;margin:28px 0 0;font-size:30px;line-height:40px;color:var(--muted-foreground)}.card .wave{position:absolute;left:72px;bottom:112px}.card .address{position:absolute;left:72px;bottom:56px;font-size:24px;color:var(--primary)}.card .brand{font-size:30px}</style>",
      )
    },
    [esc(headline), esc(line), esc(`${ORIGIN.replace("https://", "")}${entry.path}`)],
  )

  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: `${pub}${cardPath(entry.path).slice(1)}` })
}

await browser.close()

await server.stop()
