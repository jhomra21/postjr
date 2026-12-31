/**
 * The publishing failure table from docs/implementation-plan.md, milestone 2.
 * Each test uses its own fake channel, so posts and receipts never mix.
 *
 * Rate-limit waits, failure modes guarded against:
 * - a network that keeps answering "rate limited" fails the post after five tries, though its quota resets within a day
 * - the waits have no end, or the failure does not say it gave up on the waiting
 * - rate-limited tries are taken from the budget of real errors that follow, or taken off the attempt rows
 */
import { expect, test } from "../support.ts"
import { Schema } from "effect"
import { Analytics, Channel, Invalid, Media, Post } from "../../packages/domain/src/api.ts"
import { attachReceipts, connectFake, createPost, fake, fakeFor, fakePosts, json, later, publication, schedule, tick, tickAll, unique, untilState } from "../support.ts"
import { LANDSCAPE_PNG } from "../fixtures.ts"

test.afterEach(async ({ request }) => fake(request, "ok"))

const setup = async (request: Parameters<typeof connectFake>[0], label: string) => {
  const handle = unique(label)
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `${label} test post`)

  return { handle, channel, post }
}

test("overlapping cron runs claim a publication once", async ({ request }) => {
  const { handle, channel, post } = await setup(request, "overlap")
  const due = later()
  const { publications } = await schedule(request, post.id, [channel.id], due)
  await Promise.all([tickAll(request, due + 1000), tickAll(request, due + 1000), tickAll(request, due + 2000)])
  const p = await untilState(request, publications[0]!.id, ["published"])
  expect(p.attempts).toHaveLength(1)
  expect(await fakePosts(request, handle)).toHaveLength(1)
  await attachReceipts(handle)
})

test("a rate limit reschedules at the provider's reset time", async ({ request }) => {
  const { handle, channel, post } = await setup(request, "ratelimit")
  const due = later()
  const { publications } = await schedule(request, post.id, [channel.id], due)
  await fake(request, "rate-limit", { retryInMs: 10 * 60_000 })
  await tick(request, due)
  const limited = await untilState(request, publications[0]!.id, ["scheduled"])
  expect(limited.attemptCount).toBe(1)
  expect(limited.dueAt).toBeGreaterThan(Date.now() + 9 * 60_000)
  await fake(request, "ok")
  await tick(request, limited.dueAt + 1000)
  const done = await untilState(request, publications[0]!.id, ["published"])
  expect(done.attemptCount).toBe(2)
  expect(await fakePosts(request, handle)).toHaveLength(1)
  await attachReceipts(handle)
})

test("rate-limit waits do not spend the five attempts, and stop at 48 hours of waiting with that said", async ({ request }) => {
  const { handle, channel, post } = await setup(request, "ratewait")
  const { publications } = await schedule(request, post.id, [channel.id], later())
  await fake(request, "rate-limit", { retryInMs: 5 * 60 * 60_000 })
  let time = later()

  // 5-hour waits: nine fit in 48 hours, the tenth would pass it. Ten claims, twice the attempt budget.
  for (let attempt = 1; attempt <= 10; attempt++) {
    await tick(request, time)
    await expect.poll(async () => (await publication(request, publications[0]!.id)).attemptCount).toBe(attempt)
    const p = await untilState(request, publications[0]!.id, attempt < 10 ? ["scheduled"] : ["failed"])
    time = Math.max(time, p.dueAt) + 60_000
  }

  const p = await publication(request, publications[0]!.id)
  expect(p.errorCode).toBe("rate_limit_exhausted")
  expect(p.errorMessage).toContain("more than 48 hours")
  expect(p.attempts).toHaveLength(10)
  expect(p.attempts.every((a) => a.outcome === "retryable")).toBe(true)
  expect(await fakePosts(request, handle)).toHaveLength(0)
  await attachReceipts(handle)
})

test("a rate limit does not use up the budget for real errors that follow it", async ({ request }) => {
  const { channel, post } = await setup(request, "ratethenerr")
  const { publications } = await schedule(request, post.id, [channel.id], later())
  let time = later()

  // Four rate limits, then errors: the five error attempts are still all there.
  const modes = ["rate-limit", "rate-limit", "rate-limit", "rate-limit", "error", "error", "error", "error", "error"] as const

  for (const [index, mode] of modes.entries()) {
    await fake(request, mode, { retryInMs: 60_000 })
    await tick(request, time)
    await expect.poll(async () => (await publication(request, publications[0]!.id)).attemptCount).toBe(index + 1)
    const p = await untilState(request, publications[0]!.id, index < modes.length - 1 ? ["scheduled"] : ["failed"])
    time = Math.max(time, p.dueAt) + 60_000
  }

  const p = await publication(request, publications[0]!.id)
  expect(p.errorCode).toBe("attempts_exhausted")
  expect(p.errorMessage).toContain("Gave up after 5 attempts")
})

test("a permanent rejection fails with the provider's message", async ({ request }) => {
  const { handle, channel, post } = await setup(request, "reject")
  await fake(request, "reject")
  const { publications } = await schedule(request, post.id, [channel.id])
  const p = await untilState(request, publications[0]!.id, ["failed"])
  expect(p.errorMessage).toContain("rejected this post")
  expect((await attachReceipts(handle)).filter((r) => r.status === 400)).toHaveLength(1)
})

test("a 401 fails the publication and marks the channel for reconnecting", async ({ request, page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { handle, channel, post } = await setup(request, "unauth")
  await fake(request, "unauthorized")
  const { publications } = await schedule(request, post.id, [channel.id])
  const p = await untilState(request, publications[0]!.id, ["failed"])
  expect(p.errorCode).toBe("unauthorized")
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  expect(channels.find((c) => c.id === channel.id)?.status).toBe("needs_reconnect")
  await page.goto("/")
  await expect(page.getByRole("complementary").getByRole("status")).toContainText(`${handle}`)
  await page.screenshot({ path: test.info().outputPath("reconnect-card.png") })
  // Reconnecting the same account restores it in place.
  await fake(request, "ok")
  const again = await connectFake(request, handle)
  expect(again.id).toBe(channel.id)
})

test("five provider errors fail the publication after five attempts", async ({ request }) => {
  const { handle, channel, post } = await setup(request, "errors")
  const { publications } = await schedule(request, post.id, [channel.id], later())
  await fake(request, "error")
  let time = later()

  for (let attempt = 1; attempt <= 5; attempt++) {
    await tick(request, time)
    await expect.poll(async () => (await publication(request, publications[0]!.id)).attemptCount).toBe(attempt)
    const p = await untilState(request, publications[0]!.id, attempt < 5 ? ["scheduled"] : ["failed"])
    time = Math.max(time, p.dueAt) + 60_000
  }

  const p = await publication(request, publications[0]!.id)
  expect(p.errorCode).toBe("attempts_exhausted")
  expect(await fakePosts(request, handle)).toHaveLength(0)
  expect((await attachReceipts(handle)).filter((r) => r.status === 503)).toHaveLength(5)
})

test("a timeout before the provider acted is retried once and posts once", async ({ request }) => {
  const { handle, channel, post } = await setup(request, "tbefore")
  const due = later()
  const { publications } = await schedule(request, post.id, [channel.id], due)
  await fake(request, "timeout-before")
  await tick(request, due)
  const retry = await untilState(request, publications[0]!.id, ["scheduled"])
  expect(retry.attempts[0]?.outcome).toBe("ambiguous")
  await fake(request, "ok")
  await tick(request, retry.dueAt + 1000)
  await untilState(request, publications[0]!.id, ["published"])
  expect(await fakePosts(request, handle)).toHaveLength(1)
  await attachReceipts(handle)
})

test("a timeout after the provider acted is reconciled without a second post", async ({ request }) => {
  const { handle, channel, post } = await setup(request, "tafter")
  await fake(request, "timeout-after")
  const { publications } = await schedule(request, post.id, [channel.id])
  const p = await untilState(request, publications[0]!.id, ["published"])
  expect(p.externalUrl).toContain("/p/")
  expect(p.attempts.map((a) => a.outcome)).toEqual(["reconciled"])
  expect(await fakePosts(request, handle)).toHaveLength(1)
  expect(await attachReceipts(handle)).toHaveLength(1)
})

test("an outcome nobody can confirm waits for the owner", async ({ request, page }) => {
  const { handle, channel, post } = await setup(request, "review")
  await fake(request, "timeout-after", { readback: "down" })
  const { publications } = await schedule(request, post.id, [channel.id])
  await untilState(request, publications[0]!.id, ["unconfirmed"])
  // The first look waits for the network to settle; the owner is told what it found.
  await tick(request, Date.now() + 10 * 60_000)
  await expect.poll(async () => (await publication(request, publications[0]!.id)).errorMessage ?? "").toContain("Needs review")
  await page.goto("/")
  const item = page.getByTestId("publication").filter({ hasText: handle })
  await expect(item).toHaveAttribute("data-state", "unconfirmed")
  await page.screenshot({ path: test.info().outputPath("needs-review.png"), fullPage: true })
  await item.getByPlaceholder("Paste the live post URL").fill("https://example.com/p/1")
  await item.getByRole("button", { name: "It was published" }).click()
  const resolved = await untilState(request, publications[0]!.id, ["published"])
  expect(resolved.externalUrl).toBe("https://example.com/p/1")
  expect(await fakePosts(request, handle)).toHaveLength(1)
  const analytics = await json(await request.get(`/v1/analytics?from=${Date.now() - 60_000}&to=${Date.now() + 60_000}&channelIds=${channel.id}`), Analytics)
  expect(analytics.accounts[0]).toMatchObject({ posts: 1, read: 0 })
  expect((await publication(request, publications[0]!.id)).metrics).toBeNull()
})

test("cancel refuses after the publisher claims the due copy, including in the browser", async ({ request, page }) => {
  const { channel, post } = await setup(request, "cancel-race")
  const due = Date.now() + 60_000
  const { publications } = await schedule(request, post.id, [channel.id], due)
  await fakeFor(request, channel.handle, { delayMs: 60_000 })
  await page.goto("/agenda")
  const row = page.getByTestId("agenda-row").filter({ hasText: post.body })
  await row.getByRole("button", { name: `Actions for ${post.body.slice(0, 40)}` }).click()
  let releaseCancel!: () => void
  let interceptCancel!: () => void
  const cancelHeld = new Promise<void>((resolve) => { releaseCancel = resolve })
  const cancelArrived = new Promise<void>((resolve) => { interceptCancel = resolve })
  await page.route(`**/v1/posts/${post.id}/cancel*`, async (route) => {
    interceptCancel()
    await cancelHeld
    await route.continue()
  })
  const cancelResult = page.waitForResponse((response) => response.url().includes(`/v1/posts/${post.id}/cancel`))
  await page.getByRole("menuitem", { name: "Move to drafts" }).click()
  await cancelArrived
  await tick(request, due + 1000)
  await untilState(request, publications[0]!.id, ["publishing"])

  releaseCancel()
  const refused = await cancelResult
  expect(refused.status()).toBe(409)
  expect((await publication(request, publications[0]!.id)).state).toBe("publishing")
  await expect(page.getByText("Could not move to drafts")).toBeVisible()
  await expect(page.getByText("Moved to drafts")).toHaveCount(0)
})

test("editing a scheduled post gives every due-time group the new content", async ({ request }) => {
  const { handle, channel, post } = await setup(request, "edit")
  const otherHandle = unique("edit-variant")
  const otherChannel = await connectFake(request, otherHandle)
  const due = later()
  const otherDue = due + 60_000
  const first = await schedule(request, post.id, [channel.id], due)
  const second = await schedule(request, post.id, [otherChannel.id], otherDue)

  const image = await request.post("/v1/media", {
    data: LANDSCAPE_PNG,
    headers: { "content-type": "image/png" },
  })

  expect(image.ok(), await image.text()).toBe(true)
  const media = await json(image, Media)

  const edited = await request.patch(`/v1/posts/${post.id}`, {
    data: { body: "edited text", media: [{ assetId: media.id, alt: "" }], variants: [{ channelId: otherChannel.id, body: "edited variant" }] },
  })

  expect(edited.ok(), await edited.text()).toBe(true)

  const body = await json(edited, Post)

  expect(body.revision).toBe(2)
  expect(body.media).toEqual([{ assetId: media.id, alt: "A fake description of the image." }])
  expect(body.publications.map((p) => [p.channelId, p.dueAt])).toEqual([[channel.id, due], [otherChannel.id, otherDue]])

  // The copies are the ones first scheduled, each still at its own time.
  expect(body.publications.map((p) => p.id)).toEqual([first.publications[0]!.id, second.publications.find((p) => p.channelId === otherChannel.id)!.id])

  await tick(request, otherDue)

  for (const copy of body.publications) await untilState(request, copy.id, ["published"])
  expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual(["edited text"])
  expect((await fakePosts(request, otherHandle)).map((p) => p.text)).toEqual(["edited variant"])

  for (const h of [handle, otherHandle]) {
    expect((await fakePosts(request, h))[0]?.images[0]?.alt).toBe(body.media[0]!.alt)
    await attachReceipts(h)
  }
})

test("cancelling before the due time publishes nothing", async ({ request }) => {
  const { handle, channel, post } = await setup(request, "cancel")
  const due = later()
  const { publications } = await schedule(request, post.id, [channel.id], due)
  expect((await request.post(`/v1/posts/${post.id}/cancel`)).ok()).toBe(true)
  expect((await request.post(`/v1/posts/${post.id}/cancel`)).ok()).toBe(true)
  await tick(request, due + 1000)
  expect((await publication(request, publications[0]!.id)).state).toBe("cancelled")
  expect(await fakePosts(request, handle)).toHaveLength(0)
})

test("text over a network's limit is refused before scheduling", async ({ request }) => {
  const { channel } = await setup(request, "limit")
  const post = await createPost(request, "x".repeat(501))
  const response = await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id] } })
  expect(response.status()).toBe(422)
  const body = await json(response, Invalid)
  expect(body.problems?.[channel.id]?.[0]).toContain("500 characters")
})
