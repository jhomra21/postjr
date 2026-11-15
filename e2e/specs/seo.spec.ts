/**
 * Search checks for the public site (apps/site/dist), served as the Site Worker serves it.
 * Screenshots of every page at 1440 and 390 go to e2e/results/seo/.
 *
 * Failure modes guarded against:
 * - a page with no title or description, a title or description shared with another page, or a canonical that is not its own address
 * - no h1, or two h1s, or a heading level that skips
 * - JSON-LD that does not parse, or lacks Organization and WebSite; a subpage without BreadcrumbList; a page with a visible FAQ and no FAQPage; the home and pricing pages without SoftwareApplication and the $29 Offer
 * - the sitemap lists a page that does not answer 200, an address that is not canonical, or leaves out a page that is built
 * - an internal link, image, script or stylesheet that answers 404
 * - robots.txt that blocks the site or omits the sitemap; the 404 page answering 200 or being indexable
 * - an image without alt text; the page scrolling sideways at 390; a console error
 * - the app's index.html or _headers losing the noindex, or its robots.txt blocking the link-preview bots from a review page
 */
import { mkdir, readFile, readdir } from "node:fs/promises"
import { join } from "node:path"
import type { Server } from "node:http"
import type { AddressInfo } from "node:net"
import { fileURLToPath } from "node:url"
import { expect, test } from "@playwright/test"
import { serveDist } from "../../apps/site/src/serve.ts"

const DIST = fileURLToPath(new URL("../../apps/site/dist/", import.meta.url))
const WEB = fileURLToPath(new URL("../../apps/web/", import.meta.url))
const OUT = fileURLToPath(new URL("../results/seo/", import.meta.url))
const SITE = "https://postjr.com"

const close = (server: Server) => new Promise<void>((done) => server.close(() => done()))

interface Node {
  readonly "@type": string
  readonly offers?: { readonly price: string }
}

const jsonLd = (html: string): Array<Node> =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((m) => {
    const data: { "@graph": Array<Node> } = JSON.parse(m[1] ?? "")

    return data["@graph"]
  })

test("every page of the public site is ready for search", async ({ browser }) => {
  await mkdir(OUT, { recursive: true })
  const server = await serveDist(DIST)
  // SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    const get = (path: string) => fetch(`${origin}${path}`, { redirect: "manual" })

    const robots = await (await get("/robots.txt")).text()
    expect(robots).toContain("Allow: /")
    expect(robots).not.toMatch(/Disallow:\s*\/\s*$/m)
    expect(robots).toContain(`Sitemap: ${SITE}/sitemap.xml`)

    const sitemap = await (await get("/sitemap.xml")).text()
    const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1] ?? "")
    expect(new Set(listed).size, "the sitemap repeats an address").toBe(listed.length)
    expect(sitemap).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}/)

    const built = (await readdir(DIST, { recursive: true })).filter((f) => f.endsWith(".html") && f !== "404.html")
    expect(listed.length, "the sitemap and the built pages differ").toBe(built.length)

    const titles = new Set<string>()
    const descriptions = new Set<string>()
    const checked = new Set<string>()

    for (const loc of listed) {
      expect(loc.startsWith(SITE), loc).toBe(true)
      const path = loc.slice(SITE.length) || "/"
      const response = await get(path)
      expect(response.status, path).toBe(200)
      const html = await response.text()

      const title = /<title>([^<]+)<\/title>/.exec(html)?.[1] ?? ""
      const description = /<meta name="description" content="([^"]+)"/.exec(html)?.[1] ?? ""
      expect(title.length, `${path} title`).toBeGreaterThan(10)
      expect(title.length, `${path} title is too long`).toBeLessThanOrEqual(65)
      expect(description.length, `${path} description`).toBeGreaterThan(70)
      expect(description.length, `${path} description is too long`).toBeLessThanOrEqual(165)
      expect(titles.has(title), `${path} repeats a title`).toBe(false)
      expect(descriptions.has(description), `${path} repeats a description`).toBe(false)
      titles.add(title)
      descriptions.add(description)

      expect(html, path).toContain(`<link rel="canonical" href="${loc}" />`)
      expect(html, path).toMatch(/<meta name="robots" content="index, follow/)
      expect(html, path).toContain('<meta property="og:image" content="https://postjr.com/')
      expect(html, path).toContain('<meta name="twitter:card" content="summary_large_image" />')
      expect(html.match(/<h1[\s>]/g)?.length, `${path} h1 count`).toBe(1)
      expect(html, path).toContain('<html lang="en">')

      const levels = [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]))
      levels.forEach((level, i) => expect(level - (levels[i - 1] ?? 0), `${path} skips a heading level`).toBeLessThanOrEqual(1))

      for (const img of html.match(/<img\b[^>]*>/g) ?? []) expect(img, `${path} image without alt`).toMatch(/\balt="/)

      const types = jsonLd(html).map((node) => node["@type"])
      expect(types, path).toEqual(expect.arrayContaining(["Organization", "WebSite", "WebPage"]))

      if (path !== "/") expect(types, path).toContain("BreadcrumbList")

      if (html.includes('class="faq"')) expect(types, `${path} has a FAQ without FAQPage`).toContain("FAQPage")

      if (path === "/" || path === "/pricing") {
        const app = jsonLd(html).find((node) => node["@type"] === "SoftwareApplication")

        expect(app?.offers?.price, path).toBe("29.00")
      }

      // Every local link and asset the page uses answers 200 (a 301 is allowed for the short redirects in _redirects).
      const refs = [...html.matchAll(/(?:href|src)="(\/[^"#]*)"/g)].map((m) => m[1] ?? "")

      for (const ref of refs.filter((r) => !r.startsWith("//") && !checked.has(r))) {
        checked.add(ref)
        const res = await get(ref.replace(/\?v=.*$/, "") || "/")
        expect([200, 301], `${path} links to ${ref}`).toContain(res.status)
      }
    }

    const notFound = await get("/no-such-page")
    expect(notFound.status).toBe(404)
    expect(await notFound.text()).toContain('content="noindex')

    // The legal pages are built pages in the sitemap.
    for (const path of ["/privacy", "/terms", "/data-deletion"]) expect(listed, path).toContain(`${SITE}${path}`)

    // Nothing the sitemap omits is indexable: every built page is listed, and the 404 page is not.
    expect(sitemap).not.toContain("404")

    for (const [name, width, height] of [["1440", 1440, 900], ["390", 390, 844]] as const) {
      const phone = width === 390
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: phone, isMobile: phone })
      const page = await context.newPage()
      const problems: Array<string> = []
      page.on("console", (message) => message.type() === "error" && problems.push(message.text()))
      page.on("pageerror", (error) => problems.push(error.message))

      for (const loc of listed) {
        const path = loc.slice(SITE.length) || "/"
        await page.goto(`${origin}${path}`)
        await page.evaluate(() => document.fonts.ready)
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path} scrolls sideways at ${width}`).toBeLessThanOrEqual(0)
        await page.screenshot({ path: join(OUT, `${path === "/" ? "home" : path.slice(1).replaceAll("/", "-")}-${name}.png`), fullPage: true, animations: "disabled" })
      }

      await page.goto(`${origin}/no-such-page`)
      await page.screenshot({ path: join(OUT, `404-${name}.png`), animations: "disabled" })

      expect(problems.filter((p) => !p.includes("404")), `${name} console`).toEqual([])
      await context.close()
    }

    // The character counter counts by the same rules as the app.
    const tool = await browser.newPage()
    await tool.goto(`${origin}/tools/character-counter`)
    await tool.getByRole("textbox").fill("a".repeat(281))
    await expect(tool.locator("main")).toContainText("281 of 280, 1 character over")
    await tool.close()
  } finally {
    await close(server)
  }

  // app.postjr.com: no index, but link-preview bots may read a review page.
  const appHtml = await readFile(join(WEB, "index.html"), "utf8")
  expect(appHtml).toContain('<meta name="robots" content="noindex, nofollow"')
  expect(appHtml).toContain('<link rel="canonical" href="https://postjr.com/"')
  expect(appHtml).toContain('<meta property="og:image" content="https://postjr.com/og.png"')
  expect(await readFile(join(WEB, "public/_headers"), "utf8")).toContain("X-Robots-Tag: noindex, nofollow")
  const appRobots = await readFile(join(WEB, "public/robots.txt"), "utf8")
  expect(appRobots).toMatch(/User-agent: facebookexternalhit[\s\S]*Allow: \/review\//)
})
