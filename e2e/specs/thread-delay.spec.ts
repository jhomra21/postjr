/**
 * A wait between the parts of a thread (`delayMinutes` on a follow-up part), through PostJr's real Bluesky adapter and the
 * fake network's Bluesky. The shortest wait is a minute, so the two timing tests move the workspace alarm to the wait's
 * end with fireAlarm (support.ts) instead of waiting for it.
 *
 * Failure modes guarded against:
 * - the alarm is armed later than the wait ends, so only the real clock (or the cron) would ever send the part
 * - a run just before the wait ends sends the part early, or a run at its end sends it twice (the alarm and its claim race)
 * - the moved clock leaks: it is one alarm run in this workspace, so another test's rows are never judged by it
 * - a delayed part goes out early (with the part before it), or never goes out, or needs a browser open to go out
 * - the parts go out of order, or a delayed part is not a reply to the part before it
 * - the copy reads "published" (or sends its webhook) before the last part is out, or reads plain "scheduled" while some parts are out
 * - a part that fails after its wait is sent again with the parts before it, or its retry waits again for a wait that already passed
 * - a cancelled or rescheduled thread posts part 1 twice, or sends a part after it was cancelled
 * - deleting from the network leaves a sent part, or lets a pending part go out afterwards
 * - a delay outside 0 to 7 days, or one that is not whole minutes, is saved
 * - the composer drops a chosen delay on save, or the rows hide how far a thread got
 */
import { Schema } from "effect"
import { mkdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Channel, Post } from "../../packages/domain/src/api.ts"
import { addAccounts, armedAlarm, expect, FAKE, fakeFor, fakePostsOf, fireAlarm, json, MINUTE, workspaceState, publication, test, unique, untilState, type APIRequestContext } from "../support.ts"

const Sent = Schema.Struct({ id: Schema.String, handle: Schema.String, text: Schema.String, replyTo: Schema.NullOr(Schema.String) })

const sentBy = (request: APIRequestContext, handle: string) => fakePostsOf(request, handle, Sent)

const connectBluesky = async (request: APIRequestContext) => {
  const handle = unique("delay-bsky")
  const response = await request.post("/v1/channels/bluesky", { data: { identifier: handle, appPassword: "app-password", service: FAKE() } })
  expect(response.ok(), await response.text()).toBe(true)

  return { handle, channelId: (await json(response, Channel)).id }
}

const createThread = async (request: APIRequestContext, body: string, thread: ReadonlyArray<{ readonly body: string; readonly delayMinutes?: number }>) => {
  const response = await request.post("/v1/posts", { data: { body, thread } })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Post)
}

/** Publishes now and answers the copy's id. */
const publishNow = async (request: APIRequestContext, postId: string, channelId: string) => {
  const response = await request.post(`/v1/posts/${postId}/schedule`, { data: { channelIds: [channelId] } })
  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Post)).publications.filter((p) => p.channelId === channelId).at(-1)!.id
}

/** Waits until part 1 is out and the copy waits for the next part. */
const untilBetweenParts = async (request: APIRequestContext, id: string) => {
  await expect.poll(async () => (await publication(request, id)).betweenParts, { timeout: 15_000 }).toBe(true)

  return publication(request, id)
}

test("a delayed part goes out a minute after the part before it, on its own, in order", async ({ request }) => {
  const account = await connectBluesky(request)
  const tag = unique("t")
  const post = await createThread(request, `One ${tag}`, [{ body: `Two ${tag}`, delayMinutes: 1 }, { body: `Three ${tag}` }])
  expect(post.thread.map((part) => part.delayMinutes)).toEqual([1, 0])

  const started = Date.now()
  const id = await publishNow(request, post.id, account.channelId)
  const waiting = await untilBetweenParts(request, id)
  const seen = Date.now()

  // Part 1 is out; the copy is not published, and it says when part 2 goes: a minute after part 1 was sent.
  expect(waiting).toMatchObject({ state: "scheduled", partCount: 3, betweenParts: true })
  expect(waiting.parts.map((p) => p.index)).toEqual([1])
  expect(waiting.dueAt).toBeGreaterThanOrEqual(started + MINUTE)
  expect(waiting.dueAt).toBeLessThanOrEqual(seen + MINUTE)
  expect((await sentBy(request, account.handle)).map((p) => p.text)).toEqual([`One ${tag}`])

  // The alarm is armed no later than the wait's end: it is what sends the part, with no browser and no cron.
  expect(await armedAlarm(request)).toBeLessThanOrEqual(waiting.dueAt)

  // Nothing goes out early: a run a second before the wait ends sends nothing.
  await fireAlarm(request, waiting.dueAt - 1000)
  expect((await sentBy(request, account.handle)).map((p) => p.text)).toEqual([`One ${tag}`])
  expect((await publication(request, id)).state).toBe("scheduled")

  // At its time part 2 goes, and part 3, which has no wait, follows at once and finishes the copy.
  await fireAlarm(request, waiting.dueAt)
  const done = await untilState(request, id, ["published", "failed"])
  expect(done.state, done.errorMessage ?? "").toBe("published")

  const posts = await sentBy(request, account.handle)
  expect(posts.map((p) => p.text)).toEqual([`One ${tag}`, `Two ${tag}`, `Three ${tag}`])
  expect(posts.map((p) => p.replyTo)).toEqual([null, posts[0]!.id, posts[1]!.id])
  expect(done).toMatchObject({ betweenParts: false, partCount: 3 })
  expect(done.parts.map((p) => p.externalId)).toEqual(posts.map((p) => p.id))
})

test("a part that fails after its wait retries itself and the parts after it, never the part before, and not after a second wait", async ({ request }) => {
  const account = await connectBluesky(request)
  const tag = unique("t")
  await fakeFor(request, account.handle, { rejectNth: 2 })
  const post = await createThread(request, `One ${tag}`, [{ body: `Two ${tag}`, delayMinutes: 1 }, { body: `Three ${tag}` }])
  const id = await publishNow(request, post.id, account.channelId)
  const waiting = await untilBetweenParts(request, id)
  await fireAlarm(request, waiting.dueAt)

  const failed = await untilState(request, id, ["failed"])
  expect(failed.errorMessage).toMatch(/^Part 2 of 3: /)
  expect(failed.parts.map((p) => p.index)).toEqual([1])
  expect(failed.betweenParts).toBe(false)
  expect((await sentBy(request, account.handle)).map((p) => p.text)).toEqual([`One ${tag}`])

  // The wait before part 2 is long past, so the retry sends part 2 now: parts 2 and 3, and part 1 is not sent again.
  await fakeFor(request, account.handle, { rejectNth: 0 })
  const retriedId = await publishNow(request, post.id, account.channelId)
  // The wait is counted from part 1, so it is over at the end of the first wait, not a second one after the failure.
  expect((await publication(request, retriedId)).dueAt).toBeLessThanOrEqual(waiting.dueAt)
  expect((await publication(request, id)).state).toBe("cancelled")
  expect((await publication(request, id)).errorMessage).toBe(failed.errorMessage)
  await fireAlarm(request, waiting.dueAt)
  const retried = await untilState(request, retriedId, ["published", "failed"])
  expect(retried.state, retried.errorMessage ?? "").toBe("published")

  const posts = await sentBy(request, account.handle)
  expect(posts.map((p) => p.text)).toEqual([`One ${tag}`, `Two ${tag}`, `Three ${tag}`])
  expect(posts.map((p) => p.replyTo)).toEqual([null, posts[0]!.id, posts[1]!.id])
})

test("a cancelled thread keeps its sent part, and scheduling it again sends part 1 no more and waits out the rest of the wait", async ({ request }) => {
  const account = await connectBluesky(request)
  const tag = unique("t")
  const post = await createThread(request, `One ${tag}`, [{ body: `Two ${tag}`, delayMinutes: 5 }])
  const id = await publishNow(request, post.id, account.channelId)
  const waiting = await untilBetweenParts(request, id)

  expect((await request.post(`/v1/posts/${post.id}/cancel`)).ok()).toBe(true)
  expect(await publication(request, id)).toMatchObject({ state: "cancelled", betweenParts: false })
  expect((await publication(request, id)).parts.map((p) => p.index)).toEqual([1])

  // Scheduled again, the thread carries on from part 2 at the same time, and part 1 is not posted a second time.
  const again = await publication(request, await publishNow(request, post.id, account.channelId))
  expect(again).toMatchObject({ state: "scheduled", betweenParts: true })
  expect(again.parts.map((p) => p.index)).toEqual([1])
  expect(again.dueAt).toBe(waiting.dueAt)
  expect((await sentBy(request, account.handle)).map((p) => p.text)).toEqual([`One ${tag}`])
})

test("deleting from the network removes the sent part and cancels the part still waiting", async ({ request }) => {
  const account = await connectBluesky(request)
  const tag = unique("t")
  const post = await createThread(request, `One ${tag}`, [{ body: `Two ${tag}`, delayMinutes: 5 }, { body: `Three ${tag}` }])
  const id = await publishNow(request, post.id, account.channelId)
  await untilBetweenParts(request, id)
  expect(await sentBy(request, account.handle)).toHaveLength(1)

  expect((await request.post(`/v1/publications/${id}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, id)).deletion, { timeout: 30_000 }).toBe("deleted")
  const gone = await publication(request, id)
  expect(gone).toMatchObject({ state: "cancelled", betweenParts: false })
  expect(await sentBy(request, account.handle)).toHaveLength(0)

  // Delete on a second thread waiting for a part deletes the sent part and keeps the post, marked Deleted.
  const other = await createThread(request, `Other ${tag}`, [{ body: `Other two ${tag}`, delayMinutes: 5 }])
  const otherId = await publishNow(request, other.id, account.channelId)
  await untilBetweenParts(request, otherId)
  const removed = await request.post("/v1/posts/delete", { data: { postIds: [other.id], fromNetworks: true } })
  expect(removed.ok(), await removed.text()).toBe(true)
  await expect.poll(async () => (await publication(request, otherId)).deletion, { timeout: 30_000 }).toBe("deleted")
  expect((await request.get(`/v1/posts/${other.id}`)).status()).toBe(200)
  expect(await sentBy(request, account.handle)).toHaveLength(0)
})

test("a wait outside 0 to 7 days, or in fractions of a minute, is refused", async ({ request }) => {
  for (const delayMinutes of [-1, 10_081, 1.5]) {
    const response = await request.post("/v1/posts", { data: { body: "Too long", thread: [{ body: "Two", delayMinutes }] } })
    expect(response.status(), `${delayMinutes}`).toBe(400)
  }

  const week = await request.post("/v1/posts", { data: { body: "A week", thread: [{ body: "Two", delayMinutes: 10_080 }] } })
  expect(week.ok(), await week.text()).toBe(true)
})

test("the composer sets a wait per part, and the rows say how far a thread got and when its next part goes", async ({ browser, baseURL, request }) => {
  const account = await connectBluesky(request)
  const dir = fileURLToPath(new URL("../results/thread-delay/", import.meta.url))
  mkdirSync(dir, { recursive: true })
  const tag = unique("ui")

  for (const [name, viewport] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
    const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport })
    const page = await context.newPage()
    const reply = (n: number) => page.getByRole("textbox", { name: `Reply ${n}`, exact: true })

    try {
      await page.goto("/compose")
      await addAccounts(page, account.handle)
      await page.getByLabel("Text", { exact: true }).fill(`A thread with a wait ${tag} ${name}`)
      await page.getByRole("button", { name: "Add reply" }).click()
      await reply(1).fill("An hour later: the numbers.")
      await page.getByRole("button", { name: "Add reply" }).click()
      await reply(2).fill("And a day after that: what we learned.")

      // The default is right after; the menu offers the presets and a custom number of minutes.
      const when1 = page.getByLabel("When to post reply 1")
      await expect(when1).toHaveValue("0")
      await expect(when1.locator("option")).toHaveText(["Right away", "After 5 min", "After 15 min", "After 1 h", "After 3 h", "After 1 d", "Custom", "When it reaches likes", "When it gets comments"])
      await when1.selectOption("60")
      await page.getByLabel("When to post reply 2").selectOption("custom")
      await page.getByLabel("Minutes before reply 2").fill("90")
      await expect(page.getByLabel("Minutes before reply 2")).toHaveValue("90")

      // The phone's send bar is out of sight while a field has focus.
      await page.locator(":focus").blur()
      await page.getByRole("button", { name: "Save draft" }).click()
      await expect(page.getByText("Draft saved")).toBeVisible()
      const saved = await json(await request.get(`/v1/posts/${new URL(page.url()).pathname.split("/").at(-1)}`), Post)
      expect(saved.thread.map((p) => [p.body, p.delayMinutes])).toEqual([["An hour later: the numbers.", 60], ["And a day after that: what we learned.", 90]])
      await page.screenshot({ path: `${dir}/composer-${name}.png`, fullPage: name === "390" })

      // A thread with part 1 out and part 2 waiting reads as publishing, with its progress and the time of the next part.
      const sent = await createThread(request, `Half sent ${tag} ${name}`, [{ body: "Second", delayMinutes: 180 }, { body: "Third" }])
      const copyId = await publishNow(request, sent.id, account.channelId)
      const waiting = await untilBetweenParts(request, copyId)

      await page.goto("/agenda")
      const row = page.locator(`[data-testid="agenda-row"][data-post="${sent.id}"]`)
      await expect(row).toContainText(`Half sent ${tag} ${name}`)
      await expect(row).toContainText("Publishing")
      await expect(row).not.toContainText("Scheduled")
      await expect(row).toContainText("1 of 3 parts sent · Part 2 at ")
      await row.scrollIntoViewIfNeeded()
      await page.screenshot({ path: `${dir}/agenda-${name}.png` })

      await page.goto(`/posts/${sent.id}`)
      await expect(page.getByTestId("parts-status")).toContainText("1 of 3 parts sent · Part 2 at ")
      await page.screenshot({ path: `${dir}/post-${name}.png`, fullPage: name === "390" })

      // The post is left as the person would find it, then taken off the network so nothing waits behind this test.
      expect((await request.post(`/v1/publications/${copyId}/delete`)).ok()).toBe(true)
      expect(waiting.betweenParts).toBe(true)
    } finally {
      await context.close()
    }
  }
})
