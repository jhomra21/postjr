/**
 * The public page at postjr.com (apps/site/public), served as the Site Worker serves it: static files with the `/*` headers of its _headers file,
 * so a Content-Security-Policy that blocks the page's own fonts or images fails here and not in production.
 * Screenshots go to e2e/results/site/ (gitignored).
 *
 * Failure modes guarded against:
 * - the sign-up button or "Sign in" points anywhere but https://app.postjr.com/
 * - the footer loses Privacy (Google's brand review looks for it on the homepage), Terms, Deleting your data or the support address
 * - the page stops saying in visible text what PostJr is for (Google rejected a homepage that did not explain the app), or the privacy policy stops saying what a Google or GitHub sign-in is used for
 * - the header scrolls away, stops blurring what passes behind it, is drawn under the page, or covers a heading reached by its #anchor
 * - /privacy, /terms or /data-deletion on postjr.com stop being real pages (they are listed in Google's branding settings), or the footer links to another origin
 * - the app name "PostJr" is not visible, or the title, description, Open Graph image or favicon is missing or does not load
 * - the page scrolls sideways at 390
 * - a console error: a blocked font, a missing image, a CSP violation
 * - the Classic / Agentic tabs stop switching, lose arrow-key support, or hide both panels without JavaScript; the Agentic or Classic video is missing, is not MP4, is too big, autoplays under reduced motion, does not start with its tab, or keeps playing behind the other tab
 * - the home page, the features page or a network MCP page stops linking to the ChatGPT plugin listing
 * - /agents loses the MCP address or a client's setup step, or a script/media source is blocked by the Content-Security-Policy
 * - the header's start button wraps off the screen at 390
 * - the header or footer loses its Playbooks link, or the home page's Playbooks block lists other than two playbooks or links to one that does not exist
 * - the extra nav item wraps the header at 390 (Playbooks is hidden on a phone, like Features)
 * - resizing the window changes the header other than by showing or hiding parts: a part scales, parts touch, a link leaves out of order, or a link or Sign in is hidden while it would fit
 * - the fonts do not load (the page falls back to system type), so the check reads the loaded faces
 * - a font, site.css, site.js or a tool script loses its year-long cache, or a missing file under /fonts or /tools answers a 404 a browser keeps for a year
 * - a comparison page (/vs/*, /alternatives, /compare/*) opens without telling a buyer who should pick which product, or one of the five newest (Typefully, Hootsuite, Publer, Metricool, Zernio) is missing its H1, its sources, its footer link, its link from /alternatives, its sitemap entry, or scrolls sideways at 390
 * - every sitemap lastmod is the same day, which tells crawlers nothing about which page changed
 */
import { mkdir, readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import type { Server } from "node:http"
import type { AddressInfo } from "node:net"
import { fileURLToPath } from "node:url"
import { expect, test } from "@playwright/test"
import { PLANS, PlanIds } from "@postjr/domain/billing"
import { serveDist } from "../../apps/site/src/serve.ts"

const usd = (cents: number) => `$${cents / 100}`

const DIST = fileURLToPath(new URL("../../apps/site/dist/", import.meta.url))
const OUT = fileURLToPath(new URL("../results/site/", import.meta.url))
const APP = "https://app.postjr.com"

const serve = () => serveDist(DIST)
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

      // The hero has the start button; Sign in is the header's alone.
      for (const [name, least] of [["Start for $0", 2], ["Sign in", 1]] as const) {
        const links = page.getByRole("link", { name, exact: true })
        expect(await links.count(), name).toBeGreaterThanOrEqual(least)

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

      // On a phone the header keeps Pricing, Sign in and the start button; Features and AI agents are in the footer and the page.
      if (!phone) {
        await expect(header.getByRole("link", { name: "AI agents" })).toHaveAttribute("href", "/agents")
        await expect(header.getByRole("link", { name: "Playbooks" })).toHaveAttribute("href", "/playbooks")
      }

      await expect(page.locator("footer").getByRole("link", { name: "Playbooks" })).toHaveAttribute("href", "/playbooks")
      await expect(page.locator("footer").getByRole("link", { name: "Guides" })).toHaveAttribute("href", "/guides")
      const playbooks = page.getByRole("region", { name: "Playbooks" }).getByRole("heading", { level: 3 }).getByRole("link")
      expect(await playbooks.count(), "home Playbooks block").toBe(2)

      for (const href of await playbooks.evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""))) {
        expect(href, "home Playbooks link").toMatch(/^\/playbooks\/[a-z0-9-]+$/)
        expect((await page.request.get(`${origin}${href}`)).status(), href).toBe(200)
      }

      // The page links leave the header below 900px; a phone reaches Pricing from the footer.
      await expect((phone ? page.locator("footer") : header).getByRole("link", { name: "Pricing", exact: true })).toHaveAttribute("href", "/pricing")
      await expect(page.getByRole("link", { name: "Set up your agent →", exact: true })).toHaveAttribute("href", "/agents")
      await expect(page.locator("main")).toContainText(`from ${usd(PLANS.starter.monthlyCents)} a month`)
      const retiredReddit = await page.request.get(`${origin}/schedule-reddit-posts`, { maxRedirects: 0 })
      expect(retiredReddit.status()).toBe(301)
      expect(retiredReddit.headers().location).toBe("/")
      await expect(page.getByRole("list", { name: "Publishes to" }).getByRole("listitem")).toHaveText(["X", "Bluesky", "Mastodon", "LinkedIn", "TikTok", "YouTube Shorts", "Discord", "Telegram", "Slack"])
      await expect(page.getByRole("list", { name: "Awaiting each network's approval" }).getByRole("listitem")).toHaveText(["Threads", "Instagram", "Pinterest", "Awaiting approval"])

      // The FAQ is closed, so read the answer's text, not what is visible.
      const answer = (await page.locator("details", { hasText: "Which networks does PostJr publish to?" }).locator("p").textContent()) ?? ""
      const [published = "", awaiting = ""] = answer.split(". ")
      expect(published, "FAQ names Discord and Slack as published to").toMatch(/Discord.*Slack/)
      expect(awaiting, "FAQ does not list Discord as awaiting approval").not.toContain("Discord")
      expect(answer, "FAQ says the networks are awaiting approval").toContain("Threads, Instagram and Pinterest are built. Connecting an account opens once each network approves PostJr's app. TikTok posts reach your TikTok inbox as drafts")
      expect(published, "FAQ names TikTok, as drafts").toContain("TikTok drafts")
      await expect(page.locator("body")).not.toContainText("web app")
      await expect(page.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy")
      await expect(page.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms")
      await expect(page.getByRole("link", { name: "Deleting your data" })).toHaveAttribute("href", "/data-deletion")
      await expect(page.getByRole("link", { name: "support@postjr.com" })).toHaveAttribute("href", "mailto:support@postjr.com")

      // Google's brand review reads the page for what the app is for; what a Google sign-in is used for is in the privacy policy.
      await expect(page.locator("main")).toContainText("PostJr is a social media scheduler for creators and small businesses")

      // The agent link stays under the middle of its sentence when it wraps on a narrow screen.
      const door = (await page.locator(".door").boundingBox())!
      const go = (await page.locator(".door-go").boundingBox())!
      const sentence = (await page.locator(".door-text").boundingBox())!

      if (go.y >= sentence.y + sentence.height - 1) expect(Math.abs(go.x + go.width / 2 - (door.x + door.width / 2)), "Set up your agent is centred").toBeLessThanOrEqual(2)

      // The Classic video is behind its tab; the Agentic video is open first. With reduced motion neither starts.
      const classicVideo = page.locator("video#classic-video")
      await page.getByRole("tab", { name: "Classic" }).click()
      await expect(classicVideo).toBeVisible()
      await expect(classicVideo).toHaveAttribute("poster", "/demos/postjr-classic-poster.png")
      await expect(classicVideo.locator("source")).toHaveAttribute("src", "/demos/postjr-classic.mp4")
      await expect(classicVideo).toHaveAttribute("data-small", "/demos/postjr-classic-1280.mp4")
      await expect(classicVideo).toHaveAttribute("controls", "")
      expect(await classicVideo.evaluate((el: HTMLVideoElement) => el.paused), "the Classic video autoplays with reduced motion").toBe(true)

      await page.getByRole("tab", { name: "Agentic" }).click()

      const fonts = await page.evaluate(() => [...document.fonts].flatMap((face) => (face.status === "loaded" ? [face.family] : [])))
      expect(fonts).toEqual(expect.arrayContaining(["Fraunces", "Work Sans"]))

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow, "page scrolls sideways").toBeLessThanOrEqual(0)

      await page.screenshot({ path: join(OUT, `site-${name}.png`), animations: "disabled" })
      await page.screenshot({ path: join(OUT, `site-${name}-full.png`), animations: "disabled", fullPage: true })

      // Agentic / Classic: Agentic is open first; Classic shows its own video.
      const classic = page.getByRole("tab", { name: "Classic" })
      const agentic = page.getByRole("tab", { name: "Agentic" })
      await expect(agentic).toHaveAttribute("aria-selected", "true")
      await expect(page.getByRole("tabpanel", { name: "Agentic" })).toBeVisible()
      await expect(page.getByRole("tabpanel", { name: "Classic" })).toBeHidden()
      await classic.click()
      await expect(page.getByRole("tabpanel", { name: "Classic" })).toBeVisible()
      await agentic.click()
      await expect(agentic).toHaveAttribute("aria-selected", "true")
      await expect(page.getByRole("tabpanel", { name: "Agentic" })).toBeVisible()
      await expect(classicVideo).toBeHidden()

      // One video for every agent. With reduced motion it shows its poster and its own controls, and does not start.
      const video = page.locator("video#agentic-video")
      await expect(page.locator("figure.demo")).toHaveCount(2)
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
      await expect(classicVideo).toBeVisible()

      // The agents page: what an agent needs to connect.
      await page.goto(`${origin}/agents`)
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Schedule social posts from Claude, ChatGPT or Codex")
      await expect(page.getByRole("link", { name: "Start for $0" }).first()).toHaveAttribute("href", `${APP}/`)
      const doc = page.locator("main")
      await expect(doc).toContainText("https://app.postjr.com/mcp")
      await expect(doc).toContainText("claude mcp add --transport http postjr https://app.postjr.com/mcp")
      await expect(doc).toContainText("[mcp_servers.postjr]")
      await expect(doc).toContainText("codex mcp login postjr")
      await expect(doc).toContainText("Add custom MCP server")
      await expect(page.getByRole("link", { name: "PostJr in ChatGPT's plugins" })).toHaveAttribute("href", "https://chatgpt.com/plugins/plugin_asdk_app_6afa38bd175c8191a62e09581cf534df")
      await expect(doc).toContainText("Bearer")

      // The awesome-remote-mcp-servers list requires a link from our own site to the Glama listing.
      await expect(page.getByRole("link", { name: "Glama" })).toHaveAttribute("href", "https://glama.ai/mcp/connectors/com.postjr/postjr")

      for (const client of ["Perplexity", "Mistral Le Chat", "Manus"]) await expect(page.getByRole("heading", { level: 2, name: client })).toBeVisible()

      await expect(page.getByRole("link", { name: "AI agents" }).first()).toHaveAttribute("href", "/agents")
      // Long commands scroll inside their box, not the page.
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "agents page scrolls sideways").toBeLessThanOrEqual(0)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: join(OUT, `agents-${name}.png`), animations: "disabled", fullPage: true })

      // ChatGPT and Codex users find the plugin listing (one listing serves both) from the home page's agent card, the features page and each network's MCP page.
      for (const [path, name] of [["/", "ChatGPT"], ["/", "Codex"], ["/features", "ChatGPT plugin"], ["/mcp/mastodon", "install the PostJr plugin"]] as const) {
        await page.goto(`${origin}${path}`)
        await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute("href", "https://chatgpt.com/plugins/plugin_asdk_app_6afa38bd175c8191a62e09581cf534df")
      }

      expect(problems).toEqual([])
      await context.close()
    }

    // Without JavaScript the tabs are hidden and both panels show.
    const plain = await browser.newContext({ viewport: { width: 1440, height: 900 }, javaScriptEnabled: false })
    const bare = await plain.newPage()
    await bare.goto(origin)
    await expect(bare.getByRole("tablist")).toBeHidden()
    await expect(bare.locator("figure.demo")).toHaveCount(2)
    await expect(bare.locator("figure.demo").first()).toBeVisible()
    await expect(bare.locator("figure.demo").last()).toBeVisible()
    await bare.screenshot({ path: join(OUT, "site-1440-nojs.png"), animations: "disabled", fullPage: true })
    await plain.close()

    const page = await browser.newPage()
    await page.goto(origin)
    await expect(page).toHaveTitle(/PostJr/)
    await expect(page.locator("meta[name=description]")).toHaveAttribute("content", /from \$29 a month/)
    await expect(page.locator("meta[property='og:image']")).toHaveAttribute("content", "https://postjr.com/og.png")
    await expect(page.locator("meta[property='og:title']")).toHaveAttribute("content", /handled/)

    for (const path of ["/og.png", "/favicon.svg", "/apple-touch-icon.png", "/site.js", "/demos/postjr-agentic-poster.png", "/demos/postjr-classic-poster.png"]) {
      const asset = await page.request.get(`${origin}${path}`)
      expect(asset.ok(), path).toBe(true)
    }

    // Every video file loads, is a real MP4 (an ftyp box) and stays small enough for a phone's data plan.
    for (const [path, limit] of [["/demos/postjr-agentic.mp4", 4_000_000], ["/demos/postjr-agentic-1280.mp4", 2_500_000], ["/demos/postjr-classic.mp4", 4_000_000], ["/demos/postjr-classic-1280.mp4", 2_500_000]] as const) {
      const asset = await page.request.get(`${origin}${path}`)
      expect(asset.ok(), path).toBe(true)
      expect(asset.headers()["content-type"], path).toBe("video/mp4")
      const body = await asset.body()
      expect(body.subarray(4, 8).toString("latin1"), `${path} is not an MP4`).toBe("ftyp")
      expect(body.length, `${path} size`).toBeGreaterThan(100_000)
      expect(body.length, `${path} size`).toBeLessThan(limit)
    }

    // Without a reduced-motion setting, the Agentic tab is open on load and its muted video starts (where this browser can decode H.264); leaving the tab pauses it.
    const motion = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" })
    const moving = await motion.newPage()
    await moving.goto(origin)
    const demo = moving.locator("video#agentic-video")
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
      const classicDemo = moving.locator("video#classic-video")
      await expect.poll(() => classicDemo.evaluate((el: HTMLVideoElement) => !el.paused && el.currentTime > 0), "the Classic video does not start with its tab").toBe(true)
      await moving.getByRole("tab", { name: "Agentic" }).click()
      expect(await classicDemo.evaluate((el: HTMLVideoElement) => el.paused), "the Classic video keeps playing behind the other tab").toBe(true)
    }

    await motion.close()

    // Google's branding settings list postjr.com/privacy and /terms: they are pages here, not redirects, and the footer reaches each one on the same origin.
    for (const [path, heading, text] of [["/privacy", "Privacy", "What PostJr keeps"], ["/terms", "Terms", "provided as is, without warranty"], ["/data-deletion", "Deleting your data", "One connected account:"]] as const) {
      const response = await page.goto(`${origin}${path}`)
      expect(response?.status(), path).toBe(200)
      await expect(page.getByRole("heading", { level: 1, name: heading }), path).toBeVisible()
      await expect(page.locator("main"), path).toContainText(text)

      for (const [name, href] of [["Privacy", "/privacy"], ["Terms", "/terms"], ["Deleting your data", "/data-deletion"]] as const) {
        const link = page.locator("footer").getByRole("link", { name, exact: true })
        await expect(link, path).toHaveAttribute("href", href)
        expect(new URL((await link.evaluate((a: HTMLAnchorElement) => a.href)), origin).origin, `${path} footer ${name}`).toBe(origin)
      }

      await page.screenshot({ path: join(OUT, `legal${path.replace("/", "-")}.png`), fullPage: true, animations: "disabled" })
    }

    // YouTube API Services review: the policy names the API, links Google's policy, says what is stored and why, how to revoke, when it goes, and who to ask.
    await page.goto(`${origin}/privacy`)
    const privacy = page.locator("main")
    await expect(privacy.getByRole("heading", { level: 2, name: "YouTube" })).toBeVisible()
    await expect(privacy).toContainText("YouTube API Services")
    await expect(privacy.getByRole("link", { name: "Google Privacy Policy" })).toHaveAttribute("href", "https://policies.google.com/privacy")
    await expect(privacy.getByRole("link", { name: "YouTube Terms of Service" })).toHaveAttribute("href", "https://www.youtube.com/t/terms")
    // Revoking: Google's own page, by its exact address, in place of the old security.google.com link.
    await expect(privacy.getByRole("link", { name: "https://myaccount.google.com/connections?filters=3,4&hl=en" })).toHaveAttribute("href", "https://myaccount.google.com/connections?filters=3,4&hl=en")
    await expect(privacy.locator('a[href*="security.google.com"]')).toHaveCount(0)
    await expect(privacy.getByRole("link", { name: "Deleting your data" }).first()).toHaveAttribute("href", "/data-deletion")

    for (const stored of ["PostJr accesses, collects, stores and uses the following YouTube API Data", "channel's id, handle, name and picture", "ids of the videos PostJr uploaded", "subscriber count", "view, like and comment counts", "OAuth tokens", "revokes PostJr's access at Google", "within 30 days"]) await expect(privacy).toContainText(stored)
    // The read schedule and the 30-day limit on YouTube numbers (III.E.4), and the three ways to delete (III.A.2h).
    await expect(privacy).toContainText("six times in its first 30 days, then every 7 days")
    await expect(privacy).toContainText("It deletes any YouTube number, a video's counts or your subscriber count, once it is more than 30 days old, so it never keeps or shows one for longer than 30 days.")
    await expect(privacy.getByRole("list").filter({ hasText: "Disconnect the channel in PostJr" }).getByRole("listitem")).toHaveCount(3)
    await expect(privacy.getByRole("link", { name: "support@postjr.com" }).first()).toHaveAttribute("href", "mailto:support@postjr.com")
    await expect(privacy).toContainText("You can also remove PostJr's access at any time on Google's security settings page:")
    // Google's OAuth verification requires the policy to name how sensitive data is protected.
    await expect(privacy.getByRole("heading", { name: "How PostJr protects your data" })).toBeVisible()
    await expect(privacy).toContainText("encrypted with AES-256-GCM")
      await expect(privacy).toContainText("If you sign in with Google or GitHub: your name and email")
      await expect(privacy).toContainText("no access to your Gmail, Drive or contacts")
    await expect(privacy.getByRole("link", { name: "support@postjr.com" }).last()).toHaveAttribute("href", "mailto:support@postjr.com")
    await expect(privacy).not.toContainText("whoever runs this PostJr")

    // TikTok's app review reads the policy for what is stored from TikTok, how to revoke, and that nothing is shared or used for ads.
    await expect(privacy.getByRole("heading", { level: 2, name: "TikTok" })).toBeVisible()
    await expect(privacy.getByRole("link", { name: "TikTok's Privacy Policy" })).toHaveAttribute("href", "https://www.tiktok.com/legal/page/global/privacy-policy/en")

    for (const said of ["user.info.basic", "video.publish", "video.upload", "id, username and display name", "does not keep your TikTok picture", "Disconnect", "does not share TikTok data with anyone", "Gemini API", "Cloudflare Workers AI", "Last updated: 9 December 2026"]) await expect(privacy).toContainText(said)

    // Anthropic's and OpenAI's directory reviews read the policy for what a connected AI app can reach and how to revoke it.
    await expect(privacy.getByRole("heading", { level: 2, name: "AI apps you connect" })).toBeVisible()

    for (const said of ["https://app.postjr.com/mcp", "Claude, ChatGPT, Codex", "publication results and errors", "cannot create or remove API keys", "does not receive or keep your conversation", "that app's own privacy policy", "beside API keys"]) await expect(privacy).toContainText(said)

    await page.goto(`${origin}/terms`)
    await expect(page.locator("main").getByRole("link", { name: "YouTube Terms of Service" })).toHaveAttribute("href", "https://www.youtube.com/t/terms")
    await expect(page.locator("main")).toContainText("When you use PostJr's YouTube features you agree to be bound by the")
    await expect(page.locator("main").getByRole("link", { name: "TikTok's Terms of Service" })).toHaveAttribute("href", "https://www.tiktok.com/legal/page/global/terms-of-service/en")
    await expect(page.locator("main").getByRole("link", { name: "Music Usage Confirmation" })).toHaveAttribute("href", "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en")
    await expect(page.locator("main").getByRole("link", { name: "Branded Content Policy" })).toHaveAttribute("href", "https://www.tiktok.com/legal/page/global/bc-policy/en")
    await expect(page.locator("main")).toContainText("Last updated: 4 December 2026")

    await page.goto(`${origin}/data-deletion`)
    await expect(page.locator("main")).toContainText("revokes PostJr's access at Google")
    await expect(page.locator("main").getByRole("link", { name: "https://myaccount.google.com/connections?filters=3,4&hl=en" })).toHaveAttribute("href", "https://myaccount.google.com/connections?filters=3,4&hl=en")

    await page.close()
  } finally {
    await close(server)
  }
})

test("no built page calls TikTok, Pinterest, Threads or Instagram coming soon, or says PostJr cannot publish to them", async () => {
  const files = (await readdir(DIST, { recursive: true })).filter((name) => /\.(html|txt|md|xml|json)$/.test(name))
  expect(files.length, "built pages found").toBeGreaterThan(20)

  for (const name of files) {
    const body = await readFile(join(DIST, name), "utf8")
    expect(body, name).not.toMatch(/coming soon/i)
    expect(body, name).not.toMatch(/cannot publish to (TikTok|Pinterest|Threads|Instagram)/i)
    // YouTube approved PostJr's quota on 2026-12-22, and PostJr reads YouTube's numbers too.
    expect(body, name).not.toMatch(/audit is still pending/i)
    // TikTok approved the app on 2026-12-23, so only its audit for public posts is left to wait for.
    expect(body, name).not.toMatch(/TikTok approves PostJr|TikTok[^.]* built (and|but)[^.]*connect/i)
    expect(body, name).not.toMatch(/PostJr reads [^.]*\bX, Bluesky and Mastodon\b/)
    // A sentence that lists where else PostJr posts names YouTube Shorts too.
    expect(body, name).not.toMatch(/also posts? to (?![^.]*YouTube)[^.]*Discord/)
  }

  const shorts = await readFile(join(DIST, "schedule-youtube-shorts", "index.html"), "utf8").catch(() => readFile(join(DIST, "schedule-youtube-shorts.html"), "utf8"))
  expect(shorts).toContain("PostJr sends up to 10 Shorts a day to one channel.")

  const tiktok = await readFile(join(DIST, "schedule-tiktok-posts", "index.html"), "utf8").catch(() => readFile(join(DIST, "schedule-tiktok-posts.html"), "utf8"))
  expect(tiktok).toContain("Start for $0")
  expect(tiktok).toContain("Posting straight to a public profile is not open yet.")
})

test("build files are kept for a year, and a missing one is a 404 nobody keeps", async ({ request }) => {
  const server = await serve()
  // SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    for (const path of ["/fonts/fraunces-latin.woff2", "/fonts/work-sans-latin.woff2", "/site.css", "/site.js", "/tools/character-counter.js", "/tools/mastodon-limits.js", "/tools/mastodon-instances.js"]) {
      const file = await request.get(`${origin}${path}`)
      expect(file.status(), path).toBe(200)
      expect(file.headers()["cache-control"], path).toBe("public, max-age=31536000, immutable")
    }

    for (const path of ["/fonts/not-there.woff2", "/tools/not-there.js"]) {
      const missing = await request.get(`${origin}${path}`)
      expect(missing.status(), path).toBe(404)
      expect(missing.headers()["cache-control"] ?? "", path).not.toContain("immutable")
    }
  } finally {
    await close(server)
  }
})

test("the pricing page shows each plan's price and account count and fits a phone", async ({ browser }) => {
  await mkdir(OUT, { recursive: true })
  const server = await serve()
  // SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    for (const [name, width, height] of [["1440", 1440, 900], ["390", 390, 844]] as const) {
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" })
      await page.goto(`${origin}/pricing`)
      await page.evaluate(() => document.fonts.ready)
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Three plans, from $29 a month")

      const boxes = []

      for (const id of PlanIds) {
        const p = PLANS[id]
        const card = page.getByRole("region", { name: p.name, exact: true })
        await expect(card).toContainText(`${usd(p.monthlyCents)} a month`)
        await expect(card).toContainText(`${usd(p.yearlyCents)} a year`)
        await expect(card).toContainText(`Up to ${p.accounts} connected accounts`)
        await expect(card).toContainText(`every ${p.metricsRefreshMinutes} minutes`)
        await expect(card.getByRole("link", { name: `Start for $0 on ${p.name}` })).toHaveAttribute("href", `${APP}/`)
        boxes.push(await card.boundingBox())
      }

      // Side by side on a desktop, stacked on a phone.
      const [a, b, c] = boxes
      expect(a?.y === b?.y && b?.y === c?.y, `${name} cards share a row`).toBe(width === 1440)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} scrolls sideways`).toBe(true)
      await page.screenshot({ path: join(OUT, `pricing-${name}.png`), fullPage: true, animations: "disabled" })
      await page.close()
    }
  } finally {
    await close(server)
  }
})




const NEW_VS = [
  ["/vs/typefully", "A Typefully alternative for Bluesky and Mastodon: PostJr vs Typefully", "PostJr vs Typefully"],
  ["/vs/hootsuite", "A Hootsuite alternative that costs less: PostJr vs Hootsuite", "PostJr vs Hootsuite"],
  ["/vs/publer", "A Publer alternative with an API: PostJr vs Publer", "PostJr vs Publer"],
  ["/vs/metricool", "A Metricool alternative: PostJr vs Metricool", "PostJr vs Metricool"],
  ["/vs/zernio", "A Zernio (Late) alternative: PostJr vs Zernio", "PostJr vs Zernio"],
] as const

const OLD_COMPARISONS = ["/vs/buffer", "/vs/postiz", "/vs/post-bridge", "/alternatives", "/compare/mcp-schedulers", "/compare/postiz-vs-post-bridge"]

test("the comparison pages answer who should pick what, the new ones are linked and listed, and the sitemap dates pages apart", async ({ browser, request }) => {
  await mkdir(OUT, { recursive: true })
  const server = await serve()
  // SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    const sitemap = await (await request.get(`${origin}/sitemap.xml`)).text()
    const lastmods = new Map([...sitemap.matchAll(/<loc>https:\/\/postjr\.com([^<]*)<\/loc><lastmod>([^<]+)<\/lastmod>/g)].map((m) => [m[1] ?? "", m[2] ?? ""] as const))
    expect(new Set(lastmods.values()).size, "every sitemap lastmod is the same day").toBeGreaterThan(1)

    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" })

    for (const path of [...OLD_COMPARISONS, ...NEW_VS.map(([p]) => p)]) {
      const response = await page.goto(`${origin}${path}`)
      expect(response?.status(), path).toBe(200)
      expect(lastmods.has(path), `${path} is in the sitemap`).toBe(true)
      // The first paragraph under the title tells a buyer who should pick which product.
      await expect(page.locator("main .lede"), `${path} opens without saying who should pick what`).toContainText(/\bPick\b/)

      if (path !== "/compare/postiz-vs-post-bridge") await expect(page.locator("main .lede"), path).toContainText(/Pick PostJr/)
    }

    for (const [path, heading, footer] of NEW_VS) {
      for (const [name, width, height] of [["1440", 1440, 900], ["390", 390, 844]] as const) {
        await page.setViewportSize({ width, height })
        await page.goto(`${origin}${path}`)
        await page.evaluate(() => document.fonts.ready)
        await expect(page.getByRole("heading", { level: 1 }), path).toHaveText(heading)
        await expect(page.locator("main"), path).toContainText("Side by side")
        expect(await page.locator("section[aria-labelledby=sources] a[rel=noopener]").count(), `${path} has no source links`).toBeGreaterThanOrEqual(1)

        for (const href of await page.locator("section[aria-labelledby=sources] a[rel=noopener]").evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""))) expect(href, `${path} source`).toMatch(/^https:\/\//)

        await expect(page.locator("footer").getByRole("link", { name: footer, exact: true }), `${path} footer link`).toHaveAttribute("href", path)
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path} scrolls sideways at ${name}`).toBeLessThanOrEqual(0)
        await page.screenshot({ path: join(OUT, `vs${path.slice(3)}-${name}.png`), fullPage: true, animations: "disabled" })
      }

      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`${origin}/alternatives`)
      await expect(page.locator("main").getByRole("link", { name: footer, exact: true }), `/alternatives links to ${path}`).toHaveAttribute("href", path)
    }

    await page.close()
  } finally {
    await close(server)
  }
})

const BEST = [
  ["/best/social-media-scheduler-api", "Best social media schedulers with an API (2026)", "Best schedulers with an API", "10 December 2026"],
  ["/best/bluesky-mastodon-scheduler", "Best tools to schedule posts to Bluesky and Mastodon (2026)", "Best for Bluesky and Mastodon", "10 December 2026"],
  ["/best/cheap-social-media-scheduler", "Cheapest social media schedulers with MCP, for a few accounts (2026)", "Best cheap schedulers", "10 December 2026"],
  ["/best/social-media-scheduler-for-agencies", "Social media scheduler for agencies: 7 tools compared at 30 accounts (2026)", "Best for agencies", "30 December 2026"],
  ["/best/social-media-scheduler-under-30", "Best social media schedulers under $30 a month for 6 accounts (2026)", "Best under $30", "22 December 2026"],
] as const

test("the ranked lists name their pick first, disclose who wrote them, date their sources, and are linked from the footer and /alternatives", async ({ browser, request }) => {
  const server = await serve()
  // SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    const sitemap = await (await request.get(`${origin}/sitemap.xml`)).text()
    const llms = await (await request.get(`${origin}/llms.txt`)).text()
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" })

    for (const [path, heading, footer, readDate] of BEST) {
      await page.goto(`${origin}${path}`)
      await expect(page.getByRole("heading", { level: 1 }), path).toHaveText(heading)
      await expect(page.locator("main .lede a").first(), `${path} names PostJr and links it in the first sentence`).toHaveText("PostJr")
      await expect(page.locator("main .note"), `${path} drops the disclosure`).toContainText("We make PostJr, so read this with that in mind")
      await expect(page.locator("main"), `${path} drops its date`).toContainText(readDate)
      expect(await page.locator("main h3").count(), `${path} ranks fewer than 5 tools`).toBeGreaterThanOrEqual(5)
      await expect(page.locator("main h3").first(), `${path} does not rank PostJr first`).toHaveText("1. PostJr")
      expect(await page.locator(".faq details").count(), `${path} FAQ size`).toBeGreaterThanOrEqual(3)
      expect(await page.locator("main").innerText(), `${path} has a dash that reads as a tell`).not.toMatch(/[\u2013\u2014]/)
      expect(await page.locator("section[aria-labelledby=sources] a[rel=noopener]").count(), `${path} has no source links`).toBeGreaterThanOrEqual(8)
      expect(sitemap, `${path} is in the sitemap`).toContain(`<loc>https://postjr.com${path}</loc>`)
      expect(llms, `${path} is in llms.txt`).toContain(`(https://postjr.com${path})`)
      await expect(page.locator("footer").getByRole("link", { name: footer, exact: true }), `${path} footer link`).toHaveAttribute("href", path)

      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(`${origin}${path}`)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path} scrolls sideways at 390`).toBeLessThanOrEqual(0)
      await page.setViewportSize({ width: 1440, height: 900 })

      await page.goto(`${origin}/alternatives`)
      await expect(page.locator("main").getByRole("link", { name: footer.toLowerCase(), exact: true }), `/alternatives links to ${path}`).toHaveAttribute("href", path)
    }

    await page.close()
  } finally {
    await close(server)
  }
})

/** The header's visible parts, left to right: the brand, then at the right the links that show, Sign in and the start button. */
type Part = { readonly name: string; readonly x: number; readonly w: number; readonly h: number }

/** The parts that may leave, in the order they come back as the window widens; the gap each one adds beside it. */
const OPTIONAL = [["Sign in", 16], ["Features", 24], ["Pricing", 24], ["AI agents", 24], ["Playbooks", 24]] as const

/** The header's least gap between the brand and the right-hand group. */
const BAR_GAP = 24

/**
 * What is wrong with the header at one width: a part whose size differs from its size at the widest window (sizes are
 * fixed, never scaled), a part past the header's right edge, two parts closer than 8px, a part shown while one that comes back before it is hidden, or a
 * hidden part that would fit in the room left.
 */
const headerFaults = (width: number, parts: ReadonlyArray<Part>, sizes: ReadonlyMap<string, Part>, edge: number): Array<string> => {
  const resized = parts.flatMap((p) => {
    const first = sizes.get(p.name)

    return first && (Math.abs(p.w - first.w) > 0.5 || Math.abs(p.h - first.h) > 0.5) ? [`${width}px ${p.name} is ${p.w.toFixed(1)}x${p.h.toFixed(1)}, was ${first.w.toFixed(1)}x${first.h.toFixed(1)}`] : []
  })

  const last = parts.at(-1)
  const overflow = last && last.x + last.w > edge + 0.5 ? [`${width}px ${last.name} ends at ${(last.x + last.w).toFixed(1)}, past the header's edge at ${edge.toFixed(1)}`] : []
  const touching = parts.slice(1).flatMap((p, i) => (p.x < parts[i]!.x + parts[i]!.w + 8 ? [`${width}px ${p.name} is within 8px of ${parts[i]!.name}`] : []))

  const shown = new Set(parts.map((p) => p.name))
  const showing = OPTIONAL.map(([name]) => shown.has(name))
  const outOfOrder = showing.some((on, i) => on && showing.slice(0, i).includes(false)) ? [`${width}px shows ${OPTIONAL.flatMap(([n], i) => (showing[i] ? [n] : [])).join(", ")} out of order`] : []

  const next = OPTIONAL.find(([name]) => !shown.has(name))
  // The only free space is between the brand and the part after it.
  const [brand, after] = parts
  const room = brand && after ? after.x - (brand.x + brand.w) - BAR_GAP : 0
  const need = next ? (sizes.get(next[0])?.w ?? Infinity) + next[1] : Infinity
  const unused = room >= need + 1 ? [`${width}px hides ${next![0]} with ${room.toFixed(1)}px free, it needs ${need.toFixed(1)}px`] : []

  return [...resized, ...overflow, ...touching, ...outOfOrder, ...unused]
}

test("resizing the window changes the header only by the parts that show", async ({ browser }) => {
  const server = await serve()
  // SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    const page = await browser.newPage({ viewport: { width: 1500, height: 600 }, reducedMotion: "reduce" })
    await page.goto(origin)
    await page.evaluate(() => document.fonts.ready)

    const measure = (): Promise<Array<Part>> =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>(".bar .brand, .bar .nav-link, .bar .button")].flatMap((el) => {
          const r = el.getBoundingClientRect()

          return el.offsetParent === null ? [] : [{ name: el.textContent?.trim() ?? "", x: r.x, w: r.width, h: r.height }]
        }),
      )

    const edge = () => page.locator(".bar").evaluate((bar) => bar.getBoundingClientRect().right)
    const sizes = new Map((await measure()).map((p) => [p.name, p]))
    const faults: Array<string> = []

    for (let width = 1498; width >= 320; width -= 2) {
      await page.setViewportSize({ width, height: 600 })
      faults.push(...headerFaults(width, await measure(), sizes, await edge()))
    }

    expect(faults).toEqual([])
    await page.close()
  } finally {
    await close(server)
  }
})

test("the header stays at the top while the page scrolls under it, blurred, and an anchor lands below it", async ({ browser }) => {
  const server = await serve()
  // SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    for (const [name, width, height] of [["1440", 1440, 900], ["390", 390, 844]] as const) {
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" })
      await page.goto(`${origin}/pricing`)
      const bar = page.locator(".bar-wrap")
      await page.mouse.wheel(0, 1500)
      await expect.poll(() => page.evaluate(() => scrollY), name).toBeGreaterThan(1000)
      const box = (await bar.boundingBox())!
      expect(box.y, `${name}: the header stays at the top`).toBe(0)
      expect(box.width, `${name}: the header band spans the window`).toBeGreaterThanOrEqual(width - 20)
      expect(await bar.evaluate((el) => getComputedStyle(el).backdropFilter), name).toContain("blur")
      // The header is drawn over the page, not under it.
      const top = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest(".bar-wrap") !== null, [width / 2, box.height / 2])
      expect(top, `${name}: the header is on top`).toBe(true)
      // A link to a heading on the page leaves it below the header, not under it.
      await page.goto(`${origin}/pricing#faq-title`)
      const heading = (await page.locator("#faq-title").boundingBox())!
      expect(heading.y, `${name}: the anchored heading clears the header`).toBeGreaterThanOrEqual((await bar.boundingBox())!.height)
      await page.screenshot({ path: join(OUT, `sticky-header-${name}.png`), clip: { x: 0, y: 0, width, height: 200 } })
      await page.close()
    }
  } finally {
    await close(server)
  }
})
