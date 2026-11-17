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
 * - a Threads part ignores its likes wait, or reads the wrong metric, or never goes when the likes arrive
 * - the wait restarts after the part went out, or the check count never moves (so the 7 days never end)
 * - a reply gate counts the author's own earlier part as a reply from others, so part 3 goes one reply early
 * - Bluesky reads one post per request, or a batch asks for a post twice, or for more than getPosts takes (25)
 */
import { Schema } from "effect"
import { mkdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Channel, Post } from "../../packages/domain/src/api.ts"
import { fixture, uploadImage } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { addAccounts, expect, FAKE, fakeFor, fakePostsOf, freshUser, json, MINUTE, publication, receiptsFile, tick, test, unique, untilState, type APIRequestContext } from "../support.ts"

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
  readonly minReplies?: number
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

/** Steps the test clock through the looks (each a later one; the planned gaps add up to 7 days, so a few dozen at most) until the copy is no longer waiting. */
const untilGivenUp = async (request: APIRequestContext, id: string) => {
  for (let step = 0; step < 40 && (await publication(request, id)).state === "scheduled"; step++) {
    const before = (await publication(request, id)).gateChecks
    await tick(request, Date.now() + 8 * DAY)
    await expect.poll(async () => (await publication(request, id)).gateChecks > before || (await publication(request, id)).state !== "scheduled").toBe(true)
  }

  return untilState(request, id, ["published"], 60_000)
}

const raise = async (request: APIRequestContext, id: string, likes: number) =>
  expect((await request.post(`${FAKE()}/__metrics`, { data: { id, likes } })).ok()).toBe(true)

const reply = async (request: APIRequestContext, id: string, replies: number) =>
  expect((await request.post(`${FAKE()}/__metrics`, { data: { id, replies } })).ok()).toBe(true)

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

test("a reply gate counts other people's replies, not the author's own earlier part", async ({ request }) => {
  const account = await connectBluesky(request)
  const tag = unique("t")
  const id = await publishNow(request, account.channelId, `Main ${tag}`, [{ body: `Second ${tag}` }, { body: `Third ${tag}`, minReplies: 2 }])
  await untilWaiting(request, id)
  await expect.poll(async () => (await sentBy(request, account.handle)).length).toBe(2)
  const [main] = await sentBy(request, account.handle)

  // The root shows 2 replies: the author's own second part and one other person. That is one reply from others.
  await reply(request, main!.id, 2)
  await tick(request, Date.now() + 10 * MINUTE)
  await expect.poll(async () => (await publication(request, id)).gateChecks).toBe(1)
  expect(await sentBy(request, account.handle)).toHaveLength(2)

  // 3 replies on the root are two from others.
  await reply(request, main!.id, 3)
  await tick(request, Date.now() + 30 * MINUTE)
  await untilState(request, id, ["published"])
  expect((await sentBy(request, account.handle)).map((p) => p.text)).toEqual([`Main ${tag}`, `Second ${tag}`, `Third ${tag}`])
})

// The 7 days take dozens of far-ahead clock steps, each of which wakes every copy the workspace still holds: a workspace of its own keeps them to this test's.
test("a part that never gets its likes is dropped after 7 days, with the reason, and the post stays published", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  const account = await connectBluesky(request)
  const tag = unique("t")
  const id = await publishNow(request, account.channelId, `Main ${tag}`, [{ body: `Rest ${tag}`, minLikes: 50 }, { body: `Last ${tag}` }])
  await untilWaiting(request, id)

  const done = await untilGivenUp(request, id)
  expect(done.partsNote).toContain("Did not reach 50 likes in 7 days")
  expect(done.errorMessage).toBeNull()
  expect((await sentBy(request, account.handle)).map((p) => p.text)).toEqual([`Main ${tag}`])
  await context.close()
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

test("a Threads part waits for likes read from the post's insights, and goes as a reply when they arrive", async ({ request }) => {
  const handle = unique("parts-threads")
  const channelId = await connectVia(request, "threads", handle)
  const checked = await request.post("/v1/posts/check", { data: { body: "Main", thread: [{ body: "Rest", minLikes: 3 }], channelIds: [channelId] } })
  expect(checked.ok(), await checked.text()).toBe(true)
  const { channels } = await json(checked, Schema.Struct({ channels: Schema.Array(Schema.Struct({ notes: Schema.Array(Schema.String) })) }))
  expect(channels[0]!.notes.join(" ")).not.toContain("counts")

  const tag = unique("t")
  const id = await publishNow(request, channelId, `Main ${tag}`, [{ body: `Rest ${tag}`, minLikes: 3 }])
  const waiting = await untilWaiting(request, id)
  expect(waiting.partPlan.map((p) => p.minLikes)).toEqual([null, 3])
  const [main] = await sentBy(request, handle)

  await raise(request, main!.id, 2)
  await tick(request, Date.now() + 10 * MINUTE)
  await expect.poll(async () => (await publication(request, id)).gateChecks).toBe(1)
  expect((await publication(request, id)).state).toBe("scheduled")
  expect(await sentBy(request, handle)).toHaveLength(1)

  await raise(request, main!.id, 3)
  await tick(request, Date.now() + 30 * MINUTE)
  const done = await untilState(request, id, ["published"])
  const sent = await sentBy(request, handle)
  expect(sent.map((p) => p.text)).toEqual([`Main ${tag}`, `Rest ${tag}`])
  expect(sent[1]!.replyTo).toBe(main!.id)
  expect(done.partsNote).toBeNull()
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

test("the composer sets when the rest goes, for the post and per account; previews and rows show the parts and what each is waiting for", async ({ browser, baseURL }) => {
  const { context: owner, request } = await freshUser(browser, baseURL!)
  const bluesky = await connectBluesky(request)
  const instagram = unique("ui-ig")
  const instagramId = await connectVia(request, "instagram", instagram)
  const tiktok = unique("ui-tt")
  await connectVia(request, "tiktok", tiktok)
  const dir = fileURLToPath(new URL("../results/thread-parts/", import.meta.url))
  mkdirSync(dir, { recursive: true })
  const tag = unique("ui")

  for (const [name, viewport] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
    const page = await owner.newPage()
    await page.setViewportSize(viewport)
    const reply = (n: number) => page.getByRole("textbox", { name: `Reply ${n}`, exact: true })

    try {
      await page.goto("/compose")
      await addAccounts(page, bluesky.handle, instagram, tiktok)
      await page.getByLabel("Text", { exact: true }).fill(`Parts that wait ${tag} ${name}`)
      await page.getByRole("button", { name: "Add reply" }).click()
      await reply(1).fill("The details, once people liked it.")
      // Centred first: a button at the screen's foot sits under a phone's send bar, which returns when the click blurs the field.
      await page.getByRole("button", { name: "Add reply" }).evaluate((el) => el.scrollIntoView({ block: "center" }))
      await page.getByRole("button", { name: "Add reply" }).click()
      await reply(2).fill("And the link.")

      // The post-wide choice sets every part; each part can still be changed.
      const rest = page.getByTestId("send-rest").getByRole("combobox")
      await expect(rest.locator("option")).toHaveText(["Right away", "After 30 minutes", "When it reaches 50 likes"])
      await rest.selectOption("likes")
      await expect(page.getByLabel("When to post reply 1")).toHaveValue("likes")
      await expect(page.getByLabel("Likes before reply 2")).toHaveValue("50")
      await expect(page.getByTestId("count-wait-note")).toContainText("stops after 7 days")
      await expect(page.getByTestId("parts-left-out")).toHaveText("TikTok cannot take replies. Only the first post goes there.")
      await page.getByLabel("Likes before reply 1").fill("20")
      await expect(rest).toHaveValue("set")

      // Instagram shows the parts as comments under the post; Bluesky as a connected thread.
      await expect(page.getByTestId(`preview-${instagramId}`).getByRole("list", { name: "Comments" }).getByRole("listitem")).toHaveText([/The details, once people liked it/, /And the link/])
      await expect(page.getByTestId(`preview-${bluesky.channelId}`).getByRole("list", { name: "Thread" }).getByRole("listitem")).toHaveCount(3)

      // Comments need no media, so the parts raise no problem of their own for Instagram beyond its first part.
      await expect(page.getByTestId("issues")).not.toContainText("Reply 1: Instagram")
      await page.getByTestId(`preview-${instagramId}`).scrollIntoViewIfNeeded()
      await page.getByTestId(`preview-${instagramId}`).screenshot({ path: `${dir}/preview-instagram-${name}.png` })
      await page.getByTestId(`preview-${bluesky.channelId}`).screenshot({ path: `${dir}/preview-bluesky-${name}.png` })

      // One account can send its parts its own way.
      await page.getByTestId(`preview-${bluesky.channelId}`).getByRole("button", { name: "Edit this version" }).click()
      const own = page.getByTestId(`later-${bluesky.channelId}`).getByRole("combobox")
      await own.selectOption("delay")
      await expect(own).toHaveValue("delay")

      await page.locator(":focus").blur()
      await page.getByRole("button", { name: "Save draft" }).click()
      await expect(page.getByText("Draft saved")).toBeVisible()
      const saved = await json(await request.get(`/v1/posts/${new URL(page.url()).pathname.split("/").at(-1)}`), Post)
      expect(saved.thread.map((p) => [p.minLikes, p.delayMinutes])).toEqual([[20, 0], [50, 0]])
      expect(saved.variants.find((v) => v.channelId === bluesky.channelId)?.later).toEqual({ delayMinutes: 30 })
      await page.screenshot({ path: `${dir}/composer-${name}.png`, fullPage: name === "390" })

      // A copy that waits for likes says so in the lists, part by part.
      const created = await request.post("/v1/posts", { data: { body: `Waiting ${tag} ${name}`, thread: [{ body: "After the likes", minLikes: 50 }] } })
      const waiting = await json(created, Post)
      const copyId = await publishNow(request, bluesky.channelId, `Waiting ${tag} ${name}`, [{ body: "After the likes", minLikes: 50 }])
      await untilWaiting(request, copyId)
      await page.goto("/agenda")
      const row = page.locator(`[data-testid="agenda-row"]`).filter({ hasText: `Waiting ${tag} ${name}` })
      await expect(row).toContainText("1 of 2 parts sent · Part 2 waits for 50 likes")
      await row.scrollIntoViewIfNeeded()
      await page.screenshot({ path: `${dir}/agenda-${name}.png` })

      // After 7 days it is given up: published, with the reason and each part's state.
      await untilGivenUp(request, copyId)
      await page.goto("/history")
      const block = page.locator(`[data-testid="post-block"][data-post="${(await publication(request, copyId)).postId}"]`)
      await expect(block.getByTestId("parts-note")).toHaveText(/Did not reach 50 likes in 7 days/)
      await expect(block.getByTestId("part-states").getByRole("listitem")).toHaveText(["Post: sent", "Part 2: not sent"])
      await block.scrollIntoViewIfNeeded()
      await page.screenshot({ path: `${dir}/history-${name}.png` })
      expect(waiting.thread).toHaveLength(1)
    } finally {
      await page.close()
    }
  }

  await owner.close()
})

const Read = Schema.Struct({ path: Schema.String, handle: Schema.String, postIds: Schema.Array(Schema.String) })

/** The post reads a network took for a handle: one entry per request, each with the ids it asked for. */
const readsAt = (path: string, handle: string) =>
  readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).flatMap((line) => {
    const read: unknown = JSON.parse(line)

    return Schema.is(Read)(read) && read.path === path && read.handle === handle ? [read.postIds] : []
  })

const xReads = (handle: string) => readsAt("/x/tweets/read", handle)

test("Bluesky reads every waiting post of an account in one getPosts request", async ({ request }) => {
  const account = await connectBluesky(request)
  const tag = unique("t")

  const ids = [
    await publishNow(request, account.channelId, `A ${tag}`, [{ body: `A rest ${tag}`, minLikes: 5 }]),
    await publishNow(request, account.channelId, `B ${tag}`, [{ body: `B rest ${tag}`, minLikes: 5 }]),
    await publishNow(request, account.channelId, `C ${tag}`, [{ body: `C rest ${tag}`, minLikes: 5 }]),
  ]

  await Promise.all(ids.map((id) => untilWaiting(request, id)))
  const posts = (await sentBy(request, account.handle)).filter((p) => p.text.includes(tag))
  expect(readsAt("/xrpc/getPosts", account.handle)).toEqual([])

  await tick(request, Date.now() + 3 * MINUTE)
  await expect.poll(async () => Promise.all(ids.map(async (id) => (await publication(request, id)).gateChecks))).toEqual([1, 1, 1])
  expect(readsAt("/xrpc/getPosts", account.handle).map((r) => [...r].sort())).toEqual([posts.map((p) => p.id).sort()])
})

test("X reads every waiting post of an account in one request, reads none that waits for nothing, and stops once a part is sent", async ({ request }) => {
  const handle = unique("parts-x")
  const channelId = await connectVia(request, "x", handle)
  const tag = unique("t")

  const ids = [
    await publishNow(request, channelId, `A ${tag}`, [{ body: `A rest ${tag}`, minLikes: 5 }]),
    await publishNow(request, channelId, `B ${tag}`, [{ body: `B rest ${tag}`, minLikes: 5 }]),
    await publishNow(request, channelId, `C ${tag}`, [{ body: `C rest ${tag}`, minLikes: 5 }]),
  ]

  const plain = await publishNow(request, channelId, `Plain ${tag}`, [{ body: `Plain rest ${tag}`, delayMinutes: 30 }])
  await Promise.all([...ids, plain].map((id) => untilWaiting(request, id)))
  const Sent = Schema.Struct({ id: Schema.String, handle: Schema.String, text: Schema.String })
  const posts = (await fakePostsOf(request, handle, Sent)).filter((p) => p.text.includes(tag))
  const idOf = (letter: string) => posts.find((p) => p.text.startsWith(`${letter} `))!.id
  const [a, b, c] = [idOf("A"), idOf("B"), idOf("C")]

  // Nothing is read before the first look.
  expect(xReads(handle)).toEqual([])

  // The first look (2 minutes on) reads the three posts in one request; the post that waits only on a timer is not in it.
  await tick(request, Date.now() + 3 * MINUTE)
  await expect.poll(async () => Promise.all(ids.map(async (id) => (await publication(request, id)).gateChecks))).toEqual([1, 1, 1])
  expect(xReads(handle).map((r) => [...r].sort())).toEqual([[a, b, c].sort()])

  // One post reaches its likes: its part goes, and the other two use what that look read instead of reading again.
  await raise(request, a, 5)
  await tick(request, Date.now() + 2 * 60 * MINUTE)
  await untilState(request, ids[0]!, ["published"])
  await expect.poll(async () => Promise.all(ids.slice(1).map(async (id) => (await publication(request, id)).gateChecks))).toEqual([2, 2])
  expect(xReads(handle)).toHaveLength(2)

  // The post that is done is no longer asked for.
  await raise(request, b, 5)
  await raise(request, c, 5)
  await tick(request, Date.now() + 4 * 60 * MINUTE)
  await Promise.all(ids.map((id) => untilState(request, id, ["published"])))
  const reads = xReads(handle)
  expect(reads).toHaveLength(3)
  expect([...reads[2]!].sort()).toEqual([b, c].sort())

  // Every trigger has fired: later ticks read nothing.
  await tick(request, Date.now() + 3 * DAY)
  expect(xReads(handle)).toHaveLength(3)
})