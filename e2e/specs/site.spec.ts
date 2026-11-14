/**
 * The public page at postjr.com (apps/site/public), served as the Site Worker serves it: static files with the `/*` headers of its _headers file,
 * so a Content-Security-Policy that blocks the page's own fonts or images fails here and not in production.
 * Screenshots go to e2e/results/site/ (gitignored).
 *
 * Failure modes guarded against:
 * - the sign-up button or "Sign in" points anywhere but https://app.postjr.com/
 * - the footer loses Privacy (Google's brand review looks for it on the homepage), Terms, Deleting your data or the support address
 * - the page stops saying in visible text what PostJr is for, or what a Google or GitHub sign-in is used for (Google rejected a homepage that did not explain the app)
 * - /privacy, /terms or /data-deletion on postjr.com stop answering 301 to the same path on app.postjr.com (they are listed in Google's branding settings)
 * - the app name "PostJr" is not visible, or the title, description, Open Graph image or favicon is missing or does not load
 * - the phone gets the 1440 screenshot, or the page scrolls sideways at 390
 * - a console error: a blocked font, a missing image, a CSP violation
 * - the Classic / Agentic tabs stop switching, lose arrow-key support, or hide both panels without JavaScript; the Agentic video is missing, is not MP4, is too big, autoplays under reduced motion, does not start with its tab, or keeps playing behind the other tab
 * - /agents loses the MCP address or a client's setup step, or a script/media source is blocked by the Content-Security-Policy
 * - the header's start button wraps off the screen at 390
 * - the fonts do not load (the page falls back to system type), so the check reads the loaded faces
 */
import { createServer, type Server } from "node:http"
import { readFile, mkdir } from "node:fs/promises"
import { extname, join, normalize } from "node:path"
import type { AddressInfo } from "node:net"
import { fileURLToPath } from "node:url"
import { expect, test } from "@playwright/test"

const ROOT = fileURLToPath(new URL("../../apps/site/public/", import.meta.url))
const OUT = fileURLToPath(new URL("../results/site/", import.meta.url))
const APP = "https://app.postjr.com"

const TYPES = new Map([[".html", "text/html; charset=utf-8"], [".css", "text/css"], [".js", "text/javascript"], [".svg", "image/svg+xml"], [".png", "image/png"], [".woff2", "font/woff2"], [".mp4", "video/mp4"]])

/** The headers under the `/*` rule of the _headers file. */
const siteHeaders = async () => {
  const text = await readFile(join(ROOT, "_headers"), "utf8")
  const block = text.split(/^(?=\S)/m).find((part) => part.startsWith("/*")) ?? ""

  return block.split("\n").slice(1).flatMap((line) => {
    const at = line.indexOf(":")

    return at > 0 ? [[line.slice(0, at).trim(), line.slice(at + 1).trim()] as const] : []
  })
}

/** The `<from> <to> <status>` lines of the _redirects file, by path. */
const siteRedirects = async () => {
  const text = await readFile(join(ROOT, "_redirects"), "utf8")

  return new Map(text.split("\n").flatMap((line) => {
    const [from, to, status] = line.trim().split(/\s+/)

    return from && to ? [[from, { to, status: Number(status) }] as const] : []
  }))
}

const serve = async () => {
  const headers = await siteHeaders()
  const redirects = await siteRedirects()

  const server = createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://site.test").pathname
    const redirect = redirects.get(path)

    if (redirect) {
      for (const [name, value] of headers) response.setHeader(name, value)
      response.writeHead(redirect.status, { location: redirect.to })
      response.end()

      return
    }

    // Workers static assets serve /agents from agents.html.
    const file = normalize(join(ROOT, path === "/" ? "index.html" : extname(path) ? path : `${path}.html`))
    const body = file.startsWith(ROOT) ? await readFile(file).catch(() => null) : null

    for (const [name, value] of headers) response.setHeader(name, value)
    response.statusCode = body ? 200 : 404
    response.setHeader("content-type", TYPES.get(extname(file)) ?? "application/octet-stream")
    response.end(body ?? "Not found")
  })

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))

  return server
}

const close = (server: Server) => new Promise<void>((done) => server.close(() => done()))

test("the public page shows PostJr, links to the app and fits a phone", async ({ browser }) => {
  await mkdir(OUT, { recursive: true })
  const server = await serve()
  // SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    for (const [name, width, height] of [["1440", 1440, 900], ["390", 390, 844]] as const) {
      const phone = width === 390
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: phone, isMobile: phone, reducedMotion: "reduce" })
      const page = await context.newPage()
      const problems: Array<string> = []
      page.on("console", (message) => message.type() === "error" && problems.push(message.text()))
      page.on("pageerror", (error) => problems.push(error.message))
      // Leaving for /agents cancels an image still loading; a cancel is not a broken page.
      page.on("requestfailed", (request) => request.failure()?.errorText !== "net::ERR_ABORTED" && problems.push(`${request.url()} ${request.failure()?.errorText}`))
      page.on("response", (response) => response.status() >= 400 && problems.push(`${response.status()} ${response.url()}`))

      await page.goto(origin)
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
      await expect(page.getByRole("link", { name: "PostJr", exact: true })).toBeVisible()
      await page.evaluate(() => document.fonts.ready)

      for (const name of ["Start for $0", "Sign in"]) {
        const links = page.getByRole("link", { name, exact: true })
        expect(await links.count(), name).toBeGreaterThanOrEqual(2)

        for (const link of await links.all()) {
          await expect(link, name).toHaveAttribute("href", `${APP}/`)
          await expect(link, name).toBeVisible()
        }
      }

      // The header's start button sits at the top right, level with the brand.
      const header = page.locator("header.bar")
      const start = await header.getByRole("link", { name: "Start for $0" }).boundingBox()
      const brand = await header.getByRole("link", { name: "PostJr" }).boundingBox()
      expect(start && brand && Math.abs(start.y + start.height / 2 - (brand.y + brand.height / 2)) < 8, "header start button is not level with the brand").toBe(true)
      expect(start && start.x + start.width <= width, "header start button leaves the screen").toBe(true)
      expect((await header.boundingBox())?.height ?? 999, "header wraps onto a second line").toBeLessThan(90)
      await expect(header.getByRole("link", { name: "AI agents" })).toHaveAttribute("href", "/agents")
      await expect(page.getByRole("link", { name: /Using Claude, ChatGPT or Codex/ })).toHaveAttribute("href", "/agents")
      await expect(page.locator("main")).toContainText("$0 today")
      await expect(page.locator("main")).toContainText("$29 a month for up to 6 accounts")
      await expect(page.getByRole("list", { name: "Publishes to" }).getByRole("listitem")).toHaveText(["Bluesky", "Mastodon", "X", "TikTok"])
      await expect(page.getByRole("list", { name: "Coming soon" }).getByRole("listitem")).toHaveText(["Threads", "Instagram", "Facebook", "Coming soon"])
      await expect(page.locator("body")).not.toContainText("web app")
      await expect(page.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", `${APP}/privacy`)
      await expect(page.getByRole("link", { name: "Terms" })).toHaveAttribute("href", `${APP}/terms`)
      await expect(page.getByRole("link", { name: "Deleting your data" })).toHaveAttribute("href", `${APP}/data-deletion`)
      await expect(page.getByRole("link", { name: "support@postjr.com" })).toHaveAttribute("href", "mailto:support@postjr.com")

      // Google's brand review reads the page for what the app is for and what a Google sign-in is used for.
      const about = page.locator("main")
      await expect(about).toContainText("PostJr schedules and publishes your own posts to your social accounts")
      await expect(about).toContainText("Fill it from your agent or the API")
      await expect(about).toContainText("Signing in with Google or GitHub is only used to create and sign in to your PostJr account")
      await expect(about).toContainText("no access to your Gmail, Drive or contacts")

      const shot = page.getByRole("img", { name: /week calendar/ })
      await expect(shot).toBeVisible()
      expect(await shot.evaluate((img: HTMLImageElement) => img.currentSrc)).toContain(phone ? "/calendar-390.png" : "/calendar-1440.png")
      expect(await shot.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)

      const fonts = await page.evaluate(() => [...document.fonts].flatMap((face) => (face.status === "loaded" ? [face.family] : [])))
      expect(fonts).toEqual(expect.arrayContaining(["Fraunces", "Work Sans"]))

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow, "page scrolls sideways").toBeLessThanOrEqual(0)

      await page.screenshot({ path: join(OUT, `site-${name}.png`), animations: "disabled" })
      await page.screenshot({ path: join(OUT, `site-${name}-full.png`), animations: "disabled", fullPage: true })

      // Classic / Agentic: Classic is open, Agentic shows one slot per agent and no player until a recording exists.
      const classic = page.getByRole("tab", { name: "Classic" })
      const agentic = page.getByRole("tab", { name: "Agentic" })
      await expect(classic).toHaveAttribute("aria-selected", "true")
      await expect(page.getByRole("tabpanel", { name: "Classic" })).toBeVisible()
      await expect(page.getByRole("tabpanel", { name: "Agentic" })).toBeHidden()
      await agentic.click()
      await expect(agentic).toHaveAttribute("aria-selected", "true")
      await expect(page.getByRole("tabpanel", { name: "Agentic" })).toBeVisible()
      await expect(shot).toBeHidden()

      // One video for every agent. With reduced motion it shows its poster and its own controls, and does not start.
      const video = page.locator("video#agentic-video")
      await expect(page.locator("figure.demo")).toHaveCount(1)
      await expect(video).toBeVisible()
      await expect(video).toHaveAttribute("poster", "/demos/postjr-agentic-poster.png")
      await expect(video.locator("source")).toHaveAttribute("src", "/demos/postjr-agentic.mp4")
      await expect(video).toHaveAttribute("controls", "")
      await expect(page.locator("body")).not.toContainText("Recording coming soon")
      expect(await video.evaluate((el: HTMLVideoElement) => el.paused), "the video autoplays with reduced motion").toBe(true)
      expect(await video.evaluate((el: HTMLVideoElement) => el.preload)).toBe("none")

      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "agentic tab scrolls sideways").toBeLessThanOrEqual(0)
      await page.screenshot({ path: join(OUT, `site-${name}-agentic.png`), animations: "disabled", fullPage: true })

      // Arrow keys move between tabs.
      await agentic.focus()
      await page.keyboard.press("ArrowLeft")
      await expect(classic).toHaveAttribute("aria-selected", "true")
      await expect(classic).toBeFocused()
      await expect(shot).toBeVisible()

      // The agents page: what an agent needs to connect.
      await page.goto(`${origin}/agents`)
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Connect your AI agent")
      await expect(page.getByRole("link", { name: "Start for $0" }).first()).toHaveAttribute("href", `${APP}/`)
      const doc = page.locator("main")
      await expect(doc).toContainText("https://app.postjr.com/mcp")
      await expect(doc).toContainText("claude mcp add --transport http postjr https://app.postjr.com/mcp")
      await expect(doc).toContainText("[mcp_servers.postjr]")
      await expect(doc).toContainText("codex mcp login postjr")
      await expect(doc).toContainText("Add custom MCP server")
      await expect(doc).toContainText("Bearer")
      await expect(page.getByRole("link", { name: "AI agents" }).first()).toHaveAttribute("aria-current", "page")
      // Long commands scroll inside their box, not the page.
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "agents page scrolls sideways").toBeLessThanOrEqual(0)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: join(OUT, `agents-${name}.png`), animations: "disabled", fullPage: true })

      expect(problems).toEqual([])
      await context.close()
    }

    // Without JavaScript the tabs are hidden and both panels show.
    const plain = await browser.newContext({ viewport: { width: 1440, height: 900 }, javaScriptEnabled: false })
    const bare = await plain.newPage()
    await bare.goto(origin)
    await expect(bare.getByRole("tablist")).toBeHidden()
    await expect(bare.getByRole("img", { name: /week calendar/ })).toBeVisible()
    await expect(bare.locator("figure.demo").first()).toBeVisible()
    await bare.screenshot({ path: join(OUT, "site-1440-nojs.png"), animations: "disabled", fullPage: true })
    await plain.close()

    const page = await browser.newPage()
    await page.goto(origin)
    await expect(page).toHaveTitle(/PostJr/)
    await expect(page.locator("meta[name=description]")).toHaveAttribute("content", /PostJr/)
    await expect(page.locator("meta[property='og:image']")).toHaveAttribute("content", "https://postjr.com/og.png")
    await expect(page.locator("meta[property='og:title']")).toHaveAttribute("content", /handled/)

    for (const path of ["/og.png", "/favicon.svg", "/apple-touch-icon.png", "/site.js", "/demos/postjr-agentic-poster.png"]) {
      const asset = await page.request.get(`${origin}${path}`)
      expect(asset.ok(), path).toBe(true)
    }

    // Both video files load, are real MP4s (an ftyp box) and stay small enough for a phone's data plan.
    for (const [path, limit] of [["/demos/postjr-agentic.mp4", 4_000_000], ["/demos/postjr-agentic-1280.mp4", 2_500_000]] as const) {
      const asset = await page.request.get(`${origin}${path}`)
      expect(asset.ok(), path).toBe(true)
      expect(asset.headers()["content-type"], path).toBe("video/mp4")
      const body = await asset.body()
      expect(body.subarray(4, 8).toString("latin1"), `${path} is not an MP4`).toBe("ftyp")
      expect(body.length, `${path} size`).toBeGreaterThan(100_000)
      expect(body.length, `${path} size`).toBeLessThan(limit)
    }

    // Without a reduced-motion setting, opening the Agentic tab starts the muted video (where this browser can decode H.264) and leaving it pauses it.
    const motion = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" })
    const moving = await motion.newPage()
    await moving.goto(origin)
    const demo = moving.locator("video#agentic-video")
    expect(await demo.evaluate((el: HTMLVideoElement) => el.paused), "the video starts before its tab is open").toBe(true)
    await moving.getByRole("tab", { name: "Agentic" }).click()
    await expect(demo, "the autoplaying video shows player controls").not.toHaveAttribute("controls")

    if (await demo.evaluate((el: HTMLVideoElement) => el.canPlayType('video/mp4; codecs="avc1.42E01E"') !== "")) {
      await expect.poll(() => demo.evaluate((el: HTMLVideoElement) => !el.paused && el.currentTime > 0)).toBe(true)
      expect(await demo.evaluate((el: HTMLVideoElement) => el.muted && el.loop)).toBe(true)
      await demo.click()
      expect(await demo.evaluate((el: HTMLVideoElement) => el.paused), "a click does not pause the video").toBe(true)
      await demo.click()
      await expect.poll(() => demo.evaluate((el: HTMLVideoElement) => !el.paused)).toBe(true)
      await moving.getByRole("tab", { name: "Classic" }).click()
      expect(await demo.evaluate((el: HTMLVideoElement) => el.paused), "the video keeps playing behind the other tab").toBe(true)
    }

    await motion.close()

    // Google's branding settings list postjr.com/privacy and /terms; the Site Worker sends them to the app.
    for (const path of ["/privacy", "/terms", "/data-deletion"]) {
      const moved = await page.request.get(`${origin}${path}`, { maxRedirects: 0 })
      expect(moved.status(), path).toBe(301)
      expect(moved.headers().location, path).toBe(`${APP}${path}`)
    }

    await page.close()
  } finally {
    await close(server)
  }
})
