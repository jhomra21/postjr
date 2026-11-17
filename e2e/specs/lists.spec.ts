/**
 * Lists that pass the API's 200-row cap: the Agenda's upcoming copies and
 * drafts, the drafts rail, and History. Each runs in a fresh workspace, whose
 * only data is what the test makes.
 *
 * Failure modes guarded against:
 * - the Agenda reads the newest 200 copies by due time, so with more scheduled the nearest departure is missing
 * - the Agenda's "Next 14 days" counts a truncated list
 * - drafts older than the 200 newest posts are missing from the Agenda and the rail, with nothing to load them
 * - History stops at its 200 newest copies, with nothing to load the rest
 * - "Load more" lists a copy twice, or hides the button while rows remain, or shows it when everything is loaded
 * - a draft edited after the first page was read moves to the top; "Load more" then reads from a shifted position and the draft is in neither page, or the refresh after it leaves it out or lists it twice
 * - the Agenda's second 500-row read starts after a row left the first, and skips the copy that slid into the gap
 * - the sidebar's "Next departure" reads the newest 200 scheduled copies and names a later one than the nearest
 * - the command palette searches only the 200 most recent posts, so an older one cannot be found
 */
import type { APIResponse } from "@playwright/test"
import { Schema } from "effect"
import { BulkCreateResult, Post } from "../../packages/domain/src/api.ts"
import { clonePosts, connectFake, createPost, expect, freshUser, json, later, MINUTE, quietEvents, test, unique, type APIRequestContext } from "../support.ts"

/** Schedules `count` posts, one minute apart from `first`, in bulk requests of up to 20; answers their ids. */
const scheduleMany = async (request: APIRequestContext, channelId: string, count: number, first: number, prefix: string) => {
  const ids: Array<string> = []

  for (let start = 0; start < count; start += 20) {
    const posts = Array.from({ length: Math.min(20, count - start) }, (_, i) => ({ body: `${prefix} ${start + i}`, schedule: { channelIds: [channelId], dueAt: first + (start + i) * MINUTE } }))
    const { results } = await json(await request.post("/v1/posts/bulk", { data: { posts } }), BulkCreateResult)
    ids.push(...results.map((r) => r.post!.id))
  }

  return ids
}

/** Like scheduleMany, but only the first post goes through the API; the rest are copies of it written to the database, which is what these lists need and a fraction of the cost. */
const scheduleCopies = async (request: APIRequestContext, channelId: string, count: number, first: number, prefix: string, state?: string) => {
  const [template] = await scheduleMany(request, channelId, 1, first, prefix)
  const copies = clonePosts({ template: template!, count: count - 1, prefix, from: 1, state, due: { first: first + MINUTE, step: MINUTE } })

  return [template!, ...copies.posts]
}

test("the Agenda lists the nearest departure and every draft with more than 200 posts scheduled", async ({ browser, baseURL }) => {
  test.setTimeout(180_000)
  const { context, request, page } = await freshUser(browser, baseURL!)
  const channel = await connectFake(request, unique("lists"))
  const drafts = await Promise.all([1, 2, 3].map((n) => createPost(request, `Old draft ${n}`)))
  await scheduleCopies(request, channel.id, 210, later(600), "Far copy")
  const [nearest] = await scheduleMany(request, channel.id, 1, later(30), "Nearest copy")

  await page.goto("/agenda")
  // 211 copies, each its own post: the newest 200 by due time would leave out the nearest eleven.
  await expect(page.locator(`[data-testid=agenda-row][data-post="${nearest}"]`)).toBeVisible()
  await expect(page.getByTestId("agenda-row")).toHaveCount(211)
  await expect(page.getByTestId("next-departure")).toContainText("Nearest copy")

  // The newest 200 posts are all scheduled: the drafts are on the second page.
  const section = page.getByRole("region", { name: "Drafts" })
  await expect(section.getByText("No drafts.")).toBeVisible()
  await expect(section.getByRole("button", { name: "Load more" })).toBeVisible()
  await section.getByRole("button", { name: "Load more" }).click()
  await expect(section.getByTestId("draft")).toHaveCount(3)
  await expect(section.getByRole("button", { name: "Load more" })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("agenda-over-200.png"), fullPage: true })

  // The rail beside the composer pages the same way.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  const rail = page.getByTestId("drafts-rail")
  await expect(rail.getByText("No drafts yet.")).toBeVisible()
  await expect(rail.getByRole("button", { name: "Load more" })).toBeVisible()
  await rail.getByRole("button", { name: "Load more" }).click()
  await expect(rail.getByTestId("draft-row")).toHaveCount(3)
  await expect(rail.locator(`[data-post="${drafts[0]!.id}"]`)).toBeVisible()
  await expect(rail.getByRole("button", { name: "Load more" })).toHaveCount(0)
  await context.close()
})

test("History pages past 200 copies with Load more", async ({ browser, baseURL }) => {
  test.setTimeout(180_000)
  const { context, request, page } = await freshUser(browser, baseURL!)
  const channel = await connectFake(request, unique("history-pages"))
  const [earliest] = await scheduleMany(request, channel.id, 1, later(60), "Earliest copy")
  // The copies are written already cancelled: cancelling 205 through the API costs minutes and the test reads them, it does not cancel them.
  const [firstOfRest] = await scheduleCopies(request, channel.id, 205, later(120), "Later copy", "cancelled")

  // Cancelled copies are history.
  await Promise.all([earliest!, firstOfRest!].map(async (id) => expect((await request.post(`/v1/posts/${id}/cancel`)).ok()).toBe(true)))

  await page.goto("/history")
  // Newest due first: the earliest copy is the 206th row.
  await expect(page.getByTestId("publication")).toHaveCount(200)
  await expect(page.getByText("Earliest copy 0")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Load more" })).toBeVisible()
  await page.getByRole("button", { name: "Load more" }).click()
  await expect(page.getByTestId("publication")).toHaveCount(206)
  await expect(page.getByText("Earliest copy 0")).toBeVisible()
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("history-over-200.png") })
  await context.close()
})

test("Load more shows a draft that moved to the top after the first page was read", async ({ browser, baseURL }) => {
  test.setTimeout(180_000)
  const { context, request, page } = await freshUser(browser, baseURL!)

  // The first draft is the oldest, and the copies sort after it.
  const zebra = await createPost(request, "Zebra needle")
  clonePosts({ template: zebra.id, count: 204, prefix: "Moving draft", from: 1 })

  // A live event would refetch the first page, and a refetch that lands while Load more is in flight drops that read; the refresh comes when the test asks for it.
  // page.route does not intercept a WebSocket, so the socket must be mocked: the real one delivers the edit below as an event.
  const events = await quietEvents(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  const rail = page.getByTestId("drafts-rail")
  await expect(rail.getByTestId("draft-row")).toHaveCount(200)
  await expect(rail.getByRole("button", { name: "Load more" })).toBeVisible()
  // The mocked socket still opens, and opening refetches once; let that refetch finish before the click.
  await page.waitForLoadState("networkidle")

  // Any of the five oldest drafts: edited now, it leaves the second page and the cached first page does not hold it.
  const [oldest] = await json(await request.get("/v1/posts?limit=200&offset=200"), Schema.Array(Post))

  if (!oldest) throw new Error("The second page of posts is empty.")
  const edited = await request.patch(`/v1/posts/${oldest.id}`, { data: { body: "Moved to the top", expectedRevision: oldest.revision } })
  expect(edited.ok()).toBe(true)

  // The next page starts after the last row held, so the moved draft is not in it; the refresh a live event starts brings it to the top.
  await rail.getByRole("button", { name: "Load more" }).click()
  await expect(rail.getByTestId("draft-row")).toHaveCount(204)
  events.hint()
  await expect(rail.getByTestId("draft-row")).toHaveCount(205)
  await expect(rail.locator(`[data-post="${oldest.id}"]`)).toHaveCount(1)

  // The oldest draft is past the 200 most recent posts; the palette still finds it by its text.
  await page.keyboard.press("Control+k")
  await page.getByRole("combobox", { name: "Search commands, posts and accounts" }).fill("zebra needle")
  await expect(page.getByRole("option", { name: /Zebra needle/ })).toBeVisible()
  await context.close()
})

test("the Agenda lists every copy when one leaves the first 500-row read before the second", async ({ browser, baseURL }) => {
  test.setTimeout(240_000)
  const { context, request, page } = await freshUser(browser, baseURL!)
  const channel = await connectFake(request, unique("agenda-shift"))
  const ids = await scheduleCopies(request, channel.id, 510, later(600), "Shift copy")

  // A live event would refetch the whole list and hide the gap; the shift must come from the cancel alone.
  await page.route("**/v1/events", (route) => route.abort())
  let secondReads = 0
  // The Agenda reads again on its own; replaying the first answers keeps that second pass from mending the first.
  const answers = new Map<string, APIResponse>()

  await page.route("**/v1/publications*", async (route) => {
    const url = new URL(route.request().url())

    if (url.searchParams.get("limit") !== "500") return route.fallback()
    const earlier = answers.get(url.search)

    if (earlier) return route.fulfill({ response: earlier })

    if (url.searchParams.has("cursor") && ++secondReads === 1) {
      // The farthest copy sits on the first page; once it is gone every row after it slides up one place.
      expect((await request.post(`/v1/posts/${ids.at(-1)}/cancel`)).ok()).toBe(true)
    }

    const response = await route.fetch()
    answers.set(url.search, response)
    await route.fulfill({ response })
  })

  await page.goto("/agenda")
  await expect(page.locator(`[data-testid=agenda-row][data-post="${ids[9]}"]`)).toBeVisible()
  await expect(page.locator(`[data-testid=agenda-row][data-post="${ids[0]}"]`)).toBeVisible()
  expect(secondReads).toBeGreaterThan(0)
  await context.close()
})



