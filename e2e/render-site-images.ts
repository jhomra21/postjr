/**
 * Renders the public site's images from apps/site:
 * - public/og.png (1200x630, the home page's share card) from apps/site/og.html, and apple-touch-icon.png (180x180), icons/icon-192.png, icon-512.png and favicon.ico (16, 32, 48) from favicon.svg, copied to apps/web/public for the app;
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

// favicon.ico for browsers and tabs that never ask for the SVG: 16, 32 and 48 px PNGs in one ICO (PNG entries are valid since Windows Vista).
const icoSizes = [16, 32, 48]
const pngs: Array<Buffer> = []

for (const size of icoSizes) {
  await page.setViewportSize({ width: size, height: size })

  await page.setContent(`<body style="margin:0"><img src="${server.url}favicon.svg" width="${size}" height="${size}" /></body>`)

  await page.locator("img").evaluate((img: HTMLImageElement) => img.decode())
  pngs.push(await page.screenshot())
}

const header = Buffer.alloc(6 + 16 * pngs.length)

header.writeUInt16LE(1, 2)

header.writeUInt16LE(pngs.length, 4)

let offset = header.length

pngs.forEach((png, i) => {
  const entry = 6 + 16 * i
  header.writeUInt8(icoSizes[i]!, entry)
  header.writeUInt8(icoSizes[i]!, entry + 1)
  header.writeUInt16LE(1, entry + 4)
  header.writeUInt16LE(32, entry + 6)
  header.writeUInt32LE(png.length, entry + 8)
  header.writeUInt32LE(offset, entry + 12)
  offset += png.length
})

await Bun.write(`${pub}favicon.ico`, Buffer.concat([header, ...pngs]))

// The app at app.postjr.com draws the same icons; its public/ gets copies so both hosts show them in the tab.
const web = fileURLToPath(new URL("../apps/web/public/", import.meta.url))

for (const file of ["favicon.svg", "favicon.ico", "apple-touch-icon.png"]) await Bun.write(`${web}${file}`, Bun.file(`${pub}${file}`))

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
