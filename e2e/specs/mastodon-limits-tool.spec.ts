/**
 * The Mastodon server limits lookup on postjr.com (apps/site, /tools/mastodon-server-limits), served as the Site Worker serves it.
 * The Mastodon server is faked with Playwright routes, so nothing leaves the machine. Screenshots go to e2e/results/site/ (gitignored).
 *
 * Failure modes guarded against:
 * - the page's Content-Security-Policy blocks the request to a server (connect-src 'self'), or every other page gets the looser policy
 * - a server that reports its own limits is shown the defaults (500) instead, or a default value is not marked as one
 * - a server with no /api/v2/instance is not retried at /api/v1/instance, or a length reported as max_toot_chars is lost
 * - a server the browser cannot read (CORS, down) leaves the page silent or throws, instead of saying so and naming the likely causes
 * - an address that cannot be a server (no dot, http, a path with credentials) sends a request anyway
 * - a pasted handle (@name@server) or address with a path is not reduced to the server's host
 * - a script error or the page scrolling sideways at 390
 */
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import type { Server } from "node:http"
import type { AddressInfo } from "node:net"
import { fileURLToPath } from "node:url"
import { expect, test } from "@playwright/test"
import { serveDist } from "../../apps/site/src/serve.ts"

const DIST = fileURLToPath(new URL("../../apps/site/dist/", import.meta.url))
const OUT = fileURLToPath(new URL("../results/site/", import.meta.url))
const close = (server: Server) => new Promise<void>((done) => server.close(() => done()))

test("the lookup shows a server's own limits, falls back to v1, and explains a server it cannot read", async ({ browser }) => {
  await mkdir(OUT, { recursive: true })
  const server = await serveDist(DIST)
  // SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    for (const [name, width, height] of [["1440", 1440, 900], ["390", 390, 844]] as const) {
      const context = await browser.newContext({ viewport: { width, height } })
      const page = await context.newPage()
      const problems: Array<string> = []
      const asked: Array<string> = []
      page.on("pageerror", (error) => problems.push(error.message))
      page.on("console", (message) => message.type() === "error" && !message.text().includes("Failed to load resource") && problems.push(message.text()))

      const cors = { "access-control-allow-origin": "*", "content-type": "application/json" }

      await page.route("https://big.example.social/**", (route) => {
        asked.push(route.request().url())

        return route.fulfill({
          headers: cors,
          body: JSON.stringify({ title: "Big Social", version: "4.3.0", configuration: { statuses: { max_characters: 1500, max_media_attachments: 6, characters_reserved_per_url: 23 }, media_attachments: { image_size_limit: 10_485_760, video_size_limit: 41_943_040 } } }),
        })
      })

      await page.route("https://old.example.social/**", (route) => {
        asked.push(route.request().url())

        return route.request().url().endsWith("/api/v2/instance") ? route.fulfill({ status: 404, headers: cors, body: "{}" }) : route.fulfill({ headers: cors, body: JSON.stringify({ title: "Old", version: "2.8.0 compatible", max_toot_chars: 5000 }) })
      })

      await page.route("https://closed.example.social/**", (route) => route.abort("failed"))
      await page.route("https://not-mastodon.example.social/**", (route) => route.fulfill({ headers: cors, body: JSON.stringify(["not", "an", "instance"]) }))

      const response = await page.goto(`${origin}/tools/mastodon-server-limits`)
      const csp = response?.headers()["content-security-policy"] ?? ""
      expect(csp, "this page may reach a server").toContain("connect-src https:")
      expect(csp, "the loosened policy keeps the rest").toContain("default-src 'none'")
      expect((await page.request.get(`${origin}/tools/character-counter`)).headers()["content-security-policy"], "other pages keep connect-src 'self'").toContain("connect-src 'self'")

      const input = page.getByLabel("Mastodon server")
      const look = page.getByRole("button", { name: "Look up limits" })
      const table = page.locator("#result")

      // A server that reports its own limits. A pasted handle becomes its host.
      await input.fill("@me@big.example.social")
      await look.click()
      await expect(page.locator("#status")).toContainText("Limits read from big.example.social")
      await expect(table.getByRole("row", { name: /Post length/ })).toContainText("1,500 characters")
      await expect(table.getByRole("row", { name: /Post length/ })).not.toContainText("default")
      await expect(table.getByRole("row", { name: /Images or videos/ })).toContainText("6")
      await expect(table.getByRole("row", { name: /Characters a link/ })).toContainText("23 (Mastodon's default)")
      await expect(table.getByRole("row", { name: /Image file size/ })).toContainText("10 MB")
      await expect(table.getByRole("row", { name: /Video file size/ })).toContainText("40 MB")
      await expect(table.getByRole("row", { name: /Read from/ })).toContainText("https://big.example.social/api/v2/instance")
      expect(asked.every((u) => u.startsWith("https://big.example.social/api/v2/instance")), "a handle is reduced to its host").toBe(true)
      await page.screenshot({ path: join(OUT, `mastodon-limits-${name}.png`), fullPage: true, animations: "disabled" })

      // A server with no v2 document is asked for v1, and a length reported as max_toot_chars is read.
      await input.fill("https://old.example.social/about")
      await look.click()
      await expect(table.getByRole("row", { name: /Post length/ })).toContainText("5,000 characters")
      await expect(table.getByRole("row", { name: /Read from/ })).toContainText("/api/v1/instance")
      await expect(table.getByRole("row", { name: /Image file size/ })).toContainText("Not reported")

      // A server the browser cannot read: the table is hidden and the message names the causes.
      await input.fill("closed.example.social")
      await look.click()
      await expect(page.locator("#status")).toContainText("could not read closed.example.social")
      await expect(page.locator("#status")).toContainText("CORS")
      await expect(table).toBeHidden()

      await input.fill("not-mastodon.example.social")
      await look.click()
      await expect(page.locator("#status")).toContainText("not with a Mastodon instance document")
      await expect(table).toBeHidden()

      // Addresses that cannot be a server never leave the page.
      const before = asked.length

      for (const bad of ["localhost", "http://big.example.social", "https://me:secret@big.example.social", "   "]) {
        await input.fill(bad)
        await look.click()
        await expect(page.locator("#status"), bad).toContainText("Type a server address")
      }

      expect(asked.length, "a bad address sent a request").toBe(before)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `scrolls sideways at ${width}`).toBeLessThanOrEqual(0)
      expect(problems).toEqual([])
      await context.close()
    }
  } finally {
    await close(server)
  }
})
