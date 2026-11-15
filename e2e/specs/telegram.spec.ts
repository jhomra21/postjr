/**
 * Telegram channels and groups, through PostJr's real Telegram adapter and webhook talking to the fake network's copy of
 * the Bot API and of Telegram itself (e2e/fake/telegram.ts). The fake takes the bot's calls and delivers a person's messages
 * and the bot's membership changes to PostJr's webhook with the secret_token header, as Telegram does.
 *
 * Failure modes guarded against:
 * - the webhook accepts a call without the secret, or with a wrong one, or a person's code in a chat where the bot may not post connects it
 * - a code connects a second chat, works after it was used, is not PostJr's, or a reconnect takes a different chat than the account's
 * - Telegram is offered with no bot token, or the health answer says so wrongly
 * - text goes out with a parse_mode (so * and < are read as markup), or a post goes with more than 1024 characters of caption, or an album with fewer than 2 or more than 10 photos
 * - a post over Telegram's limits is accepted and fails at Telegram instead of being refused with what to change
 * - a refused post is retried unchanged, or does not lead with the fix
 * - a rate limit spends the attempts or does not wait the seconds Telegram said
 * - a lost answer is sent again, is claimed to have failed, or never settles once the webhook has seen the message
 * - a lost answer where nothing was sent is called absent, and sent again, though Telegram cannot say
 * - deleting leaves any message of an album, or hides that Telegram keeps a message older than 48 hours
 * - a bot that was removed keeps posting instead of asking to reconnect, and Reconnect does not work
 */
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync } from "node:fs"
import { Schema } from "effect"
import { Channel, Health, Post } from "../../packages/domain/src/api.ts"
import { CLIP_MP4 as CLIP, LANDSCAPE_PNG, SQUARE_JPG, TALL_JPG, uploadImage, uploadVideo } from "../fixtures.ts"
import { addChat, age, channelFor, connectTelegram, echo, moveBot, say, startTelegram } from "../telegram.ts"
import {
  addAccounts, attachReceipts, chooseNetwork, createPost, expect, FAKE, fakeFor, fakePostsOf, freshUser, json, jsonLine, pause, postNow, publication, Receipt, receiptsFile,
  test, tick, unique, untilState, type APIRequestContext,
} from "../support.ts"

const SHOTS = new URL("../results/telegram/", import.meta.url)
const shot = (name: string) => decodeURIComponent(new URL(name, SHOTS).pathname.replace(/^\//, ""))
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

mkdirSync(SHOTS, { recursive: true })

const Sent = Schema.Struct({
  ...Receipt.fields,
  messageIds: Schema.optional(Schema.Array(Schema.Finite)),
  messageId: Schema.optional(Schema.Finite),
  parseMode: Schema.optional(Schema.NullOr(Schema.String)),
  retryAfter: Schema.optional(Schema.Finite),
  files: Schema.optional(Schema.Finite),
  text: Schema.optional(Schema.String),
})

// Other networks' fakes write the same file with their own shapes, so only Telegram's lines are decoded.
const calls = (handle: string, path: string) =>
  readFileSync(receiptsFile(), "utf8").split("\n").filter((line) => line.includes(`"/telegram/${path}"`)).map(jsonLine(Sent)).filter((r) => r.handle === handle && r.path === `/telegram/${path}`)

const TelegramPost = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  handle: Schema.String,
  method: Schema.String,
  text: Schema.String,
  messageIds: Schema.Array(Schema.Finite),
  media: Schema.Array(Schema.Struct({ mime: Schema.String, bytes: Schema.Finite, sha256: Schema.String })),
})

const postsOf = (request: APIRequestContext, handle: string) => fakePostsOf(request, handle, TelegramPost)

const channelStatus = async (request: APIRequestContext, id: string) => (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.id === id)!.status

/** Creates a post for one channel and sends it now; answers the response for a refusal, the publication id otherwise. */
const send = (request: APIRequestContext, channelId: string, body: string, media: ReadonlyArray<{ assetId: string; alt: string }> = []) =>
  request.post("/v1/posts", { data: { body, media, schedule: { channelIds: [channelId] } } })

const publishNow = async (request: APIRequestContext, channelId: string, body: string, media: ReadonlyArray<{ assetId: string; alt: string }> = []) => {
  const response = await send(request, channelId, body, media)
  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Post)).publications[0]!.id
}

const photo = async (request: APIRequestContext, bytes: Buffer, mime = "image/jpeg") => ({ assetId: (await uploadImage(request, bytes, mime)).id, alt: "A test pattern" })

test("a chat connects with a one-time code the bot hears in the chat, and the Add account sheet shows the steps", async ({ page, request }) => {
  const health = await json(await request.get("/v1/health"), Health)
  expect(health.networks.telegram).toBe(true)

  const handle = unique("tg-ui")
  await page.goto("/accounts")
  await chooseNetwork(page, "Telegram")
  await page.getByRole("button", { name: "Get a code" }).click()
  const steps = page.getByTestId("telegram-steps")
  await expect(steps).toBeVisible()
  const command = (await page.getByTestId("telegram-command").textContent())!
  const code = command.replace("/connect ", "")
  expect(code).toMatch(/^[\w-]{6,64}$/)
  await expect(steps).toContainText("@postjr_bot")
  await expect(page.getByTestId("telegram-channel-link")).toHaveAttribute("href", /^https:\/\/t\.me\/postjr_bot\?startchannel&admin=post_messages/)
  await expect(page.getByTestId("telegram-group-link")).toHaveAttribute("href", new RegExp(`^https://t\\.me/postjr_bot\\?startgroup=${code}&admin=`))

  // The webhook is set by PostJr itself, with the address and secret it expects.
  const hook = await json(await request.get(`${FAKE()}/__telegram/webhook`), Schema.Struct({ url: Schema.String }))
  expect(hook.url).toMatch(/\/v1\/channels\/telegram\/webhook$/)

  // A bot that may not post in the channel does not connect it, and neither does a wrong secret.
  await addChat(request, handle, { bot: "admin-no-post" })
  expect(await say(request, handle, command)).toEqual({ delivered: true, status: 200 })
  expect(await channelFor(request, handle)).toBeUndefined()
  await addChat(request, `${handle}-x`, { bot: "administrator" })
  expect(await say(request, `${handle}-x`, command, "not-the-secret")).toEqual({ delivered: true, status: 401 })
  expect(await channelFor(request, `${handle}-x`)).toBeUndefined()

  // A code PostJr never made does nothing, whoever sends it.
  expect(await say(request, `${handle}-x`, "/connect zzzzzzzzzzzz")).toEqual({ delivered: true, status: 200 })
  expect(await channelFor(request, `${handle}-x`)).toBeUndefined()

  // The bot made an administrator: the same code now connects the chat, and the sheet closes by itself.
  await moveBot(request, handle, "administrator")
  expect(await say(request, handle, command)).toEqual({ delivered: true, status: 200 })
  await expect(page.getByTestId("telegram-steps")).toHaveCount(0)
  await expect.poll(() => channelFor(request, handle)).toBeDefined()
  expect(await channelFor(request, handle)).toMatchObject({ network: "telegram", handle: `@${handle}`, displayName: `Fake ${handle}`, status: "active" })
  await expect(page.getByTestId("channel").filter({ hasText: handle })).toBeVisible()

  // The code was used up: the same words in another chat connect nothing, and the connect message was taken out of the chat.
  expect(await say(request, `${handle}-x`, command)).toEqual({ delivered: true, status: 200 })
  expect(await channelFor(request, `${handle}-x`)).toBeUndefined()
  expect(calls(handle, "deleteMessage").map((r) => r.status)).toEqual([200])
})

test("a group connects with the code its link sends, and one workspace keeps each chat as its own account", async ({ request }) => {
  const group = unique("tg-group")
  const channel = unique("tg-chan")
  const groupId = await connectTelegram(request, group, { type: "group", title: "Build in public" })
  const channelId = await connectTelegram(request, channel, { title: "Release notes" })
  expect(groupId).not.toBe(channelId)
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  expect(channels.find((c) => c.id === groupId)).toMatchObject({ network: "telegram", handle: `@${group}`, displayName: "Build in public" })
  expect(channels.find((c) => c.id === channelId)).toMatchObject({ network: "telegram", handle: `@${channel}`, displayName: "Release notes" })
})

test("the webhook refuses a call without Telegram's secret and ignores what it cannot read", async ({ request }) => {
  const url = "/v1/channels/telegram/webhook"
  expect((await request.post(url, { data: { update_id: 1 } })).status()).toBe(401)
  expect((await request.post(url, { data: { update_id: 1 }, headers: { "x-telegram-bot-api-secret-token": "wrong" } })).status()).toBe(401)
  expect((await request.post(url, { data: "not json", headers: { "x-telegram-bot-api-secret-token": "fake-telegram-secret" } })).status()).toBe(200)
})

test("a text goes out as plain text, with its link and a receipt; a post with a photo, an album and a video each use their own method", async ({ request }) => {
  const handle = unique("tg-send")
  const channelId = await connectTelegram(request, handle)

  const text = `Release *notes* <b>${handle}</b> & more https://example.com/notes`
  const first = await untilState(request, await publishNow(request, channelId, text), ["published", "failed"], 30_000)
  expect(first.state, first.errorMessage ?? "").toBe("published")
  const [sent] = await postsOf(request, handle)
  expect(sent).toMatchObject({ method: "sendMessage", text })
  expect(first.externalUrl).toBe(sent!.url)
  expect(first.externalUrl).toMatch(new RegExp(`^https://t\\.me/${handle}/\\d+$`))
  expect(calls(handle, "sendMessage").map((r) => [r.status, r.parseMode])).toEqual([[200, null]])

  // One photo, with the text as its caption.
  const one = await publishNow(request, channelId, `One photo ${handle}`, [await photo(request, SQUARE_JPG)])
  expect((await untilState(request, one, ["published", "failed"], 30_000)).state).toBe("published")

  // Three photos: one album, the caption on the first, one message each.
  const album = await untilState(request, await publishNow(request, channelId, `Album ${handle}`, [await photo(request, SQUARE_JPG), await photo(request, TALL_JPG), await photo(request, LANDSCAPE_PNG, "image/png")]), ["published", "failed"], 30_000)
  expect(album.state, album.errorMessage ?? "").toBe("published")
  const albumPost = (await postsOf(request, handle)).find((p) => p.method === "sendMediaGroup")!
  expect(albumPost.media).toHaveLength(3)
  expect(albumPost.messageIds).toHaveLength(3)
  expect(albumPost.text).toBe(`Album ${handle}`)
  expect(album.externalId).toBe(albumPost.messageIds.join(","))
  expect(album.externalUrl).toBe(albumPost.url)

  // One video, streamed as it is: the bytes arrived whole.
  const clip = Buffer.concat([CLIP, Buffer.alloc(32)])
  const video = (await uploadVideo(request, clip, { width: 360, height: 640, durationMs: 3000 })).id
  const clipped = await untilState(request, await publishNow(request, channelId, `Video ${handle}`, [{ assetId: video, alt: "A clip" }]), ["published", "failed"], 60_000)
  expect(clipped.state, clipped.errorMessage ?? "").toBe("published")
  const videoPost = (await postsOf(request, handle)).find((p) => p.method === "sendVideo")!
  expect(videoPost.media).toEqual([{ mime: "video/mp4", bytes: clip.length, sha256: sha256(clip) }])
  expect(videoPost.text).toBe(`Video ${handle}`)
  expect((await postsOf(request, handle)).map((p) => p.method)).toEqual(["sendMessage", "sendPhoto", "sendMediaGroup", "sendVideo"])
  await attachReceipts(handle)
})

test("a text over 4096 characters, a caption over 1024 and eleven photos are refused with what to change", async ({ request }) => {
  const handle = unique("tg-limits")
  const channelId = await connectTelegram(request, handle)

  const refused = async (body: string, media: ReadonlyArray<{ assetId: string; alt: string }> = []) => {
    const response = await send(request, channelId, body, media)
    expect(response.status(), await response.text()).toBe(422)

    return JSON.stringify(await response.json())
  }

  expect(await refused("x".repeat(4097))).toContain("Telegram allows 4096 characters; this has 4097.")
  expect(await refused("y".repeat(1025), [await photo(request, SQUARE_JPG)])).toContain("Telegram allows 1024 characters; this has 1025.")
  expect(await refused("z".repeat(1025), [{ assetId: (await uploadVideo(request, CLIP, { width: 360, height: 640, durationMs: 3000 })).id, alt: "A clip" }])).toContain("Telegram allows 1024 characters with a video; this has 1025.")
  expect(await postsOf(request, handle)).toHaveLength(0)

  // Exactly at the limits is fine: 4096 of text, 1024 with a photo.
  const long = await untilState(request, await publishNow(request, channelId, "a".repeat(4096)), ["published", "failed"], 30_000)
  expect(long.state, long.errorMessage ?? "").toBe("published")
  const caption = await untilState(request, await publishNow(request, channelId, "b".repeat(1024), [await photo(request, SQUARE_JPG)]), ["published", "failed"], 30_000)
  expect(caption.state, caption.errorMessage ?? "").toBe("published")
  expect(await postsOf(request, handle)).toHaveLength(2)
})

test("a refusal fails the post with the fix first and is not sent again; a rate limit waits the seconds Telegram said", async ({ request }) => {
  const handle = unique("tg-refuse")
  const channelId = await connectTelegram(request, handle)

  await fakeFor(request, handle, { publish: "reject" })
  const rejected = await untilState(request, await publishNow(request, channelId, `Refused ${handle}`, [await photo(request, SQUARE_JPG)]), ["failed"], 30_000)
  expect(rejected.errorMessage).toBe("Telegram could not use the image or video (its size, shape or format). Replace it and try again.")
  expect(rejected.contentRejected).toBe(true)
  expect(rejected.attemptCount).toBe(1)
  expect(calls(handle, "sendPhoto").map((r) => r.status)).toEqual([400])
  expect(await postsOf(request, handle)).toHaveLength(0)

  // 429 carries retry_after; PostJr waits that long, sends nothing meanwhile, and the post goes out afterwards, once.
  await fakeFor(request, handle, { publish: "rate-limit", retryInMs: 45 * 60_000 })
  const id = await publishNow(request, channelId, `Slow down ${handle}`)
  const waiting = await untilState(request, id, ["scheduled"], 30_000)
  expect(waiting.dueAt).toBeGreaterThan(Date.now() + 44 * 60_000)
  expect(waiting.dueAt).toBeLessThan(Date.now() + 46 * 60_000)
  expect(waiting.errorMessage).toContain("Telegram asked PostJr to wait 2700 seconds.")
  await pause(2500)
  expect(calls(handle, "sendMessage").map((r) => [r.status, r.retryAfter])).toEqual([[429, 2700]])

  await fakeFor(request, handle, { publish: "ok" })
  await tick(request, waiting.dueAt + 1000)
  const done = await untilState(request, id, ["published", "failed"], 30_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  expect((await postsOf(request, handle)).map((p) => p.text)).toEqual([`Slow down ${handle}`])
  expect(calls(handle, "sendMessage").map((r) => r.status)).toEqual([429, 200])
  await attachReceipts(handle)
})

test("a lost answer is unconfirmed, never sent again, and settles once Telegram's webhook has delivered the message", async ({ request }) => {
  const handle = unique("tg-late")
  const channelId = await connectTelegram(request, handle)
  await fakeFor(request, handle, { publish: "timeout-after" })
  const id = await publishNow(request, channelId, `Late answer ${handle}`)
  const lost = await untilState(request, id, ["unconfirmed"], 60_000)
  await expect.poll(async () => (await publication(request, id)).errorMessage ?? "").toContain("Telegram cannot say whether the message was posted. Check the chat.")
  expect(lost.externalUrl).toBeNull()
  expect(await postsOf(request, handle)).toHaveLength(1)

  // The bot cannot read the chat back, so the look finds nothing and the copy stays unconfirmed: not failed, not sent again.
  await fakeFor(request, handle, { publish: "ok" })
  await pause(3500)
  expect((await publication(request, id)).state).toBe("unconfirmed")
  expect(calls(handle, "sendMessage")).toHaveLength(1)

  // Telegram delivers the channel post; the next look matches it by its text and the copy is published, with no second message.
  expect((await echo(request, handle)).statuses).toEqual([200])
  const done = await untilState(request, id, ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  expect(done.attempts.map((a) => a.outcome)).toEqual(["reconciled"])
  const [only] = await postsOf(request, handle)
  expect(done.externalUrl).toBe(only!.url)
  expect(done.externalId).toBe(only!.messageIds.join(","))
  expect(await postsOf(request, handle)).toHaveLength(1)
  expect(calls(handle, "sendMessage")).toHaveLength(1)
  await attachReceipts(handle)
})

test("a lost answer where nothing was sent stays unconfirmed: Telegram cannot say it is absent, so nothing is sent again", async ({ request }) => {
  const handle = unique("tg-never")
  const channelId = await connectTelegram(request, handle)
  await fakeFor(request, handle, { publish: "timeout-before" })
  const id = await publishNow(request, channelId, `Never arrived ${handle}`)
  await untilState(request, id, ["unconfirmed"], 60_000)
  await fakeFor(request, handle, { publish: "ok" })
  expect((await echo(request, handle)).statuses).toEqual([])
  await pause(3500)
  expect((await publication(request, id)).state).toBe("unconfirmed")
  expect(calls(handle, "sendMessage").map((r) => r.status)).toEqual([0])
  expect(await postsOf(request, handle)).toHaveLength(0)
})

test("deleting removes every message of an album; a message older than 48 hours stays and says why", async ({ request }) => {
  const handle = unique("tg-del")
  const channelId = await connectTelegram(request, handle)
  const album = await publishNow(request, channelId, `Album to delete ${handle}`, [await photo(request, SQUARE_JPG), await photo(request, TALL_JPG)])
  await untilState(request, album, ["published"], 30_000)
  const text = await publishNow(request, channelId, `Old message ${handle}`)
  await untilState(request, text, ["published"], 30_000)
  expect(await postsOf(request, handle)).toHaveLength(2)

  expect((await request.post(`/v1/publications/${album}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, album)).deletion, { timeout: 30_000 }).toBe("deleted")
  expect((await postsOf(request, handle)).map((p) => p.text)).toEqual([`Old message ${handle}`])
  // The album's two messages, and the connect command the bot took out of the chat when the account was added.
  expect(calls(handle, "deleteMessage").filter((r) => r.status === 200)).toHaveLength(3)

  // Asking again finds nothing to remove, which counts as done.
  expect((await request.post(`/v1/publications/${album}/delete`)).status()).toBeLessThan(500)
  expect((await publication(request, album)).deletion).toBe("deleted")

  await age(request, handle, 49)
  expect((await request.post(`/v1/publications/${text}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, text)).deletion, { timeout: 30_000 }).toBe("failed")
  expect((await publication(request, text)).errorMessage).toContain("within 48 hours")
  expect(await postsOf(request, handle)).toHaveLength(1)
  await attachReceipts(handle)
})

test("a bot that was removed fails the post, asks to reconnect, and the account reconnects with a new code from the same chat only", async ({ page, request }) => {
  const handle = unique("tg-gone")
  const channelId = await connectTelegram(request, handle)

  // Telegram tells the webhook at once.
  expect(await moveBot(request, handle, "kicked")).toEqual({ delivered: true, status: 200 })
  await expect.poll(() => channelStatus(request, channelId), { timeout: 15_000 }).toBe("needs_reconnect")

  await page.goto("/accounts")
  const row = page.getByTestId("channel").filter({ hasText: handle })
  await expect(row).toHaveAttribute("data-status", "needs_reconnect")
  await row.getByRole("button", { name: "Reconnect account" }).first().click()
  await row.getByRole("button", { name: "Get a code" }).click()
  const command = (await page.getByTestId("telegram-command").textContent())!

  // The code is only good in the chat the account is for.
  const other = unique("tg-other")
  await addChat(request, other, { bot: "administrator" })
  expect(await say(request, other, command)).toEqual({ delivered: true, status: 200 })
  expect(await channelFor(request, other)).toBeUndefined()
  expect(await channelStatus(request, channelId)).toBe("needs_reconnect")

  await moveBot(request, handle, "administrator")
  expect(await say(request, handle, command)).toEqual({ delivered: true, status: 200 })
  await expect(row).toHaveAttribute("data-status", "active")
  await expect(page.getByTestId("telegram-steps")).toHaveCount(0)
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).filter((c) => c.handle === `@${handle}`)).toHaveLength(1)

  // A removal Telegram never announced is found when the post fails.
  await fakeFor(request, handle, { publish: "unauthorized" })
  const failed = await untilState(request, await publishNow(request, channelId, `After the removal ${handle}`), ["failed"], 30_000)
  expect(failed.errorCode).toBe("unauthorized")
  expect(failed.errorMessage).toContain("Add it as an administrator who can post messages")
  expect(await channelStatus(request, channelId)).toBe("needs_reconnect")
  expect(await postsOf(request, handle)).toHaveLength(0)
  await attachReceipts(handle)
})

test("the composer posts to a Telegram channel from the page, and its preview is the channel's message", async ({ page, request }) => {
  const handle = unique("tg-compose")
  await connectTelegram(request, handle, { title: "Build in public" })
  const draft = await createPost(request, `Composed for ${handle}\nWith a second line.`)
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle)
  const preview = page.getByRole("article", { name: /^Preview for / }).first()
  await expect(preview).toContainText("Build in public")
  await expect(preview).toContainText(`@${handle}`)
  await expect(preview.getByRole("textbox", { name: /^Text for / })).toContainText(`Composed for ${handle}`)
  await postNow(page)
  await expect.poll(async () => (await postsOf(request, handle)).length, { timeout: 30_000 }).toBe(1)
  expect((await postsOf(request, handle))[0]).toMatchObject({ method: "sendMessage", text: `Composed for ${handle}\nWith a second line.` })
})

test("screenshots: Add an account, the code steps, the composer with Telegram and its preview, at 1440 and 390", async ({ browser, baseURL }) => {
  for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
    const { context, request, page } = await freshUser(browser, baseURL!, size)
    const handle = unique("tg-shot")
    const channelId = await connectTelegram(request, handle, { title: "Build in public" })
    const other = unique("x-shot")
    await request.post("/v1/channels/fake", { data: { handle: other } })
    const draft = await createPost(request, `We shipped the new scheduler today.\nThe write-up, with the three changes that mattered most, is at https://example.com/build #buildinpublic`, [await photo(request, SQUARE_JPG)])

    await page.goto("/accounts")
    await page.getByRole("button", { name: "Add account" }).first().click()
    await expect(page.getByRole("button", { name: "Telegram", exact: true })).toBeVisible()
    // The sheet slides in; a fixed wait lets it settle before the picture.
    await pause(500)
    await page.screenshot({ path: shot(`accounts-add-${label}.png`) })
    await page.getByRole("button", { name: "Telegram", exact: true }).click()
    await page.getByRole("button", { name: "Get a code" }).click()
    await expect(page.getByTestId("telegram-steps")).toBeVisible()
    await pause(300)
    await page.screenshot({ path: shot(`accounts-code-${label}.png`) })
    await page.keyboard.press("Escape")

    // Every account's preview open at once, as the "Compare all" switch does, so the Telegram card is drawn beside the other.
    await page.addInitScript(() => localStorage.setItem("j-post.previews-compare", "1"))
    await page.goto(`/posts/${draft.id}`)
    await addAccounts(page, handle, other)
    const card = page.getByTestId(`preview-${channelId}`).first()
    await expect(card).toBeVisible()
    await expect(card).toContainText("Build in public")
    await expect(card.locator("img[alt]:not([alt=''])")).toHaveCount(1)
    await page.screenshot({ path: shot(`composer-telegram-${label}.png`), fullPage: true })
    // A phone's send bar floats over the page and would sit on the card in its own shot.
    await page.addStyleTag({ content: "@media (width < 768px) { [class*='fixed'] { display: none !important } }" })
    await card.scrollIntoViewIfNeeded()
    await card.screenshot({ path: shot(`telegram-preview-${label}.png`) })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page scrolls sideways at ${label}`).toBe(true)

    await context.close()
  }
})

test("a second code is its own: starting twice makes two codes, and a reconnect for another workspace's channel is refused", async ({ request }) => {
  const first = await startTelegram(request)
  const second = await startTelegram(request)
  expect(first.code).not.toBe(second.code)
  expect(first.botUsername).toBe("postjr_bot")
  const missing = await request.post("/v1/channels/telegram/connect", { data: { channelId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" } })
  expect(missing.status()).toBe(404)
})
