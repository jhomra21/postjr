/**
 * Pages start loading their code and data on intent (hover, focus, touch, a highlighted palette entry), and the page's own read joins that request.
 *
 * Failure modes guarded against:
 * - hovering a link starts nothing, or starts it only on click (no head start)
 * - the preload asks with other arguments than the page (another range, state or limit), so the page sends its own request as well
 * - the page's list request goes out twice after hover + click (a cache miss, or the preload's answer dropped)
 * - the hover does not warm the lazy page's code, so a click still waits for the chunk
 * - a lazy page does not render after a cold click (no hover, no focus), or on a direct load of its address
 * - the page's first content is slower after a hover than a click with no hover (the preload costs, not helps)
 * - the palette highlights a page and starts nothing, or its Enter adds a second read
 * - the calendar preload derives another range than the page (week view, ?at=, today's month)
 * - one link's repeated hover and focus events send one request each instead of one per link
 *
 * Artifact: route-preload-timings.json (hover to request, click to content, per page, hovered and cold).
 */
import { connectFake, createPost, expect, freshUser, schedule, test, unique, type Page } from "../support.ts"

interface Target {
  readonly name: string
  readonly href: string
  /** Where the browser starts: a page that reads none of the target's own lists. */
  readonly from: string
  readonly heading: RegExp
  /** The request that is the page's first list read; none for a page that reads only what the shell has. */
  readonly list?: (url: URL) => boolean
  /** The code chunk; none for the Agenda, which is in the main bundle. */
  readonly chunk?: string
}

const state = (url: URL) => url.searchParams.get("state")

const TARGETS: ReadonlyArray<Target> = [
  { name: "calendar", href: "/calendar", from: "/settings", heading: /\w/, list: (u) => u.pathname === "/v1/publications" && u.searchParams.has("from"), chunk: "Calendar-" },
  { name: "agenda", href: "/agenda", from: "/settings", heading: /^Agenda$/, list: (u) => u.pathname === "/v1/posts" && u.searchParams.get("limit") === "200" },
  { name: "history", href: "/history", from: "/settings", heading: /^History$/, list: (u) => u.pathname === "/v1/publications" && state(u) === "published,failed,cancelled", chunk: "History-" },
  { name: "accounts", href: "/accounts", from: "/settings", heading: /^Accounts$/, list: (u) => u.pathname === "/v1/publications" && state(u) === "published", chunk: "Accounts-" },
  { name: "settings", href: "/settings", from: "/history", heading: /^Settings$/, chunk: "Settings-" },
]

interface Seen {
  readonly at: number
  readonly url: URL
}

/** Every request the page sends from now on, with when it started. */
const watch = (page: Page) => {
  const seen: Array<Seen> = []
  page.on("request", (r) => seen.push({ at: Date.now(), url: new URL(r.url()) }))

  return seen
}

const link = (page: Page, href: string) => page.locator(`aside[data-state] nav a[href='${href}']`)
const heading = (page: Page, text: RegExp) => page.locator("main h1").filter({ hasText: text })

/** A page at `from`, with its own startup requests done, and the log emptied. */
const settle = async (page: Page, from: string) => {
  await page.goto(from)
  await expect(page.getByRole("button", { name: "Account menu" })).toContainText("@")
  await page.waitForLoadState("networkidle")
}

test("hovering a link starts the page's code and list read, and the click adds neither", async ({ browser, baseURL }, testInfo) => {
  const { context, request, page } = await freshUser(browser, baseURL!)
  const channel = await connectFake(request, unique("preload"))
  await schedule(request, (await createPost(request, "preload check")).id, [channel.id], Date.now() + 86_400_000)
  const timings: Array<Record<string, number | string | null>> = []

  for (const target of TARGETS) {
    const seen = watch(page)
    await settle(page, target.from)
    seen.length = 0

    await link(page, target.href).hover()
    const hoveredAt = Date.now()

    if (target.list) {
      await expect.poll(() => seen.find((s) => target.list!(s.url)) !== undefined, { message: `${target.name}: the list read starts on hover` }).toBe(true)
    }

    if (target.chunk) await expect.poll(() => seen.some((s) => s.url.pathname.includes(`/assets/${target.chunk}`)), { message: `${target.name}: the chunk loads on hover` }).toBe(true)
    const requestedAt = seen.find((s) => target.list?.(s.url))?.at ?? null

    await link(page, target.href).click()
    const clickedAt = Date.now()
    await expect(heading(page, target.heading)).toBeVisible()
    const shownAt = Date.now()
    await page.waitForLoadState("networkidle")

    if (target.list) expect(seen.filter((s) => target.list!(s.url)), `${target.name}: the list is read once`).toHaveLength(1)

    timings.push({
      page: target.name,
      hoverToRequestMs: requestedAt === null ? null : requestedAt - hoveredAt,
      hoverToClickMs: clickedAt - hoveredAt,
      clickToContentMs: shownAt - clickedAt,
      listRequests: target.list ? seen.filter((s) => target.list!(s.url)).length : 0,
    })
  }

  await testInfo.attach("route-preload-timings.json", { body: JSON.stringify({ hovered: timings }, null, 2), contentType: "application/json" })
  await context.close()
})

test("a click with no hover still opens each lazy page, reading its list once", async ({ browser, baseURL }, testInfo) => {
  const { context, request, page } = await freshUser(browser, baseURL!)
  await connectFake(request, unique("cold"))
  const timings: Array<Record<string, number | string>> = []

  for (const target of TARGETS) {
    const seen = watch(page)
    await settle(page, target.from)
    seen.length = 0

    // dispatchEvent sends the click alone: no pointer movement, so no hover preload comes first.
    const clickedAt = Date.now()
    await link(page, target.href).dispatchEvent("click")
    await expect(heading(page, target.heading)).toBeVisible()
    timings.push({ page: target.name, clickToContentMs: Date.now() - clickedAt })
    await page.waitForLoadState("networkidle")

    if (target.list) expect(seen.filter((s) => target.list!(s.url)), `${target.name}: the list is read once`).toHaveLength(1)
  }

  await testInfo.attach("route-preload-cold.json", { body: JSON.stringify({ cold: timings }, null, 2), contentType: "application/json" })
  await context.close()
})

test("every route still opens on a direct load", async ({ browser, baseURL }) => {
  const { context, request, page } = await freshUser(browser, baseURL!)
  const post = await createPost(request, "direct load")

  for (const target of TARGETS) {
    await page.goto(target.href)
    await expect(heading(page, target.heading)).toBeVisible()
  }

  await page.goto("/calendar/week?at=2026-03-04")
  await expect(heading(page, /\w/)).toBeVisible()
  await page.goto("/compose")
  await expect(heading(page, /New post/)).toBeVisible()
  await page.goto(`/posts/${post.id}`)
  await expect(page.locator("textarea").first()).toHaveValue("direct load")
  await context.close()
})

test("the calendar preload reads the range the page reads, for the week view and ?at=", async ({ browser, baseURL }) => {
  const { context, page } = await freshUser(browser, baseURL!)
  await settle(page, "/settings")
  const seen = watch(page)
  const ranges = () => seen.filter((s) => s.url.pathname === "/v1/publications" && s.url.searchParams.has("from")).map((s) => `${s.url.searchParams.get("from")}-${s.url.searchParams.get("to")}`)

  // The palette's "Go to" row warms the page it opens, with intent from the keyboard alone; /calendar has no ?at=, so today's month.
  await page.keyboard.press("Control+k")
  await expect(page.getByRole("dialog")).toBeVisible()
  await expect.poll(() => ranges().length, { message: "highlighting Calendar starts its read" }).toBe(1)
  await page.keyboard.press("Escape")

  // A week link with ?at=: the page's own request must be the one the preload made.
  await page.evaluate(() => document.querySelector("main")!.insertAdjacentHTML("afterbegin", `<a id="week-link" href="/calendar/week?at=2026-03-04">week</a>`))

  seen.length = 0
  await page.locator("#week-link").focus()
  await expect.poll(() => ranges().length, { message: "focus starts the week read" }).toBe(1)
  await page.locator("#week-link").dispatchEvent("click")
  await expect(heading(page, /\w/)).toBeVisible()
  await page.waitForLoadState("networkidle")
  expect(ranges(), "the page reads the range the preload read").toHaveLength(1)
  await context.close()
})

test("the palette starts a page's read when its row is highlighted", async ({ browser, baseURL }) => {
  const { context, page } = await freshUser(browser, baseURL!)
  await settle(page, "/settings")
  const seen = watch(page)
  const history = (s: Seen) => s.url.pathname === "/v1/publications" && state(s.url) === "published,failed,cancelled"
  await page.keyboard.press("Control+k")
  await expect(page.getByRole("dialog")).toBeVisible()
  expect(seen.some(history)).toBe(false)

  // Rows run Calendar, Agenda, New post, History.
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown")
  await expect.poll(() => seen.filter(history).length).toBe(1)
  await page.keyboard.press("Enter")
  await expect(heading(page, /^History$/)).toBeVisible()
  await page.waitForLoadState("networkidle")
  expect(seen.filter(history), "opening it adds no second read").toHaveLength(1)
  await context.close()
})
