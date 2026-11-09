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
 */
import { BulkCreateResult } from "../../packages/domain/src/api.ts"
import { connectFake, createPost, expect, freshUser, json, later, MINUTE, test, unique, type APIRequestContext } from "../support.ts"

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

test("the Agenda lists the nearest departure and every draft with more than 200 posts scheduled", async ({ browser, baseURL }) => {
  test.setTimeout(180_000)
  const { context, request, page } = await freshUser(browser, baseURL!)
  const channel = await connectFake(request, unique("lists"))
  const drafts = await Promise.all([1, 2, 3].map((n) => createPost(request, `Old draft ${n}`)))
  await scheduleMany(request, channel.id, 210, later(600), "Far copy")
  const [nearest] = await scheduleMany(request, channel.id, 1, later(30), "Nearest copy")

  await page.goto("/agenda")
  // 211 copies, each its own post: the newest 200 by due time would leave out the nearest eleven.
  await expect(page.locator(`[data-testid=agenda-row][data-post="${nearest}"]`)).toBeVisible()
  await expect(page.getByTestId("agenda-row")).toHaveCount(211)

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
  const ids = [...(await scheduleMany(request, channel.id, 1, later(60), "Earliest copy")), ...(await scheduleMany(request, channel.id, 205, later(120), "Later copy"))]

  // Cancelled copies are history; ten cancels at a time keeps the run short without flooding the worker.
  for (let start = 0; start < ids.length; start += 10) {
    await Promise.all(ids.slice(start, start + 10).map(async (id) => expect((await request.post(`/v1/posts/${id}/cancel`)).ok()).toBe(true)))
  }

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
