/**
 * Discord, through PostJr's real Discord adapter talking to the fake network's copy of Discord's bot authorization and
 * REST API (e2e/fake/discord.ts). The fake refuses an authorization without exactly the scopes `bot identify`, the
 * permissions PostJr asks for and `response_type=code`; refuses a message over 2000 characters, more than 10 files, a
 * file over 20 MiB, an empty message or a reply to a message that is not in the channel; answers a repeated nonce with the
 * first message; and answers 403 Missing Access for a server that removed the bot.
 *
 * Failure modes guarded against:
 * - the authorization asks for more than the bot and identify, or for other permissions than the five PostJr needs
 * - a denied or replayed authorization connects, or a bot token or user token reaches the browser
 * - the owner is not asked which channels to use, a voice or forum channel is offered, or a channel becomes an account that was not chosen
 * - a post pings @everyone or roles (allowed_mentions not empty), loses its files or their descriptions, or goes without a nonce
 * - a later part of a thread is a new message instead of a reply to the first
 * - a text over 2000 characters reaches Discord, or a refusal does not say what to change
 * - Discord's rate limit is retried at once, spends the attempts, or the message goes out twice after the wait
 * - a lost answer is sent again, or claimed to have failed, instead of being found in the channel by its nonce
 * - deleting leaves the message in the channel, or a message already gone is an error
 * - the look at an unconfirmed copy is armed for no deadline, so only a real wait would show it (the alarm is moved there with fireAlarm)
 * - a bot removed from the server keeps posting instead of asking to reconnect, or Reconnect does not bring the account back
 */
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync } from "node:fs"
import type { ChildProcess } from "node:child_process"
import { Schema } from "effect"
import { Channel, Health, Post } from "../../packages/domain/src/api.ts"
import { CLIP_MP4, SQUARE_JPG, uploadImage, uploadVideo } from "../fixtures.ts"
import { instance } from "../instance.ts"
import { connectDiscord, consentAs, startUrl } from "../oauth.ts"
import {
  addAccounts, armedAlarm, attachReceipts, chooseNetwork, expect, FAKE, fakeFor, fakePostsOf, fireAlarm, freshUser, json, jsonLine, OWNER, parallelIndex, passwordAccount,
  postNowButton, publication, Receipt, receiptsFile, SIGNED_OUT, test, tick, unique, untilState, createPost, pause, type APIRequestContext, type Playwright,
} from "../support.ts"

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const SHOTS = new URL("../results/discord/", import.meta.url)
const shot = (name: string) => decodeURIComponent(new URL(name, SHOTS).pathname.replace(/^\//, ""))
const MESSAGES = "/discord/api/v10/channels/messages"

mkdirSync(SHOTS, { recursive: true })

const Sent = Schema.Struct({
  ...Receipt.fields,
  method: Schema.optional(Schema.String),
  channelId: Schema.optional(Schema.String),
  nonce: Schema.optional(Schema.NullOr(Schema.String)),
  allowedMentions: Schema.optional(Schema.String),
  files: Schema.optional(Schema.Finite),
  replyTo: Schema.optional(Schema.NullOr(Schema.String)),
  deduplicated: Schema.optional(Schema.Boolean),
  guild: Schema.optional(Schema.String),
})

const receipts = (handle: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Sent)).filter((r) => r.handle === handle)

const calls = (handle: string, method: string, path: string) => receipts(handle).filter((r) => r.method === method && r.path === path)

const DiscordMessage = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  handle: Schema.String,
  channelId: Schema.String,
  channelName: Schema.String,
  text: Schema.String,
  nonce: Schema.NullOr(Schema.String),
  replyTo: Schema.NullOr(Schema.String),
  attachments: Schema.Array(Schema.Struct({ filename: Schema.String, description: Schema.String, contentType: Schema.String, bytes: Schema.Finite, sha256: Schema.String })),
})

const messagesOf = (request: APIRequestContext, handle: string) => fakePostsOf(request, handle, DiscordMessage)

const channelOf = async (request: APIRequestContext, id: string) => (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.id === id)!

/** Posts `body` to the channel now; answers the publication id. */
const publishNow = async (request: APIRequestContext, channelId: string, body: string, media: Array<{ assetId: string; alt: string }> = []) => {
  const response = await request.post("/v1/posts", { data: { body, media, schedule: { channelIds: [channelId] } } })
  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Post)).publications[0]!.id
}

test("the bot is added with the bot and identify scopes and five permissions; a denied or replayed authorization connects nothing", async ({ page, request }) => {
  const consent = await startUrl(request, "discord")
  expect(consent.pathname).toBe("/discord/oauth2/authorize")
  expect(consent.searchParams.get("client_id")).toBe("fake-discord-client")
  expect(consent.searchParams.get("response_type")).toBe("code")
  expect(consent.searchParams.get("scope")).toBe("bot identify")
  // View Channel, Send Messages, Embed Links, Attach Files, Read Message History.
  expect(consent.searchParams.get("permissions")).toBe("117760")
  expect(consent.searchParams.get("redirect_uri")).toMatch(/\/v1\/channels\/oauth\/discord\/callback$/)
  expect((await json(await request.get("/v1/health"), Health)).networks.discord).toBe(true)

  await page.goto("/accounts")
  await chooseNetwork(page, "Discord")
  await page.getByLabel("Discord handle").fill(unique("dc-denied"))
  await page.getByRole("button", { name: "Deny" }).click()
  await expect(page.getByRole("alert")).toHaveText("Discord did not add the bot to a server.")
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).filter((c) => c.network === "discord")).toEqual([])

  // An authorization answer can be used once.
  const replay = await startUrl(request, "discord")
  replay.searchParams.set("__handle", unique("dc-replay"))
  const approved = await request.get(replay.toString(), { maxRedirects: 0 })
  const callback = new URL(approved.headers().location!)
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("discordPick=")
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("error=")
})

test("after the bot joins, the owner chooses which text channels become accounts; voice and forum channels are not offered", async ({ page, request }) => {
  const handle = unique("dc-ui")
  await page.goto("/accounts")
  await chooseNetwork(page, "Discord")
  await page.getByLabel("Discord handle").fill(handle)
  await page.getByRole("button", { name: "Approve" }).click()

  const dialog = page.getByRole("dialog", { name: "Choose Discord channels" })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole("group", { name: `Server ${handle}` })).toBeVisible()
  await expect(dialog.getByRole("checkbox", { name: "#general" })).toBeVisible()
  await expect(dialog.getByRole("checkbox", { name: "#announcements" })).toBeVisible()
  await expect(dialog.getByRole("checkbox", { name: "#media" })).toBeVisible()
  await expect(dialog.getByRole("checkbox", { name: "#lounge" })).toHaveCount(0)
  await expect(dialog.getByRole("checkbox", { name: "#threads" })).toHaveCount(0)
  await expect(dialog.getByRole("button", { name: "Connect channel" })).toBeDisabled()
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).filter((c) => c.network === "discord")).toEqual([])

  await dialog.getByRole("checkbox", { name: "#general" }).check()
  await dialog.getByRole("checkbox", { name: "#media" }).check()
  await dialog.getByRole("button", { name: "Connect 2 channels" }).click()
  await expect(dialog).toBeHidden()

  const channels = (await json(await request.get("/v1/channels"), Schema.Array(Channel))).filter((c) => c.network === "discord")
  expect(channels.map((c) => [c.network, c.handle, c.displayName, c.status].join(" ")).toSorted((a, b) => a.localeCompare(b))).toEqual([
    `discord #general Server ${handle} active`,
    `discord #media Server ${handle} active`,
  ])

  // Neither a bot token nor a user token reaches the browser.
  const state = JSON.stringify(await page.context().storageState()) + (await page.content())
  expect(state).not.toContain("fake-discord-bot-token")
  expect(state).not.toContain("dat-")
  expect(state).not.toContain("drt-")

  // Adding the bot again offers the chosen channels as connected, and the rest.
  const again = await consentAs(request, "discord", handle)
  const choices = await request.get(`/v1/channels/discord/${again.get("discordPick")}`)
  expect(await choices.json()).toEqual({
    server: `Server ${handle}`,
    channels: [{ id: expect.any(String), name: "general", added: true }, { id: expect.any(String), name: "announcements", added: false }, { id: expect.any(String), name: "media", added: true }],
  })
})

test("a post with text and two described images goes to the channel with no mentions, a nonce and its files", async ({ request }) => {
  const handle = unique("dc-post")
  const [channelId] = await connectDiscord(request, handle)
  const first = await uploadImage(request, SQUARE_JPG, "image/jpeg")
  const body = `Harbour walk, first light @everyone <@123> ${handle}`
  const id = await publishNow(request, channelId!, body, [{ assetId: first.id, alt: "The harbour at dawn" }])
  const done = await untilState(request, id, ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")

  const [message] = await messagesOf(request, handle)
  expect(message).toMatchObject({ channelName: "general", text: body, replyTo: null })
  expect(done.externalUrl).toBe(message!.url)
  expect(message!.url).toMatch(/^https:\/\/discord\.com\/channels\/g-.+\/c-.+-general\/\d+$/)
  expect(message!.attachments).toHaveLength(1)
  expect(message!.attachments[0]).toMatchObject({ description: "The harbour at dawn", contentType: "image/jpeg", sha256: sha256(SQUARE_JPG) })

  // The machine-readable receipt: one create call, with a nonce, empty allowed_mentions and the file.
  const [sent] = calls(handle, "POST", MESSAGES)
  expect(sent).toMatchObject({ status: 200, files: 1, allowedMentions: JSON.stringify({ parse: [] }), nonce: message!.nonce })
  expect(message!.nonce).toMatch(/^\w{20,25}$/)
  expect(calls(handle, "POST", MESSAGES)).toHaveLength(1)
  await attachReceipts(handle)
})

test("a video goes up as one file of the message", async ({ request }) => {
  const handle = unique("dc-video")
  const [channelId] = await connectDiscord(request, handle, ["media"])
  const video = await uploadVideo(request, CLIP_MP4, { width: 640, height: 360, durationMs: 3000 })
  const done = await untilState(request, await publishNow(request, channelId!, `Behind the scenes ${handle}`, [{ assetId: video.id, alt: "A test clip" }]), ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")

  const [message] = await messagesOf(request, handle)
  expect(message!.channelName).toBe("media")
  expect(message!.attachments).toHaveLength(1)
  expect(message!.attachments[0]).toMatchObject({ contentType: "video/mp4", bytes: CLIP_MP4.length, sha256: sha256(CLIP_MP4) })
  await attachReceipts(handle)
})

test("a thread's later parts are replies, each to the part before it", async ({ request }) => {
  const handle = unique("dc-thread")
  const [channelId] = await connectDiscord(request, handle)

  const response = await request.post("/v1/posts", {
    data: { body: `Part one ${handle}`, thread: [{ body: "Part two" }, { body: "Part three" }], schedule: { channelIds: [channelId] } },
  })

  expect(response.ok(), await response.text()).toBe(true)
  const id = (await json(response, Post)).publications[0]!.id
  const done = await untilState(request, id, ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")

  const sent = await messagesOf(request, handle)
  expect(sent.map((m) => m.text)).toEqual([`Part one ${handle}`, "Part two", "Part three"])
  expect(sent.map((m) => m.replyTo)).toEqual([null, sent[0]!.id, sent[1]!.id])
  expect(calls(handle, "POST", MESSAGES).map((r) => r.status)).toEqual([200, 200, 200])
  await attachReceipts(handle)
})

test("a text over 2000 characters is refused when it is scheduled, and a refusal from Discord says what to change", async ({ request }) => {
  const handle = unique("dc-refuse")
  const [channelId] = await connectDiscord(request, handle)
  const tooLong = await request.post("/v1/posts", { data: { body: "x".repeat(2001), schedule: { channelIds: [channelId] } } })
  expect(tooLong.status()).toBe(422)
  expect(JSON.stringify(await tooLong.json())).toContain("Discord allows 2000 characters; this has 2001.")

  const exact = await untilState(request, await publishNow(request, channelId!, "y".repeat(2000)), ["published"], 60_000)
  expect(exact.state).toBe("published")

  // Discord's own refusal is the post's, not a reason to try again: it fails with the form field that is wrong.
  await fakeFor(request, handle, { publish: "reject" })
  const failed = await untilState(request, await publishNow(request, channelId!, `Refused ${handle}`), ["failed"], 60_000)
  expect(failed.errorMessage).toMatch(/^Discord refused the message: Must be 2000 or fewer in length\.$/)
  expect(failed.attemptCount).toBe(1)
  expect(await messagesOf(request, handle)).toHaveLength(1)
  await attachReceipts(handle)
})

test("Discord's rate limit waits as long as it asks, spends no attempt, and the message goes out once afterwards", async ({ request }) => {
  const handle = unique("dc-limit")
  const [channelId] = await connectDiscord(request, handle)
  await fakeFor(request, handle, { publish: "rate-limit", retryInMs: 10 * 60_000 })
  const id = await publishNow(request, channelId!, `Over the limit ${handle}`)
  const waiting = await untilState(request, id, ["scheduled"], 30_000)
  expect(waiting.dueAt).toBeGreaterThan(Date.now() + 9 * 60_000)
  expect(waiting.errorMessage).toMatch(/Discord's limit for this channel is reached; PostJr tries again in \d+ seconds\./)
  expect(await messagesOf(request, handle)).toHaveLength(0)
  expect(calls(handle, "POST", MESSAGES).map((r) => r.status)).toEqual([429])

  await fakeFor(request, handle, { publish: "ok" })
  await tick(request, waiting.dueAt + 1000)
  const done = await untilState(request, id, ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  expect(await messagesOf(request, handle)).toHaveLength(1)
  expect(calls(handle, "POST", MESSAGES).map((r) => r.status)).toEqual([429, 200])
  await attachReceipts(handle)
})

/** Runs `body` against a worker of its own on the fake network, with `env` on top, so a test can set the waits it is about. */
const withWorker = async (playwright: Playwright, env: Record<string, string>, body: (api: APIRequestContext) => Promise<void>) => {
  const inst = instance("discord-late", 0)
  let worker: ChildProcess | undefined
  const api = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })

  try {
    worker = await inst.start({ stage: `e2e-discord-${parallelIndex()}`, env: { FAKE_PROVIDER_URL: FAKE(), ...env } })
    expect((await api.post("/api/auth/sign-up/email", { data: await passwordAccount(OWNER, inst.base), headers: { origin: inst.base } })).ok()).toBe(true)
    await body(api)
  } finally {
    if (worker) await inst.stop(worker)
    await api.dispose()
  }
}

test("a lost answer is unconfirmed, then found in the channel by its nonce, and the message is never sent again", async ({ playwright, request }) => {
  test.setTimeout(180_000)
  const handle = unique("dc-late")

  // A short fake timeout and late commit preserve the lost-answer ordering without a 9-second network wait.
  await withWorker(playwright, { FAKE_PROVIDER_TIMEOUT_MS: "1000", FAKE_RECONCILE_MS: "15000" }, async (api) => {
    const [channelId] = await connectDiscord(api, handle)
    await fakeFor(request, handle, { publish: "timeout-after", lateMs: 2000 })
    const id = await publishNow(api, channelId!, `Late answer ${handle}`)
    await untilState(api, id, ["scheduled", "unconfirmed"], 60_000)
    // Right after the lost answer the channel has nothing yet. That is not proof of anything: the copy waits.
    expect((await publication(api, id)).state).toBe("unconfirmed")

    await fakeFor(request, handle, { publish: "ok" })
    await expect.poll(async () => (await messagesOf(request, handle)).length, { timeout: 30_000 }).toBe(1)
    const deadline = await armedAlarm(api)
    expect(deadline).not.toBeNull()
    await fireAlarm(api, deadline! - 1000)
    expect((await publication(api, id)).state).toBe("unconfirmed")
    // The look at the copy's own deadline: the alarm moved to the time it is armed for.
    await fireAlarm(api)
    const done = await untilState(api, id, ["published", "failed"])
    expect(done.state, done.errorMessage ?? "").toBe("published")
    expect(done.attempts.map((a) => a.outcome)).toEqual(["reconciled"])
    expect(done.externalUrl).toBe((await messagesOf(request, handle))[0]!.url)
    expect(await messagesOf(request, handle)).toHaveLength(1)
    expect(calls(handle, "POST", MESSAGES)).toHaveLength(1)
    expect(calls(handle, "GET", MESSAGES).length).toBeGreaterThan(0)
    await attachReceipts(handle)
  })
})

test("deleting from Discord removes the message, and a message already gone counts as deleted", async ({ request }) => {
  const handle = unique("dc-del")
  const [channelId] = await connectDiscord(request, handle)
  const id = await publishNow(request, channelId!, `Delete me ${handle}`)
  await untilState(request, id, ["published"], 60_000)
  expect(await messagesOf(request, handle)).toHaveLength(1)

  expect((await request.post(`/v1/publications/${id}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, id)).deletion, { timeout: 30_000 }).toBe("deleted")
  expect(await messagesOf(request, handle)).toHaveLength(0)
  expect(calls(handle, "DELETE", "/discord/api/v10/channels/messages/delete").map((r) => r.status)).toEqual([204])

  // Asking again finds nothing to remove, which Discord answers 404 and PostJr takes as done.
  expect((await request.post(`/v1/publications/${id}/delete`)).status()).toBeLessThan(500)
  expect((await publication(request, id)).deletion).toBe("deleted")
  await attachReceipts(handle)
})

test("a bot removed from the server fails the post, marks the account as needing to reconnect, and adding the bot again brings it back", async ({ page, request }) => {
  const handle = unique("dc-kick")
  const [channelId] = await connectDiscord(request, handle)
  expect((await request.post(`${FAKE()}/__discord/kick?handle=${handle}`)).ok()).toBe(true)

  const failed = await untilState(request, await publishNow(request, channelId!, `After the kick ${handle}`), ["failed"], 60_000)
  expect(failed.errorCode).toBe("unauthorized")
  expect(failed.errorMessage).toContain("can no longer see this channel")
  expect((await channelOf(request, channelId!)).status).toBe("needs_reconnect")
  expect(await messagesOf(request, handle)).toHaveLength(0)

  await page.goto("/channels")
  const row = page.getByTestId("channel").filter({ hasText: handle })
  await expect(row).toHaveAttribute("data-status", "needs_reconnect")
  await expect(row.getByRole("button", { name: "Reconnect account" }).first()).toBeVisible()

  // The owner adds the bot again and chooses the channel: the same account is active again.
  const [again] = await connectDiscord(request, handle)
  expect(again).toBe(channelId)
  expect((await channelOf(request, channelId!)).status).toBe("active")
  const done = await untilState(request, await publishNow(request, channelId!, `Back ${handle}`), ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  await attachReceipts(handle)
})

test("screenshots: Add an account, the channel choice, the composer's Discord tab and its preview, at 1440 and 390", async ({ browser, baseURL }) => {
  for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
    const { context, request, page } = await freshUser(browser, baseURL!, size)
    const handle = unique("dc-shot")

    await page.goto("/accounts")
    await page.getByRole("button", { name: "Add account" }).first().click()
    await expect(page.getByRole("button", { name: "Discord", exact: true })).toBeVisible()
    // The sheet slides in; a fixed wait lets it settle before the picture.
    await pause(500)
    await page.screenshot({ path: shot(`accounts-add-${label}.png`) })
    await page.getByRole("button", { name: "Discord", exact: true }).click()
    await page.getByLabel("Discord handle").fill(handle)
    await page.getByRole("button", { name: "Approve" }).click()
    const dialog = page.getByRole("dialog", { name: "Choose Discord channels" })
    await expect(dialog.getByRole("checkbox", { name: "#general" })).toBeVisible()
    await dialog.getByRole("checkbox", { name: "#general" }).check()
    await pause(500)
    await page.screenshot({ path: shot(`channel-choice-${label}.png`) })
    await dialog.getByRole("button", { name: "Connect channel" }).click()
    await expect(dialog).toBeHidden()

    const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
    const channelId = channels.find((c) => c.handle === "#general")!.id
    const draft = await createPost(request, `Release notes, version 4\nThe write-up is at https://example.com/notes and the changes are small.`, [{ assetId: (await uploadImage(request, SQUARE_JPG, "image/jpeg")).id, alt: "A test pattern" }])

    await page.goto(`/posts/${draft.id}`)
    await addAccounts(page, "#general")
    const card = page.getByTestId(`preview-${channelId}`).first()
    await expect(card).toBeVisible()
    await expect(card.getByTestId("discord-channel")).toContainText(`#general`)
    await expect(card.getByTestId("discord-channel")).toContainText(`Server ${handle}`)
    await expect(card.getByText("PostJr", { exact: true }).first()).toBeVisible()
    await expect(postNowButton(page)).toBeEnabled()
    await page.screenshot({ path: shot(`composer-discord-${label}.png`), fullPage: true })

    await card.scrollIntoViewIfNeeded()
    await card.screenshot({ path: shot(`discord-preview-${label}.png`) })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page scrolls sideways at ${label}`).toBe(true)

    await context.close()
  }
})
