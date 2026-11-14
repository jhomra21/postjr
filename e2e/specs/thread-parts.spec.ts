/**
 * When the later parts of a post go out, and where: after a wait, when the first post has enough likes, and as comments on
 * Instagram. Through PostJr's real Bluesky and Instagram adapters and the fake network's copies, which model reply ids,
 * comments and like counts the test raises (POST /__metrics). The test clock (`tick`) stands in for the minutes and days.
 *
 * Failure modes guarded against:
 * - a part that waits for likes goes out at once, or goes out with no likes, or never goes out when the likes arrive
 * - the wait never ends: the copy stays scheduled for good, or the give-up leaves no reason, or marks the post failed
 * - the give-up sends the part anyway, or sends it twice, or drops part 1
 * - a delayed part goes out before its wait is over
 * - Instagram parts after the first are separate posts, are out of order, or are not on the post they answer
 * - a comment Instagram refuses marks the published post failed
 * - a network that cannot read counts accepts a likes wait it can never check
 * - the wait restarts after the part went out, or the check count never moves (so the 7 days never end)
 */
import { Schema } from "effect"
import { Channel, Post } from "../../packages/domain/src/api.ts"
import { fixture, uploadImage } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { expect, FAKE, fakeFor, fakePostsOf, json, MINUTE, publication, tick, test, unique, untilState, type APIRequestContext } from "../support.ts"

const DAY = 24 * 60 * MINUTE

const Sent = Schema.Struct({ id: Schema.String, handle: Schema.String, text: Schema.String, replyTo: Schema.NullOr(Schema.String) })

const sentBy = (request: APIRequestContext, handle: string) => fakePostsOf(request, handle, Sent)

const connectBluesky = async (request: APIRequestContext) => {
  const handle = unique("parts-bsky")
  const response = await request.post("/v1/channels/bluesky", { data: { identifier: handle, appPassword: "app-password", service: FAKE() } })
  expect(response.ok(), await response.text()).toBe(true)

  return { handle, channelId: (await json(response, Channel)).id }
}

interface Part {
  readonly body: string
  readonly delayMinutes?: number
  readonly minLikes?: number
}

const publishNow = async (request: APIRequestContext, channelId: string, body: string, thread: ReadonlyArray<Part>, media: Array<{ assetId: string; alt: string }> = []) => {
  const created = await request.post("/v1/posts", { data: { body, thread, media } })
  expect(created.ok(), await created.text()).toBe(true)
  const post = await json(created, Post)
  const response = await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channelId] } })
  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Post)).publications.filter((p) => p.channelId === channelId).at(-1)!.id
}

const untilWaiting = async (request: APIRequestContext, id: string) => {
  await expect.poll(async () => (await publication(request, id)).betweenParts, { timeout: 30_000 }).toBe(true)

  return publication(request, id)
}

const raise = async (request: APIRequestContext, id: string, likes: number) =>
  expect((await request.post(`${FAKE()}/__metrics`, { data: { id, likes } })).ok()).toBe(true)

test("a part that waits for likes stays back until the first post has them, then goes as a reply", async ({ request }) => {
  const account = await connectBluesky(request)
  const tag = unique("t")
  const id = await publishNow(request, account.channelId, `Main ${tag}`, [{ body: `Rest ${tag}`, minLikes: 3 }])
  const waiting = await untilWaiting(request, id)
  expect(waiting.partPlan.map((p) => p.minLikes)).toEqual([null, 3])
  const [main] = await sentBy(request, account.handle)

  // Too early for the first look: nothing is read and nothing goes out.
  await tick(request, Date.now() + MINUTE)
  expect(await sentBy(request, account.handle)).toHaveLength(1)

  // A look with 2 likes is not enough; the next one is later.
  await raise(request, main!.id, 2)
  await tick(request, Date.now() + 10 * MINUTE)
  await expect.poll(async () => (await publication(request, id)).gateChecks).toBe(1)
  expect((await publication(request, id)).state).toBe("scheduled")
  expect(await sentBy(request, account.handle)).toHaveLength(1)

  await raise(request, main!.id, 3)
  await tick(request, Date.now() + 30 * MINUTE)
  const done = await untilState(request, id, ["published"])
  const sent = await sentBy(request, account.handle)
  expect(sent.map((p) => p.text)).toEqual([`Main ${tag}`, `Rest ${tag}`])
  expect(sent[1]!.replyTo).toBe(main!.id)
  expect(done.partsNote).toBeNull()
})

test("a part that never gets its likes is dropped after 7 days, with the reason, and the post stays published", async ({ request }) => {
  const account = await connectBluesky(request)
  const tag = unique("t")
  const id = await publishNow(request, account.channelId, `Main ${tag}`, [{ body: `Rest ${tag}`, minLikes: 50 }, { body: `Last ${tag}` }])
  await untilWaiting(request, id)

  // Each step is a later look; the planned gaps add up to 7 days, so a few dozen steps at most.
  for (let step = 0; step < 40 && (await publication(request, id)).state === "scheduled"; step++) {
    const before = (await publication(request, id)).gateChecks
    await tick(request, Date.now() + 8 * DAY)
    await expect.poll(async () => (await publication(request, id)).gateChecks > before || (await publication(request, id)).state !== "scheduled").toBe(true)
  }

  const done = await untilState(request, id, ["published"])
  expect(done.partsNote).toContain("Did not reach 50 likes in 7 days")
  expect(done.errorMessage).toBeNull()
  expect((await sentBy(request, account.handle)).map((p) => p.text)).toEqual([`Main ${tag}`])
})

test("a part that waits 5 minutes does not go before then, and goes on its own after", async ({ request }) => {
  const account = await connectBluesky(request)
  const tag = unique("t")
  const id = await publishNow(request, account.channelId, `Main ${tag}`, [{ body: `Rest ${tag}`, delayMinutes: 5 }])
  await untilWaiting(request, id)

  await tick(request, Date.now() + 2 * MINUTE)
  expect(await sentBy(request, account.handle)).toHaveLength(1)

  await tick(request, Date.now() + 6 * MINUTE)
  await untilState(request, id, ["published"])
  expect((await sentBy(request, account.handle)).map((p) => p.text)).toEqual([`Main ${tag}`, `Rest ${tag}`])
})

test("a network that cannot read counts says so, and sends the part right away", async ({ request }) => {
  const handle = unique("parts-threads")
  const channelId = await connectVia(request, "threads", handle)
  const checked = await request.post("/v1/posts/check", { data: { body: "Main", thread: [{ body: "Rest", minLikes: 3 }], channelIds: [channelId] } })
  expect(checked.ok(), await checked.text()).toBe(true)
  const { channels } = await json(checked, Schema.Struct({ channels: Schema.Array(Schema.Struct({ notes: Schema.Array(Schema.String) })) }))
  expect(channels[0]!.notes.join(" ")).toContain("does not let PostJr read this post's counts")

  const tag = unique("t")
  const id = await publishNow(request, channelId, `Main ${tag}`, [{ body: `Rest ${tag}`, minLikes: 3 }])
  await untilState(request, id, ["published"])
  expect((await sentBy(request, handle)).map((p) => p.text)).toEqual([`Main ${tag}`, `Rest ${tag}`])
})

test("Instagram sends the later parts as comments on the post, in order", async ({ request }) => {
  const handle = unique("parts-ig")
  const channelId = await connectVia(request, "instagram", handle)
  const image = await uploadImage(request, fixture("square.jpg"), "image/jpeg")
  const tag = unique("t")
  const id = await publishNow(request, channelId, `Main ${tag}`, [{ body: `First ${tag}` }, { body: `Second ${tag}` }], [{ assetId: image.id, alt: "A square" }])
  const done = await untilState(request, id, ["published"], 30_000)
  expect(done.comments).toBe(true)
  const sent = await sentBy(request, handle)
  expect(sent.map((p) => p.text)).toEqual([`Main ${tag}`, `First ${tag}`, `Second ${tag}`])
  expect(sent[1]!.replyTo).toBe(sent[0]!.id)
  expect(sent[2]!.replyTo).toBe(sent[0]!.id)
  expect(done.externalUrl).toContain("/instagram/p/")
})

test("a comment Instagram refuses leaves the post published, with the reason", async ({ request }) => {
  const handle = unique("parts-ig-refuse")
  const channelId = await connectVia(request, "instagram", handle)
  await fakeFor(request, handle, { commentsRefused: true })
  const image = await uploadImage(request, fixture("square.jpg"), "image/jpeg")
  const tag = unique("t")
  const id = await publishNow(request, channelId, `Main ${tag}`, [{ body: `First ${tag}` }], [{ assetId: image.id, alt: "A square" }])
  const done = await untilState(request, id, ["published", "failed"], 30_000)
  expect(done.state).toBe("published")
  expect(done.partsNote).toContain("instagram_manage_comments")
  expect((await sentBy(request, handle)).map((p) => p.text)).toEqual([`Main ${tag}`])
})
