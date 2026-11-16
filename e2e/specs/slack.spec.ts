/**
 * Slack, through PostJr's real Slack adapter talking to the fake network's copy of Slack's OAuth v2 install flow and Web
 * API (e2e/fake/slack.ts). The fake answers HTTP 200 {ok: false, error} to refusals as Slack does, refuses image blocks that
 * name a file that was not uploaded and completed, section text over 3,000 characters, a thread_ts that does not exist, a
 * consent without the chat:write scope, a code used twice, and any method after the app was uninstalled.
 *
 * Failure modes guarded against:
 * - a consent that is denied, replayed or lacks a required permission connects, or a bot token reaches the browser
 * - connecting a workspace makes one account for the workspace, or one for every channel, instead of the channels the owner chose
 * - the text reaches Slack unescaped (an @channel or a link opens by accident), or an image is not shown with its alt text
 * - an image is posted by public URL, or its upload is skipped, completed twice or completed after the message
 * - a thread's later part is not a reply in the first message's thread
 * - a refused message is claimed to have posted, or fails without saying what to change
 * - a rate limit is retried at once, spends the attempts, or does not wait for Retry-After
 * - a lost answer posts the message twice, or is claimed to have failed, instead of being found in the channel's history
 * - deleting leaves the message in the channel, or a message already gone fails to count as deleted
 * - the look at an unconfirmed copy is armed for no deadline, so only a real wait would show it (the alarm is moved there with fireAlarm)
 * - an uninstalled app keeps posting instead of asking to reconnect, or reconnecting leaves the other channels of the workspace on the old token
 */
import { mkdirSync, readFileSync } from "node:fs"
import type { ChildProcess } from "node:child_process"
import { Schema } from "effect"
import { Channel, Health, PendingChoice, Post } from "../../packages/domain/src/api.ts"
import { SQUARE_JPG, uploadImage } from "../fixtures.ts"
import { instance } from "../instance.ts"
import { connectSlack, consentAs, startUrl } from "../oauth.ts"
import {
  addAccounts, armedAlarm, attachReceipts, chooseNetwork, connectFake, createPost, expect, FAKE, fakeFor, fakePostsOf, fireAlarm, freshUser, json, jsonLine, OWNER, parallelIndex, passwordAccount,
  pause, postNowButton, publication, Receipt, receiptsFile, SIGNED_OUT, test, tick, unique, untilState, type APIRequestContext, type Playwright,
} from "../support.ts"

const SHOTS = new URL("../results/slack/", import.meta.url)
const shot = (name: string) => decodeURIComponent(new URL(name, SHOTS).pathname.replace(/^\//, ""))

mkdirSync(SHOTS, { recursive: true })

const Sent = Schema.Struct({
  ...Receipt.fields,
  mode: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  blockId: Schema.optional(Schema.NullOr(Schema.String)),
  threadTs: Schema.optional(Schema.NullOr(Schema.String)),
  ts: Schema.optional(Schema.String),
  count: Schema.optional(Schema.Finite),
  fileId: Schema.optional(Schema.String),
  files: Schema.optional(Schema.Finite),
})

const receipts = (handle: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter((line) => line.includes('"/slack/')).map(jsonLine(Sent)).filter((r) => r.handle === handle)

const calls = (handle: string, path: string) => receipts(handle).filter((r) => r.path === path)

const SlackMessage = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  handle: Schema.String,
  text: Schema.String,
  images: Schema.Array(Schema.Struct({ alt: Schema.String, mime: Schema.String, bytes: Schema.Finite, sha256: Schema.String })),
  threadTs: Schema.NullOr(Schema.String),
  blockId: Schema.NullOr(Schema.String),
  channelId: Schema.String,
})

/** The messages in a channel, by the channel's name (its handle without the #). */
const messagesOf = (request: APIRequestContext, name: string) => fakePostsOf(request, name, SlackMessage)

const channelOf = async (request: APIRequestContext, id: string) => (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.id === id)!

const photo = async (request: APIRequestContext) => (await uploadImage(request, SQUARE_JPG, "image/jpeg")).id

const publishNow = async (request: APIRequestContext, channelId: string, body: string, extra: { readonly thread?: ReadonlyArray<{ readonly body: string }> } = {}) => {
  const response = await request.post("/v1/posts", { data: { body, schedule: { channelIds: [channelId] }, ...extra } })
  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Post)).publications[0]!.id
}

test("Slack connects on one consent, lets the owner choose the channels, and makes one account for each; a denied, replayed or permission-less consent does not", async ({ page, request }) => {
  const consent = await startUrl(request, "slack")
  expect(consent.pathname).toBe("/slack/oauth/v2/authorize")
  expect(consent.searchParams.get("client_id")).toBe("fake-slack-client")
  expect(consent.searchParams.get("redirect_uri")).toMatch(/\/v1\/channels\/oauth\/slack\/callback$/)
  expect(consent.searchParams.get("state")).toBeTruthy()
  // The bot scopes PostJr asks for, least first; no scope that reads direct messages, files or people.
  expect(consent.searchParams.get("scope")!.split(",").toSorted()).toEqual(["channels:history", "channels:read", "chat:write", "chat:write.public", "files:write", "groups:history", "groups:read"])
  expect((await json(await request.get("/v1/health"), Health)).networks.slack).toBe(true)

  const handle = unique("slk-ui")
  await page.goto("/accounts")
  await chooseNetwork(page, "Slack")
  await page.getByLabel("Slack handle").fill(handle)
  await page.getByRole("button", { name: "Approve" }).click()

  // The workspace is signed in; nothing is an account yet. The owner chooses.
  const picker = page.getByRole("dialog", { name: "Choose Slack channels" })
  await expect(picker).toBeVisible()
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).filter((c) => c.network === "slack" && c.handle.includes(handle))).toHaveLength(0)
  await expect(picker.getByRole("button", { name: "Connect channel" })).toBeDisabled()
  await picker.getByRole("checkbox", { name: new RegExp(`#${handle}-general`) }).check()
  await picker.getByRole("checkbox", { name: new RegExp(`#${handle}-ops`) }).check()
  await expect(picker.getByText("private", { exact: true })).toBeVisible()
  await picker.getByRole("button", { name: "Connect channels" }).click()
  await expect(picker).toBeHidden()

  const channels = (await json(await request.get("/v1/channels"), Schema.Array(Channel))).filter((c) => c.network === "slack" && c.handle.includes(handle))
  expect(channels.map((c) => c.handle).toSorted()).toEqual([`#${handle}-general`, `#${handle}-ops`])
  expect(channels.every((c) => c.displayName === `Fake ${handle}` && c.status === "active" && c.avatarUrl === null)).toBe(true)
  await expect(page.getByTestId("channel").filter({ hasText: `#${handle}-general` })).toBeVisible()
  const state = JSON.stringify(await page.context().storageState())
  expect(state).not.toContain("xoxb-")
  expect(calls(handle, "/slack/api/oauth.v2.access").map((r) => r.status)).toEqual([200])

  // A second sign-in of the same workspace shows the first choice as already connected, and one more channel is one more account.
  const again = await consentAs(request, "slack", handle)
  const offer = await json(await request.get(`/v1/channels/oauth/slack/choose/${again.get("choose")}`), PendingChoice)
  expect(offer.workspace).toBe(`Fake ${handle}`)
  expect(offer.channels.filter((c) => c.connected).map((c) => c.name).toSorted()).toEqual([`${handle}-general`, `${handle}-ops`])
  expect(offer.channels.find((c) => c.name === `${handle}-ops`)!.isPrivate).toBe(true)

  // The state is one workspace's: another network's path, an unknown state and a replay after choosing all find nothing.
  expect((await request.get("/v1/channels/oauth/slack/choose/not-a-state")).status()).toBe(404)
  const launch = offer.channels.find((c) => c.name === `${handle}-launch`)!.id
  expect((await request.post(`/v1/channels/oauth/slack/choose/${again.get("choose")}`, { data: { channelIds: [launch] } })).ok()).toBe(true)
  expect((await request.post(`/v1/channels/oauth/slack/choose/${again.get("choose")}`, { data: { channelIds: [launch] } })).status()).toBe(404)
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).filter((c) => c.handle.startsWith(`#${handle}-`))).toHaveLength(3)

  await chooseNetwork(page, "Slack")
  await page.getByLabel("Slack handle").fill(unique("slk-denied"))
  await page.getByRole("button", { name: "Deny" }).click()
  await expect(page.getByRole("alert")).toHaveText("Slack did not grant access.")

  // A consent that withholds a permission PostJr cannot post without never connects.
  const narrow = unique("slk-scope")
  await fakeFor(request, narrow, { scopes: "chat:write,channels:read" })
  expect((await consentAs(request, "slack", narrow)).get("error")).toContain("files:write")

  // A consent answer can be used once.
  const replay = await startUrl(request, "slack")
  replay.searchParams.set("__handle", unique("slk-replay"))
  const approved = await request.get(replay.toString(), { maxRedirects: 0 })
  const callback = new URL(approved.headers().location!)
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("choose=")
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("error=")
})

test("the composer posts text and images to the chosen channel: the text escaped, each image uploaded as a file and shown with its alt text", async ({ page, request }) => {
  const handle = unique("slk-compose")
  const [channel] = await connectSlack(request, handle)
  const draft = await createPost(request, `Release notes <b>v2</b> & thanks @here`, [{ assetId: await photo(request), alt: "A test pattern" }])
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, `${handle}-general`)
  const card = page.getByTestId(`preview-${channel!.id}`).first()
  await expect(card.getByTestId("slack-channel")).toHaveText(`#${handle}-general`)
  await expect(card).toContainText("PostJr")
  await expect(card).toContainText("Release notes <b>v2</b> & thanks @here")
  await postNowButton(page).click()

  await expect.poll(async () => (await messagesOf(request, `${handle}-general`)).length, { timeout: 30_000 }).toBe(1)
  const [message] = await messagesOf(request, `${handle}-general`)
  // The fake reads Slack's &amp; &lt; &gt; back; what PostJr sent was the escaped text.
  expect(message!.text).toBe("Release notes <b>v2</b> & thanks @here")
  expect(message!.images).toHaveLength(1)
  expect(message!.images[0]).toMatchObject({ alt: "A test pattern", mime: "image/jpeg" })
  expect(message!.images[0]!.bytes).toBeGreaterThan(0)
  const sent = calls(`${handle}-general`, "/slack/api/chat.postMessage")
  expect(sent.map((r) => r.status)).toEqual([200])
  expect(sent[0]!.text).toBe("Release notes &lt;b&gt;v2&lt;/b&gt; &amp; thanks @here")
  expect(sent[0]!.blockId).toMatch(/^postjr-/)
  // The file is uploaded, then completed once, and only then does the message name it: no public link is involved.
  expect(receipts(handle).filter((r) => r.path.startsWith("/slack/api/files.") || r.path === "/slack/upload").map((r) => r.path)).toEqual(["/slack/api/files.getUploadURLExternal", "/slack/upload", "/slack/api/files.completeUploadExternal"])
  await attachReceipts(`${handle}-general`)
})

test("a thread posts its later parts as replies in the first message's thread, and a text over 3,000 characters is refused with the limit", async ({ request }) => {
  const handle = unique("slk-thread")
  const [channel] = await connectSlack(request, handle)
  const first = await publishNow(request, channel!.id, `First ${handle}`, { thread: [{ body: "Second part" }, { body: "Third part" }] })
  const done = await untilState(request, first, ["published"], 60_000)
  expect(done.state).toBe("published")
  await expect.poll(async () => (await messagesOf(request, `${handle}-general`)).length, { timeout: 60_000 }).toBe(3)
  const messages = (await messagesOf(request, `${handle}-general`)).toSorted((a, b) => Number(a.id) - Number(b.id))
  expect(messages.map((m) => m.text)).toEqual([`First ${handle}`, "Second part", "Third part"])
  expect(messages.map((m) => m.threadTs)).toEqual([null, messages[0]!.id, messages[0]!.id])

  const over = await request.post("/v1/posts", { data: { body: "x".repeat(3001), schedule: { channelIds: [channel!.id] } } })
  expect(over.status()).toBe(422)
  expect(JSON.stringify(await over.json())).toContain("Slack")
  expect(await messagesOf(request, `${handle}-general`)).toHaveLength(3)
})

test("Slack's refusal fails with what to change, and a rate limit waits for Retry-After without posting", async ({ request }) => {
  const handle = unique("slk-refuse")
  const name = `${handle}-general`
  const [channel] = await connectSlack(request, handle)

  await fakeFor(request, name, { publish: "reject" })
  const rejected = await untilState(request, await publishNow(request, channel!.id, `Rejected ${handle}`), ["failed"])
  expect(rejected.errorMessage).toBe("Slack could not read this message. Shorten the text or remove the images.")
  expect(await messagesOf(request, name)).toHaveLength(0)

  // Retry-After is in whole seconds; PostJr waits what Slack said instead of a short backoff.
  await fakeFor(request, name, { publish: "rate-limit", retryInMs: 45 * 60_000 })
  const limited = await untilState(request, await publishNow(request, channel!.id, `Rate limited ${handle}`), ["scheduled"], 30_000)
  expect(limited.dueAt).toBeGreaterThan(Date.now() + 44 * 60_000)
  expect(limited.dueAt).toBeLessThan(Date.now() + 46 * 60_000)
  expect(await messagesOf(request, name)).toHaveLength(0)

  // Slack lets it through at the time it named: the next run posts it, once.
  await fakeFor(request, name, { publish: "ok" })
  await tick(request, limited.dueAt + 1000)
  const done = await untilState(request, limited.id, ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  expect(await messagesOf(request, name)).toHaveLength(1)
  expect(calls(name, "/slack/api/chat.postMessage").map((r) => r.status)).toEqual([200, 429, 200])
  await attachReceipts(name)
})

/** Runs `body` against a worker of its own on the fake network, with `env` on top, so a test can set the waits it is about. */
const withWorker = async (playwright: Playwright, env: Record<string, string>, body: (api: APIRequestContext) => Promise<void>) => {
  const inst = instance("slack-late", 0)
  let worker: ChildProcess | undefined
  const api = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })

  try {
    worker = await inst.start({ stage: `e2e-slack-${parallelIndex()}`, env: { FAKE_PROVIDER_URL: FAKE(), ...env } })
    expect((await api.post("/api/auth/sign-up/email", { data: await passwordAccount(OWNER, inst.base), headers: { origin: inst.base } })).ok()).toBe(true)
    await body(api)
  } finally {
    if (worker) await inst.stop(worker)
    await api.dispose()
  }
}

test("a lost answer is unconfirmed, then found in the channel's history by its marker, and the message is never posted again", async ({ playwright, request }) => {
  test.setTimeout(180_000)
  const handle = unique("slk-late")
  const name = `${handle}-general`

  // A short fake timeout and late commit preserve the lost-answer ordering without a 9-second network wait.
  await withWorker(playwright, { FAKE_PROVIDER_TIMEOUT_MS: "1000", FAKE_RECONCILE_MS: "15000" }, async (api) => {
    const [channel] = await connectSlack(api, handle)
    await fakeFor(request, name, { publish: "timeout-after", lateMs: 2000 })
    const id = await publishNow(api, channel!.id, `Late answer ${handle}`)
    await untilState(api, id, ["scheduled", "unconfirmed"], 60_000)
    // Right after the lost answer the channel has nothing yet. That is not proof of anything: the copy waits.
    expect((await publication(api, id)).state).toBe("unconfirmed")

    await fakeFor(request, name, { publish: "ok" })
    await expect.poll(async () => (await messagesOf(request, name)).length, { timeout: 30_000 }).toBe(1)
    const deadline = await armedAlarm(api)
    expect(deadline).not.toBeNull()
    await fireAlarm(api, deadline! - 1000)
    expect((await publication(api, id)).state).toBe("unconfirmed")
    // The look at the copy's own deadline: the alarm moved to the time it is armed for.
    await fireAlarm(api)
    const done = await untilState(api, id, ["published", "failed"])
    expect(done.state, done.errorMessage ?? "").toBe("published")
    expect(done.attempts.map((a) => a.outcome)).toEqual(["reconciled"])
    expect(done.externalUrl).toBe((await messagesOf(request, name))[0]!.url)
    expect(await messagesOf(request, name)).toHaveLength(1)
    expect(calls(name, "/slack/api/chat.postMessage")).toHaveLength(1)
    expect(calls(name, "/slack/api/conversations.history").length).toBeGreaterThan(0)
    await attachReceipts(name)
  })
})

test("deleting from Slack removes the app's message, and a message already gone counts as deleted", async ({ request }) => {
  const handle = unique("slk-del")
  const name = `${handle}-general`
  const [channel] = await connectSlack(request, handle)
  const id = await publishNow(request, channel!.id, `Delete me ${handle}`)
  await untilState(request, id, ["published"], 60_000)
  expect(await messagesOf(request, name)).toHaveLength(1)

  expect((await request.post(`/v1/publications/${id}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, id)).deletion, { timeout: 30_000 }).toBe("deleted")
  expect(await messagesOf(request, name)).toHaveLength(0)
  expect(calls(name, "/slack/api/chat.delete").map((r) => r.status)).toEqual([200])

  // Asking again finds nothing to remove, which Slack answers message_not_found and PostJr takes as done.
  expect((await request.post(`/v1/publications/${id}/delete`)).status()).toBeLessThan(500)
  expect((await publication(request, id)).deletion).toBe("deleted")
  await attachReceipts(name)
})

test("an uninstalled app fails the message, marks every channel of the workspace as needing to reconnect, and one reconnect renews them all", async ({ page, request }) => {
  const handle = unique("slk-revoked")
  const [general, ops] = await connectSlack(request, handle, ["general", "ops"])
  expect((await request.post(`${FAKE()}/__slack/revoke?handle=${handle}`)).ok()).toBe(true)

  const failed = await untilState(request, await publishNow(request, general!.id, `After the uninstall ${handle}`), ["failed"], 60_000)
  expect(failed.errorCode).toBe("unauthorized")
  expect(failed.errorMessage).toContain("Connect Slack again")
  expect((await channelOf(request, general!.id)).status).toBe("needs_reconnect")
  expect(await messagesOf(request, `${handle}-general`)).toHaveLength(0)

  await page.goto("/accounts")
  const row = page.getByTestId("channel").filter({ hasText: `#${handle}-general` })
  await expect(row).toHaveAttribute("data-status", "needs_reconnect")
  await expect(row.getByRole("button", { name: "Reconnect account" }).first()).toBeVisible()

  // Reconnecting one channel signs the workspace in again: the new token is saved for the sibling too.
  const start = await request.post(`/v1/channels/${general!.id}/reconnect`)
  expect(start.ok(), await start.text()).toBe(true)
  const consent = new URL((await json(start, Schema.Struct({ url: Schema.String }))).url)
  consent.searchParams.set("__handle", handle)
  const approved = await request.get(consent.toString(), { maxRedirects: 0 })
  const callback = new URL(approved.headers().location!)
  const back = new URL((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location!, "http://x")
  expect(back.searchParams.get("reconnected")).toBe(general!.id)

  const sibling = await untilState(request, await publishNow(request, ops!.id, `Sibling ${handle}`), ["published", "failed"], 60_000)
  expect(sibling.state, sibling.errorMessage ?? "").toBe("published")
  const own = await untilState(request, await publishNow(request, general!.id, `Back again ${handle}`), ["published", "failed"], 60_000)
  expect(own.state, own.errorMessage ?? "").toBe("published")
  expect((await channelOf(request, general!.id)).status).toBe("active")
  await attachReceipts(`${handle}-general`)
})

test("screenshots: Add an account, the channel picker, the composer's Slack tab and the Slack preview, at 1440 and 390", async ({ browser, baseURL }) => {
  for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
    const { context, request, page } = await freshUser(browser, baseURL!, size)
    // A second account on another network, so the composer shows its version tabs beside the Slack one.
    const other = unique("x-shot")
    await connectFake(request, other)
    const handle = unique("slk-shot")
    const draft = await createPost(request, `Release 2.4 is out\nThe changelog, with the three fixes that mattered most, is at https://example.com/changelog #release`, [{ assetId: await photo(request), alt: "The new dashboard" }])

    await page.goto("/accounts")
    await page.getByRole("button", { name: "Add account" }).first().click()
    await expect(page.getByRole("button", { name: "Slack", exact: true })).toBeVisible()
    // The sheet slides in; a fixed wait lets it settle before the picture.
    await pause(500)
    await page.screenshot({ path: shot(`accounts-add-${label}.png`) })
    await page.getByRole("button", { name: "Slack", exact: true }).click()
    await page.getByLabel("Slack handle").fill(handle)
    await page.getByRole("button", { name: "Approve" }).click()
    const picker = page.getByRole("dialog", { name: "Choose Slack channels" })
    await expect(picker.getByRole("checkbox", { name: new RegExp(`#${handle}-general`) })).toBeVisible()
    await picker.getByRole("checkbox", { name: new RegExp(`#${handle}-general`) }).check()
    await pause(300)
    await page.screenshot({ path: shot(`channel-picker-${label}.png`) })
    await picker.getByRole("button", { name: "Connect channel" }).click()
    await expect(picker).toBeHidden()
    const channelId = (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.handle === `#${handle}-general`)!.id

    await page.goto(`/posts/${draft.id}`)
    await addAccounts(page, `${handle}-general`, other)
    await page.getByRole("tab", { name: "Slack" }).click()
    const card = page.getByTestId(`preview-${channelId}`).first()
    await expect(card).toBeVisible()
    await expect(card.getByTestId("slack-channel")).toHaveText(`#${handle}-general`)
    await expect(card).toContainText("Release 2.4 is out")
    await page.screenshot({ path: shot(`composer-slack-tab-${label}.png`), fullPage: true })

    await card.scrollIntoViewIfNeeded()
    await card.screenshot({ path: shot(`slack-preview-${label}.png`) })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page scrolls sideways at ${label}`).toBe(true)

    await context.close()
  }
})
