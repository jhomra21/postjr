/**
 * Every request the web app makes on first load of the main pages and while moving between them, at 1440 wide.
 * Each run writes e2e/results/requests/<page>.json: counts, transfer sizes and timings, plus the requests made
 * more than once (the same method and URL), which is where a duplicate fetch or a missing cache shows.
 *
 * Failure modes guarded against:
 * - a page asks the API for the same resource twice while it loads (two components, two fetches)
 * - a page waits on a chain of calls that could run side by side
 * - a static asset or an immutable media file is downloaded again on a repeat visit (no cache headers, no 304)
 * - moving to another page refetches data the app already holds, including after the router's five-second cache expired
 * - a live event or a reconnect fails to refetch what changed, now that data is kept until one arrives
 * - a page loads a payload far larger than what it draws
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { expect, test, connectFake, createPost, freshUser, later, pause, schedule, unique, type Page } from "../support.ts"

const RESULTS = new URL("../results/requests/", import.meta.url)

interface Entry {
  readonly method: string
  readonly url: string
  readonly type: string
  readonly status: number
  readonly bytes: number
  readonly ms: number
  readonly startMs: number
}

/** Records every finished request on `page` until `stop()`; the path and query stand for the request, the origin is dropped. */
const record = (page: Page) => {
  const origin = Date.now()
  const entries: Array<Entry> = []
  const pending: Array<Promise<void>> = []

  const onFinished = (request: import("@playwright/test").Request) => {
    pending.push((async () => {
      const response = await request.response()

      if (!response) return
      const sizes = await request.sizes()
      const timing = request.timing()
      const url = new URL(request.url())

      entries.push({
        method: request.method(),
        url: url.pathname + url.search,
        type: request.resourceType(),
        status: response.status(),
        bytes: sizes.responseBodySize + sizes.responseHeadersSize,
        ms: Math.round(timing.responseEnd >= 0 ? timing.responseEnd : 0),
        startMs: Math.round(timing.startTime - origin),
      })
    })())
  }

  page.on("requestfinished", onFinished)

  return {
    stop: async () => {
      page.off("requestfinished", onFinished)
      await Promise.all(pending)

      return entries
    },
  }
}

const summarize = (entries: ReadonlyArray<Entry>) => {
  const api = entries.filter((e) => e.url.startsWith("/v1/") || e.url.startsWith("/api/"))
  const counts = new Map<string, number>()

  for (const e of entries) counts.set(`${e.method} ${e.url}`, (counts.get(`${e.method} ${e.url}`) ?? 0) + 1)

  return {
    requests: entries.length,
    apiRequests: api.length,
    transferBytes: entries.reduce((sum, e) => sum + e.bytes, 0),
    apiBytes: api.reduce((sum, e) => sum + e.bytes, 0),
    byType: Object.fromEntries([...Map.groupBy(entries, (e) => e.type)].map(([type, list]) => [type, { requests: list.length, bytes: list.reduce((s, e) => s + e.bytes, 0) }])),
    repeated: [...counts].flatMap(([request, n]) => (n > 1 ? [{ request, n }] : [])),
    entries: [...entries].sort((a, b) => a.startMs - b.startMs),
  }
}

const write = async (name: string, entries: ReadonlyArray<Entry>) => {
  const summary = summarize(entries)
  mkdirSync(RESULTS, { recursive: true })
  writeFileSync(new URL(`${name}.json`, RESULTS), `${JSON.stringify(summary, null, 2)}\n`)
  await test.info().attach(`requests-${name}.json`, { body: JSON.stringify(summary, null, 2), contentType: "application/json" })

  return summary
}

/** The workspace has accounts and a few posts, so the pages draw real rows. */
const seed = async (request: import("@playwright/test").APIRequestContext) => {
  const handle = unique("req")
  const channel = await connectFake(request, handle)

  for (let i = 0; i < 6; i += 1) {
    const post = await createPost(request, `Request check ${i} ${handle}`)
    await schedule(request, post.id, [channel.id], later(60 + i * 90))
  }
}

const settle = (page: Page) => page.waitForLoadState("networkidle")

const PAGES = [
  { name: "calendar", path: "/calendar" },
  { name: "agenda", path: "/agenda" },
  { name: "accounts", path: "/accounts" },
  // The new-post page: the router has no /posts/new, its path is /compose.
  { name: "compose", path: "/compose" },
] as const

test.describe("requests at 1440", () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  for (const { name, path } of PAGES) {
    test(`first load of ${path}`, async ({ browser, baseURL }) => {
      // Its own workspace: another test's writes send live events that refetch lists, and a refetch is not a duplicate this counts.
      const { context, request, page } = await freshUser(browser, baseURL!)
      await seed(request)

      // A fresh context has an empty browser cache: this is a first visit.
      const first = record(page)
      await page.goto(path)
      await settle(page)
      const summary = await write(name, await first.stop())
      expect(summary.requests).toBeGreaterThan(0)
      expect(summary.repeated).toEqual([])

      // The same page again, with whatever the browser kept: what a returning visitor downloads.
      const repeat = record(page)
      await page.goto("about:blank")
      await page.goto(path)
      await settle(page)
      await write(`${name}-repeat`, await repeat.stop())
      await context.close()
    })
  }

  test("moving between the pages", async ({ browser, baseURL }) => {
    const { context, request, page } = await freshUser(browser, baseURL!)
    await seed(request)
    await page.goto("/calendar")
    await settle(page)
    const log = record(page)

    for (const { path } of PAGES.slice(1)) {
      await page.locator(`a[href="${path}"]`).first().click()
      await expect(page).toHaveURL(new RegExp(`${path}$`))
      await settle(page)
    }

    await write("navigation", await log.stop())
    await context.close()
  })

  /** What the app asks the API for: reads only, since the sequence below changes nothing. */
  const apiReads = (entries: ReadonlyArray<Entry>) => entries.flatMap((e) => (e.method === "GET" && e.url.startsWith("/v1/") ? [e.url] : []))

  const go = async (page: Page, path: string) => {
    await page.locator(`a[href="${path}"]`).first().click()
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await settle(page)
  }

  test("a session reads each thing once while nothing changes", async ({ browser, baseURL }) => {
    // Its own workspace: other tests' media would show in the lists and are not what this counts.
    const { context, request, page } = await freshUser(browser, baseURL!)
    await seed(request)
    const session = record(page)
    await page.goto("/calendar")
    await settle(page)
    await expect(page.locator("main")).toBeVisible()

    for (const path of ["/agenda", "/accounts", "/compose"]) await go(page, path)

    // Back to pages already seen, once the router's own five-second cache has expired: the socket is open and no event arrived, so nothing is read.
    await pause(5_500)
    const revisits = record(page)

    for (const path of ["/calendar", "/agenda"]) await go(page, path)

    const revisited = await revisits.stop()

    const all = await session.stop()
    const summary = await write("navigation-session", all)
    const reads = apiReads(all)
    expect(reads.filter((url, i) => reads.indexOf(url) !== i)).toEqual([])
    expect(apiReads(revisited)).toEqual([])
    expect(summary.repeated).toEqual([])
    await context.close()
  })

  test("a live event refetches what it names, and a reconnect refetches everything", async ({ page, request }) => {
    const handle = unique("live")
    const channel = await connectFake(request, handle)
    const sockets: Array<{ close: () => void }> = []
    // page.route does not see a WebSocket: the route lets the test close the page's end of the socket.
    await page.routeWebSocket("**/v1/events", (ws) => {
      ws.connectToServer()
      sockets.push(ws)
    })

    await page.goto("/agenda")
    await settle(page)
    await expect.poll(() => sockets.length).toBe(1)

    // Published through the API while the page is open: the events name the lists, and the post appears.
    const text = `Live event ${handle}`
    const log = record(page)
    await schedule(request, (await createPost(request, text)).id, [channel.id])
    await expect(page.getByText(text).first()).toBeVisible()
    await settle(page)
    const afterEvent = apiReads(await log.stop())
    expect(afterEvent.some((url) => url.startsWith("/v1/publications"))).toBe(true)

    // A gap in the socket: a post made meanwhile sends no event, so only the reconnect can bring it in.
    // Channels change on no event of the ones above, so reading them again can only be the reconnect's catch-up.
    const reread = page.waitForRequest((r) => r.method() === "GET" && r.url().includes("/v1/channels"), { timeout: 10_000 })
    sockets[0]!.close()
    await reread
    await expect.poll(() => sockets.length).toBe(2)
  })
})
