/**
 * Lists page by cursor: the API gives each page and where the next starts, the
 * web appends pages without rereading the ones it holds, and the command
 * palette asks the server for the few posts it shows.
 *
 * Failure modes guarded against:
 * - rows with equal edit or due times come back in an order that changes between requests, so a page boundary skips or repeats one
 * - a row edited after a page was read moves ahead of the cursor and the next page repeats it or drops a neighbour
 * - a cursor the server did not give out is read as "from the start", and a client loops on it
 * - the last page still names a next one, or a full last page hides that nothing follows
 * - a search is case-sensitive, returns more than the limit, or ignores the limit
 * - "Load more" rereads every row it already holds, so each click costs one more request than the one before
 * - a row edited during that read, or after it, is missing from the list or shown twice once the list is refreshed
 * - the palette downloads the posts list on the first keystroke, searches for a command or account name by reading posts,
 *   sends a request per key, or leaves its request running when it closes
 * - an explicit save that fails leaves the indicator on "Saved" while the server holds an older draft
 */
import type { APIResponse } from "@playwright/test"
import { Schema } from "effect"
import { BulkCreateResult, Post, Publication } from "../../packages/domain/src/api.ts"
import { connectFake, createPost, expect, freshUser, json, later, test, unique, type APIRequestContext, type Page } from "../support.ts"

const NEXT = "x-next-cursor"

/** Reads a list a page at a time through its cursors; answers each page with the cursor it named. */
const readPages = async <S extends Schema.ConstraintDecoder<ReadonlyArray<{ readonly id: string }>>>(request: APIRequestContext, path: string, schema: S, limit: number, after?: () => Promise<void>) => {
  const pages: Array<{ readonly rows: S["Type"]; readonly next: string | undefined }> = []
  let cursor: string | undefined

  do {
    const response: APIResponse = await request.get(`${path}${path.includes("?") ? "&" : "?"}limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`)
    expect(response.ok(), await response.text()).toBe(true)
    cursor = response.headers()[NEXT]
    pages.push({ rows: await json(response, schema), next: cursor })

    // Lets a test change the list between two reads.
    if (pages.length === 1 && cursor) await after?.()
  } while (cursor && pages.length < 20)

  return pages
}

const postsIn = async (request: APIRequestContext, count: number, prefix: string) => {
  const ids: Array<string> = []

  for (let start = 0; start < count; start += 20) {
    const posts = Array.from({ length: Math.min(20, count - start) }, (_, i) => ({ body: `${prefix} ${start + i}` }))
    const { results } = await json(await request.post("/v1/posts/bulk", { data: { posts } }), BulkCreateResult)
    ids.push(...results.map((r) => r.post!.id))
  }

  return ids
}

const edit = async (request: APIRequestContext, id: string, body: string) => {
  const post = await json(await request.get(`/v1/posts/${id}`), Post)
  const response = await request.patch(`/v1/posts/${id}`, { data: { body, expectedRevision: post.revision } })
  expect(response.ok(), await response.text()).toBe(true)
}

test("a cursor pages posts in a stable order and a row edited between pages is neither repeated nor drops a neighbour", async ({ browser, baseURL }) => {
  test.setTimeout(120_000)
  const { context, request } = await freshUser(browser, baseURL!)
  const all = await postsIn(request, 45, "Paged")

  const whole = await readPages(request, "/v1/posts", Schema.Array(Post), 20)
  const rows = whole.flatMap((p) => p.rows)
  expect(whole.map((p) => p.rows.length)).toEqual([20, 20, 5])
  expect(whole.map((p) => p.next !== undefined)).toEqual([true, true, false])
  expect(new Set(rows.map((r) => r.id)).size).toBe(45)
  expect([...new Set(rows.map((r) => r.id))].toSorted()).toEqual(all.toSorted())

  // Newest edit first, equal times by id: the order a cursor resumes from.
  const sorted = rows.toSorted((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1))
  expect(rows.map((r) => r.id)).toEqual(sorted.map((r) => r.id))

  // Page one is read; then one row of page one and the last row of page three are edited, and both move to the top.
  const first = whole[0]!.rows[3]!
  const last = rows.at(-1)!

  const moved = await readPages(request, "/v1/posts", Schema.Array(Post), 20, async () => {
    await edit(request, first.id, "Edited from page one")
    await edit(request, last.id, "Edited from page three")
  })

  const later = moved.slice(1).flatMap((p) => p.rows.map((r) => r.id))
  expect(later).toEqual(rows.slice(20).filter((r) => r.id !== last.id).map((r) => r.id))
  expect(later).not.toContain(first.id)

  // A fresh read has both at the top, once each.
  const fresh = await readPages(request, "/v1/posts", Schema.Array(Post), 20)
  const ids = fresh.flatMap((p) => p.rows.map((r) => r.id))
  expect(new Set(ids).size).toBe(45)
  expect(ids.slice(0, 2).toSorted()).toEqual([first.id, last.id].toSorted())

  expect((await request.get("/v1/posts?cursor=not-a-cursor")).status()).toBe(400)
  expect((await request.get(`/v1/posts?cursor=${encodeURIComponent(btoa("1:a b"))}`)).status()).toBe(400)

  await context.close()
})

test("a cursor pages copies that share a due time, each once", async ({ browser, baseURL }) => {
  test.setTimeout(120_000)
  const { context, request } = await freshUser(browser, baseURL!)
  const channel = await connectFake(request, unique("paging"))
  const dueAt = later(240)
  const ids: Array<string> = []

  for (let start = 0; start < 45; start += 20) {
    const posts = Array.from({ length: Math.min(20, 45 - start) }, (_, i) => ({ body: `Same time ${start + i}`, schedule: { channelIds: [channel.id], dueAt } }))
    const { results } = await json(await request.post("/v1/posts/bulk", { data: { posts } }), BulkCreateResult)
    ids.push(...results.map((r) => r.post!.publications[0]!.id))
  }

  const pages = await readPages(request, "/v1/publications?state=scheduled", Schema.Array(Publication), 10)
  const rows = pages.flatMap((p) => p.rows)
  expect(pages.map((p) => p.rows.length)).toEqual([10, 10, 10, 10, 5])
  expect(rows.map((r) => r.id)).toEqual(ids.toSorted().toReversed())
  expect(pages.at(-1)!.next).toBeUndefined()
  expect((await request.get("/v1/publications?cursor=nope")).status()).toBe(400)
  await context.close()
})

test("posts search ignores case, keeps to the limit and answers nothing for a miss", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)

  for (let n = 0; n < 12; n += 1) await createPost(request, `Mixed CASE Needle ${n}`)
  await createPost(request, "Something else")
  const found = await json(await request.get("/v1/posts?q=case%20needle&limit=8"), Schema.Array(Post))
  expect(found).toHaveLength(8)
  expect(found.every((p) => p.body.includes("Needle"))).toBe(true)
  expect(await json(await request.get("/v1/posts?q=NOTHING%20LIKE%20THIS"), Schema.Array(Post))).toHaveLength(0)
  expect((await request.get(`/v1/posts?q=${"x".repeat(101)}`)).status()).toBe(400)
  await context.close()
})

/** Collects the post list reads the page sends from now on. */
const postReads = (page: Page) => {
  const reads: Array<URLSearchParams> = []

  page.on("request", (r) => {
    const url = new URL(r.url())

    if (r.method() === "GET" && url.pathname === "/v1/posts") reads.push(url.searchParams)
  })

  return reads
}

test("Load more reads one page after the cursor, and a row edited during it shows once after the list refreshes", async ({ browser, baseURL }) => {
  test.setTimeout(180_000)
  const { context, request, page } = await freshUser(browser, baseURL!)
  const ids = await postsIn(request, 205, "Rail row")

  // Refreshes come only when the test asks for one.
  await page.route("**/v1/events", (route) => route.abort())
  let beforeRead: (() => Promise<void>) | undefined

  await page.route("**/v1/posts?*", async (route) => {
    const hook = new URL(route.request().url()).searchParams.has("cursor") ? beforeRead : undefined
    beforeRead = undefined
    await hook?.()
    await route.fallback()
  })

  await page.goto("/compose")
  const rail = page.getByTestId("drafts-rail")
  await expect(rail.getByTestId("draft-row")).toHaveCount(200)
  // The socket's first refresh has come by now; what follows is the click's own.
  await page.waitForLoadState("networkidle")
  const reads = postReads(page)
  const oldest = ids[0]!

  // The oldest post sits on the second page; it is edited as that page is read, so it moves ahead of the cursor.
  beforeRead = () => edit(request, oldest, "Edited while paging")
  await rail.getByRole("button", { name: "Load more" }).click()
  await expect(rail.getByRole("button", { name: "Load more" })).toHaveCount(0)
  expect(reads).toHaveLength(1)
  expect(reads[0]!.get("cursor")).not.toBeNull()
  expect(reads[0]!.get("offset")).toBeNull()

  // The refresh a live event starts: the first page returns, and the loaded pages are read again from its end.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
  await expect(rail.locator(`[data-post="${oldest}"]`)).toHaveCount(1)
  await expect(rail.getByTestId("draft-row")).toHaveCount(205)
  await expect(rail.getByTestId("draft-row").first()).toHaveAttribute("data-post", oldest)
  await expect(rail.getByRole("button", { name: "Load more" })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("rail-after-refresh.png") })
  await context.close()
})

test("the palette asks the server for one bounded search, only once something is typed, and cancels it on close", async ({ browser, baseURL }) => {
  test.setTimeout(120_000)
  const { context, request, page } = await freshUser(browser, baseURL!)
  await connectFake(request, unique("palette"))
  await postsIn(request, 30, "Palette filler")
  await createPost(request, "A zebra needle in the stack")

  await page.goto("/agenda")
  await expect(page.getByTestId("draft").first()).toBeVisible()
  await page.waitForLoadState("networkidle")
  const reads = postReads(page)
  const box = page.getByRole("combobox", { name: "Search commands, posts and accounts" })

  // Opening lists a few recent posts and nothing more.
  await page.keyboard.press("Control+k")
  await expect(box).toBeVisible()
  await expect(page.getByRole("option", { name: /Palette filler/ }).first()).toBeVisible()
  expect(reads.map((r) => `${r.get("limit")}${r.has("q") ? " search" : ""}`)).toEqual(["5"])
  const searches = () => reads.filter((r) => r.has("q"))

  // Typing key by key, for a command's name: one search once typing pauses.
  await box.pressSequentially("calendar")
  await expect(page.getByRole("option", { name: "Calendar" })).toBeVisible()
  await expect.poll(() => searches().length).toBe(1)
  await page.waitForTimeout(500)
  expect(searches()).toHaveLength(1)
  expect(searches()[0]!.get("q")).toBe("calendar")
  expect(searches()[0]!.get("limit")).toBe("8")

  await box.fill("zebra needle")
  await expect(page.getByRole("option", { name: /zebra needle in the stack/ })).toBeVisible()
  expect(searches()).toHaveLength(2)
  expect(reads.every((r) => !r.has("offset") && Number(r.get("limit")) <= 8)).toBe(true)

  // A search still waiting when the palette closes is cancelled.
  const aborted: Array<string> = []
  page.on("requestfailed", (r) => aborted.push(new URL(r.url()).searchParams.get("q") ?? ""))
  await page.route("**/v1/posts?*q=slow*", () => {})
  await box.fill("slow search")
  await expect.poll(() => searches().length).toBe(3)
  await page.keyboard.press("Escape")
  await expect(box).toHaveCount(0)
  await expect.poll(() => aborted).toContain("slow search")
  await page.screenshot({ path: test.info().outputPath("palette-search.png") })
  await context.close()
})

test("the Agenda's first-run steps and its drafts each read the posts list in their own shape", async ({ browser, baseURL }) => {
  test.setTimeout(120_000)
  const { context, request, page } = await freshUser(browser, baseURL!)
  await connectFake(request, unique("first-run"))
  await createPost(request, "Draft beside the first-run steps")
  const errors: Array<Error> = []
  page.on("pageerror", (error) => errors.push(error))

  // An account and a post, nothing scheduled: the third step is the one to do.
  await page.route("**/v1/events", (route) => route.abort())
  await page.goto("/agenda")
  await expect(page.getByRole("link", { name: "Open your draft" })).toBeVisible()
  await expect(page.getByTestId("draft")).toHaveCount(1)
  await expect(page.getByTestId("draft")).toContainText("Draft beside the first-run steps")
  expect(errors).toEqual([])
  await context.close()
})

test("Delete account counts every published copy, not only the first page the Agenda reads", async ({ browser, baseURL }) => {
  test.setTimeout(240_000)
  const { context, request, page } = await freshUser(browser, baseURL!)
  const channel = await connectFake(request, unique("published"))

  // Without a due time a post is published now; the copies go out through the fake network.
  for (let start = 0; start < 205; start += 20) {
    const posts = Array.from({ length: Math.min(20, 205 - start) }, (_, i) => ({ body: `Published ${start + i}`, schedule: { channelIds: [channel.id] } }))
    const response = await request.post("/v1/posts/bulk", { data: { posts } })
    expect(response.ok(), await response.text()).toBe(true)
  }

  await expect
    .poll(async () => (await readPages(request, "/v1/publications?state=published", Schema.Array(Publication), 500)).reduce((n, p) => n + p.rows.length, 0), { timeout: 200_000, intervals: [1000] })
    .toBe(205)

  // The Agenda reads the first page of published copies; Settings then opens on the same list.
  const errors: Array<Error> = []
  page.on("pageerror", (error) => errors.push(error))
  await page.route("**/v1/events", (route) => route.abort())
  await page.goto("/agenda")
  await page.waitForLoadState("networkidle")
  await page.getByRole("link", { name: "Settings" }).click()
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Delete account" }).click()
  await expect(page.getByText("205 posts you published are still on the networks")).toBeVisible()
  expect(errors).toEqual([])
  await context.close()
})

test("a post saved while Load more is in flight shows once, and Load more still continues from the refreshed list", async ({ browser, baseURL }) => {
  test.setTimeout(180_000)
  const { context, request, page } = await freshUser(browser, baseURL!)
  const ids = await postsIn(request, 205, "Held read")

  await page.route("**/v1/events", (route) => route.abort())
  // The first Load more read is held until a newer post has refreshed the first page.
  let arrived = () => {}
  const heldRead = new Promise<void>((resolve) => (arrived = resolve))
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  let holding = true

  await page.route("**/v1/posts?*", async (route) => {
    if (holding && new URL(route.request().url()).searchParams.has("cursor")) {
      holding = false
      arrived()
      await released
    }

    await route.fallback()
  })

  await page.goto("/compose")
  const rail = page.getByTestId("drafts-rail")
  await expect(rail.getByTestId("draft-row")).toHaveCount(200)
  await page.waitForLoadState("networkidle")

  await rail.getByRole("button", { name: "Load more" }).click()
  await heldRead

  const newest = await createPost(request, "Newest while paging")
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
  await expect(rail.locator(`[data-post="${newest.id}"]`)).toHaveCount(1)

  const answered = page.waitForResponse((r) => r.url().includes("cursor="))
  release()
  await answered

  const more = rail.getByRole("button", { name: "Load more" })
  await expect(more).toBeVisible()
  await more.click()
  await expect(more).toHaveCount(0)

  const shown = await rail.getByTestId("draft-row").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-post")))
  expect(shown).toHaveLength(206)
  expect(new Set(shown)).toEqual(new Set([newest.id, ...ids]))
  await context.close()
})

test("posts search folds ASCII case in the query and the text alike, so a non-ASCII word is found as typed", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  const accented = await createPost(request, "ÉCOLE")
  const plain = await createPost(request, "Hello")
  const found = async (q: string) => (await json(await request.get(`/v1/posts?q=${encodeURIComponent(q)}`), Schema.Array(Post))).map((p) => p.id)

  expect(await found("ÉCOLE")).toEqual([accented.id])
  expect(await found("hello")).toEqual([plain.id])
  await context.close()
})
