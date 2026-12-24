/**
 * The free character limit checkers, the Mastodon instances list and the question guides on postjr.com (apps/site), served as the Site Worker serves them.
 * Screenshots go to e2e/results/site/ (gitignored).
 *
 * Failure modes guarded against:
 * - a checker counts differently from the app: X weighs a link 23 and an emoji sequence 2, Bluesky counts graphemes and flags 3,000 bytes, Threads flags a sixth link, LinkedIn counts the backslash on a reserved character
 * - the Mastodon checker ignores the server picked, so a long post is called over a limit the server does not have
 * - the instances list sorts the wrong way, loses the user order it starts in, or does not say which column it is sorted by (aria-sort)
 * - a new page leaves the sitemap, loses the sentence that answers the search, or loses its Sources section and the day they were read
 * - a page scrolls sideways at 390, or throws a console error
 */
import { mkdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import type { Server } from "node:http"
import type { AddressInfo } from "node:net"
import { fileURLToPath } from "node:url"
import { expect, test } from "@playwright/test"
import { serveDist } from "../../apps/site/src/serve.ts"

const DIST = fileURLToPath(new URL("../../apps/site/dist/", import.meta.url))
const SNAPSHOT = fileURLToPath(new URL("../../apps/site/src/mastodon-servers.json", import.meta.url))
const OUT = fileURLToPath(new URL("../results/site/", import.meta.url))
const close = (server: Server) => new Promise<void>((done) => server.close(() => done()))

const FAMILY = "👨‍👩‍👧‍👦"

interface Checker {
  readonly path: string
  readonly title: RegExp
  readonly firstSentence: string
  readonly text: string
  readonly status: string
  readonly problem?: string
}

const CHECKERS: ReadonlyArray<Checker> = [
  { path: "/tools/x-character-limit", title: /^X Character Limit Checker/, firstSentence: "A post on X can hold 280 characters", text: `Hello https://example.com/a-very-long/path/that/goes/on and on ${FAMILY}`, status: "39 of 280, 241 left" },
  { path: "/tools/bluesky-character-limit", title: /^Bluesky Character Limit Checker/, firstSentence: "A Bluesky post can hold 300 characters", text: FAMILY.repeat(130), status: "130 of 300, 170 left", problem: "Bluesky allows at most 3000 bytes." },
  { path: "/tools/threads-character-limit", title: /^Threads Character Limit Checker/, firstSentence: "A text post on Threads can hold 500 characters", text: Array.from({ length: 6 }, (_, i) => `https://a.example/${i}`).join(" "), status: "119 of 500, 381 left", problem: "Threads allows at most 5 links in a post." },
  { path: "/tools/linkedin-character-limit", title: /^LinkedIn Post Character Limit Checker/, firstSentence: "A LinkedIn post can hold 3,000 characters", text: "(hi)", status: "6 of 3,000, 2,994 left" },
]

test("each checker counts the way the app does, and each page answers its search", async ({ browser }) => {
  await mkdir(OUT, { recursive: true })
  const server = await serveDist(DIST)
  // SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    const sitemap = await (await fetch(`${origin}/sitemap.xml`)).text()

    for (const [name, width, height] of [["1440", 1440, 900], ["390", 390, 844]] as const) {
      const context = await browser.newContext({ viewport: { width, height } })
      const page = await context.newPage()
      const problems: Array<string> = []
      page.on("pageerror", (error) => problems.push(error.message))
      page.on("console", (message) => message.type() === "error" && problems.push(message.text()))

      for (const checker of CHECKERS) {
        expect(sitemap, `${checker.path} is in the sitemap`).toContain(`<loc>https://postjr.com${checker.path}</loc>`)
        await page.goto(`${origin}${checker.path}`)
        expect(await page.title(), checker.path).toMatch(checker.title)
        await expect(page.locator(".lede"), `${checker.path} answers in its first sentence`).toContainText(checker.firstSentence)
        await expect(page.locator("#sources"), `${checker.path} lists its sources`).toBeVisible()
        await expect(page.locator("main"), `${checker.path} says when the sources were read`).toContainText("Read 14 December 2026.")
        await page.getByLabel("Your post").fill(checker.text)
        await expect(page.locator(".count-status"), checker.path).toHaveText(checker.status)

        if (checker.problem) await expect(page.locator(".count-problem"), checker.path).toHaveText(checker.problem)
        else await expect(page.locator(".count-problem")).toBeHidden()

        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${checker.path} scrolls sideways at ${width}`).toBeLessThanOrEqual(0)
        await page.screenshot({ path: join(OUT, `${checker.path.split("/").at(-1)}-${name}.png`), fullPage: true, animations: "disabled" })
      }

      expect(problems, `${name} console`).toEqual([])
      await context.close()
    }
  } finally {
    await close(server)
  }
})

test("the Mastodon checker counts against the server picked", async ({ page }) => {
  const server = await serveDist(DIST)
  // SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const snapshot: { readonly servers: ReadonlyArray<{ readonly domain: string; readonly maxChars: number | null }> } = JSON.parse(await readFile(SNAPSHOT, "utf8"))
  const longer = snapshot.servers.slice(0, 20).find((s) => (s.maxChars ?? 0) > 600)

  try {
    expect(longer, "one of the 20 largest servers allows more than 600 characters").toBeDefined()
    await page.goto(`${origin}/tools/mastodon-character-limit`)
    await expect(page.locator(".lede")).toContainText("A Mastodon post can hold 500 characters by default")
    await page.getByLabel("Your post").fill("a".repeat(600))
    await expect(page.locator(".count-status")).toHaveText("600 of 500, 100 characters over")

    await page.getByLabel("Count against").selectOption({ label: `${longer!.domain} (${longer!.maxChars!.toLocaleString("en")})` })
    await expect(page.locator(".count-status")).toHaveText(`600 of ${longer!.maxChars!.toLocaleString("en")}, ${(longer!.maxChars! - 600).toLocaleString("en")} left`)

    // A link counts 23 whatever its length, and a remote mention counts as its username.
    await page.getByLabel("Count against").selectOption({ index: 0 })
    await page.getByLabel("Your post").fill("hi https://example.com/a/very/long/address @alice@example.social")
    await expect(page.locator(".count-status")).toHaveText("33 of 500, 467 left")
  } finally {
    await close(server)
  }
})

test("the instances list starts by users, sorts by name and post limit, and says which", async ({ page }) => {
  const server = await serveDist(DIST)
  // SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    expect(await (await fetch(`${origin}/sitemap.xml`)).text()).toContain("<loc>https://postjr.com/tools/mastodon-instances</loc>")
    await page.goto(`${origin}/tools/mastodon-instances`)
    await expect(page.locator(".lede")).toContainText("is the largest Mastodon server on joinmastodon.org's list")
    const rows = page.locator("#servers tbody tr")
    const column = (key: string) => rows.evaluateAll((trs, k) => trs.map((tr) => tr.getAttribute(`data-${k}`) ?? ""), key)
    const asNumbers = (values: ReadonlyArray<string>) => values.map(Number)

    const byUsers = asNumbers(await column("users"))
    expect(byUsers, "starts with the most users first").toEqual(byUsers.toSorted((a, b) => b - a))
    await expect(page.locator('th[aria-sort="descending"]')).toContainText("Users")

    await page.getByRole("button", { name: "Post limit" }).click()
    const byLimit = asNumbers(await column("limit")).filter((n) => n >= 0)
    expect(byLimit, "post limit sorts largest first").toEqual(byLimit.toSorted((a, b) => b - a))
    await expect(page.locator('th[aria-sort="descending"]')).toContainText("Post limit")
    await expect(page.locator("#sort-status")).toHaveText("Sorted by post limit, largest first.")

    await page.getByRole("button", { name: "Post limit" }).click()
    await expect(page.locator('th[aria-sort="ascending"]')).toContainText("Post limit")

    await page.getByRole("button", { name: "Server" }).click()
    const names = await column("name")
    expect(names, "names sort A to Z").toEqual(names.toSorted((a, b) => a.localeCompare(b)))
    await expect(page.locator("#sort-status")).toHaveText("Sorted by server name, A to Z.")
  } finally {
    await close(server)
  }
})

test("each question guide answers in its first sentence and links the pages it names", async ({ page }) => {
  const server = await serveDist(DIST)
  // SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    const sitemap = await (await fetch(`${origin}/sitemap.xml`)).text()

    for (const [path, first, links, read] of [
      ["/guides/post-to-bluesky-and-x", "Connect both accounts to a tool that publishes to more than one network", ["/tools/bluesky-character-limit", "/tools/x-character-limit", "/schedule-bluesky-posts"], "14 December 2026"],
      ["/guides/cross-post-bluesky-mastodon", "a bridge such as Bridgy Fed makes one account visible in the other network", ["/tools/mastodon-character-limit", "/schedule-mastodon-posts"], "14 December 2026"],
      ["/guides/schedule-discord-messages", "Discord is testing scheduled messages in a beta", ["/schedule-discord-posts"], "14 December 2026"],
      ["/guides/schedule-posts-from-chatgpt", "Connect a scheduler's plugin in ChatGPT and sign in", ["/agents"], "14 December 2026"],
      ["/guides/post-to-linkedin-and-x-from-claude", "once you connect a scheduler such as PostJr or Buffer to Claude as a connector", ["/agents", "/schedule-x-posts", "/schedule-linkedin-posts"], "24 December 2026"],
      ["/guides/scheduled-posts-laptop-closed", "Your schedule is probably running on the laptop, and a sleeping laptop runs nothing", ["/agents", "/guides/schedule-posts-from-chatgpt"], "23 December 2026"],
    ] as const) {
      expect(sitemap, `${path} is in the sitemap`).toContain(`<loc>https://postjr.com${path}</loc>`)
      await page.goto(`${origin}${path}`)
      await expect(page.locator(".lede"), path).toContainText(first)
      await expect(page.locator("main"), path).toContainText(`Read ${read}.`)

      for (const href of links) await expect(page.locator(`main a[href="${href}"]`).first(), `${path} links ${href}`).toBeAttached()
    }

    // The network pages link back to the guides and checkers.
    await page.goto(`${origin}/schedule-discord-posts`)
    await expect(page.locator('main a[href="/guides/schedule-discord-messages"]')).toBeAttached()
    await page.goto(`${origin}/schedule-bluesky-posts`)
    await expect(page.locator(".lede")).toContainText("Not in Bluesky's own app, but yes with a scheduler")
    await expect(page.locator('main a[href="/tools/bluesky-character-limit"]')).toBeAttached()
    await page.goto(`${origin}/tools/character-counter`)

    for (const href of ["/tools/x-character-limit", "/tools/bluesky-character-limit", "/tools/threads-character-limit", "/tools/linkedin-character-limit", "/tools/mastodon-character-limit"]) {
      await expect(page.locator(`main a[href="${href}"]`), `the counter links ${href}`).toBeAttached()
    }
  } finally {
    await close(server)
  }
})
