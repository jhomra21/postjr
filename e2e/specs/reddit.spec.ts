/**
 * Reddit, through PostJr's real Reddit adapter talking to the fake network's copy of Reddit's OAuth 2 flow and Data API
 * (e2e/fake/reddit.ts). The fake refuses a consent without `duration=permanent` and every scope PostJr asks for, a call
 * without Reddit's User-Agent format (429, as Reddit does), a text post to a subreddit that refuses text, a post without
 * the flair a subreddit requires, and answers a refusal as HTTP 200 with `json.errors`, as /api/submit does.
 *
 * Failure modes guarded against:
 * - the consent URL lacks `duration=permanent` (no refresh token) or a scope, a consent that withholds one, a denied one or a replayed one connects
 * - the composer picks a subreddit or a flair for the owner, lets a post go without a subreddit (or without the flair the subreddit requires), or turns NSFW or spoiler on
 * - the title is not the first line, or the body is not the rest; an image post silently drops the lines after its title
 * - a refusal in a 200 answer is taken as a success, or is not shown with the fix (another subreddit, a flair, no image)
 * - Reddit's own post limit is retried at once, or does not say when it goes out
 * - a lost answer sends the post again, or is claimed to have failed (it is found in the person's own submitted listing)
 * - an image post that Reddit answers only with a websocket address is called lost, or is posted twice
 * - a later part of a thread is not a comment on the post, or goes to another post
 * - deleting leaves the post on Reddit, or fails when the post is already gone
 * - the look at an unconfirmed copy is armed for no deadline, so only a real wait would show it (the alarm is moved there with fireAlarm)
 * - a revoked grant keeps posting instead of asking to reconnect, a refresh replaces the refresh token, or a call lacks the User-Agent
 */
import { mkdirSync, readFileSync } from "node:fs"
import { Schema } from "effect"
import { Channel, Health, Post } from "../../packages/domain/src/api.ts"
import { SQUARE_JPG, uploadImage } from "../fixtures.ts"
import { withWorker } from "../late-worker.ts"
import { connectVia, consentAs, maintain, startUrl } from "../oauth.ts"
import {
  addAccounts, armedAlarm, attachReceipts, chooseNetwork, expect, FAKE, fakeFor, fakePostsOf, fireAlarm, freshUser, json, jsonLine, pause, postNowButton, publication, Receipt, receiptsFile, test, tick, unique, untilState, type APIRequestContext, } from "../support.ts"

const SCOPES = ["identity", "submit", "read", "edit", "flair", "mysubreddits", "history"]
const AGENT = "web:com.postjr.app:v1.0 (by /u/postjr-e2e)"
const SHOTS = new URL("../results/reddit/", import.meta.url)
const shot = (name: string) => decodeURIComponent(new URL(name, SHOTS).pathname.replace(/^\//, ""))

mkdirSync(SHOTS, { recursive: true })

const Sent = Schema.Struct({
  ...Receipt.fields,
  grant: Schema.optional(Schema.NullOr(Schema.String)),
  refreshToken: Schema.optional(Schema.NullOr(Schema.String)),
  error: Schema.optional(Schema.NullOr(Schema.String)),
  userAgent: Schema.optional(Schema.NullOr(Schema.String)),
  subreddit: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  kindSent: Schema.optional(Schema.String),
  apiType: Schema.optional(Schema.NullOr(Schema.String)),
  flairId: Schema.optional(Schema.NullOr(Schema.String)),
  postId: Schema.optional(Schema.String),
  found: Schema.optional(Schema.Boolean),
  items: Schema.optional(Schema.Finite),
})

const receipts = (handle: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter((line) => line.includes('"/reddit/')).map(jsonLine(Sent)).filter((r) => r.handle === handle)

const calls = (handle: string, path: string) => receipts(handle).filter((r) => r.path === path)

const RedditThing = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  url: Schema.String,
  handle: Schema.String,
  kind: Schema.Literals(["post", "comment"]),
  subreddit: Schema.String,
  title: Schema.String,
  body: Schema.String,
  flairId: Schema.NullOr(Schema.String),
  nsfw: Schema.Boolean,
  spoiler: Schema.Boolean,
  images: Schema.Array(Schema.Struct({ mime: Schema.String, bytes: Schema.Finite })),
  replyTo: Schema.NullOr(Schema.String),
})

const thingsOf = (request: APIRequestContext, handle: string) => fakePostsOf(request, handle, RedditThing)

const postsOf = async (request: APIRequestContext, handle: string) => (await thingsOf(request, handle)).filter((t) => t.kind === "post")

const channelOf = async (request: APIRequestContext, id: string) => (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.id === id)!

interface Choices {
  readonly subreddit?: string
  readonly flairId?: string
  readonly flairText?: string
  readonly nsfw?: boolean
  readonly spoiler?: boolean
}

/** What a post can carry besides its text. */
interface More {
  readonly media?: ReadonlyArray<{ readonly assetId: string; readonly alt: string }>
  readonly thread?: ReadonlyArray<{ readonly body: string }>
}

const send = (request: APIRequestContext, channelId: string, body: string, reddit: Choices | undefined, more: More = {}) =>
  request.post("/v1/posts", { data: { body, ...more, variants: [{ channelId, body: null, reddit }], schedule: { channelIds: [channelId] } } })

/** Publishes now; answers the publication id. */
const publishNow = async (request: APIRequestContext, channelId: string, body: string, reddit: Choices | undefined = { subreddit: "postjr_test" }, more: More = {}) => {
  const response = await send(request, channelId, body, reddit, more)
  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Post)).publications[0]!.id
}

const image = async (request: APIRequestContext) => [{ assetId: (await uploadImage(request, SQUARE_JPG, "image/jpeg")).id, alt: "A test pattern" }]

test("a Reddit account connects with permanent access and every scope; a denied, replayed or permission-less consent does not", async ({ page, request }) => {
  const consent = await startUrl(request, "reddit")
  expect(consent.pathname).toBe("/reddit/api/v1/authorize")
  expect(consent.searchParams.get("client_id")).toBe("fake-reddit-client")
  expect(consent.searchParams.get("response_type")).toBe("code")
  expect(consent.searchParams.get("duration")).toBe("permanent")
  expect(consent.searchParams.get("scope")!.split(" ").toSorted()).toEqual(SCOPES.toSorted())
  expect(consent.searchParams.get("redirect_uri")).toMatch(/\/v1\/channels\/oauth\/reddit\/callback$/)
  expect((await json(await request.get("/v1/health"), Health)).networks.reddit).toBe(true)

  const handle = unique("rd-ui")
  await page.goto("/channels")
  await chooseNetwork(page, "Reddit")
  await page.getByLabel("Reddit handle").fill(handle)
  await page.getByRole("button", { name: "Approve" }).click()
  await expect(page.getByTestId("channel").filter({ hasText: handle })).toBeVisible()
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  expect(channels).toContainEqual(expect.objectContaining({ network: "reddit", handle: `u/${handle}`, displayName: handle, status: "active" }))
  // A profile with no picture shows its initial, as other networks do.
  expect(channels.find((c) => c.handle === `u/${handle}`)!.avatarUrl).toBeNull()
  const state = JSON.stringify(await page.context().storageState())
  expect(state).not.toContain("rat-")
  expect(state).not.toContain("rrt-")
  // The token exchange and the profile read both carry Reddit's User-Agent.
  expect(calls(handle, "/reddit/api/v1/access_token").map((r) => [r.grant, r.status, r.userAgent])).toEqual([["authorization_code", 200, AGENT]])
  expect(calls(handle, "/reddit/api/v1/me").map((r) => [r.status, r.userAgent])).toEqual([[200, AGENT]])

  await chooseNetwork(page, "Reddit")
  await page.getByLabel("Reddit handle").fill(unique("rd-denied"))
  await page.getByRole("button", { name: "Deny" }).click()
  await expect(page.getByRole("alert")).toHaveText("Reddit did not grant access.")

  // Posting and the subreddit list need the scopes; a consent that withholds one never connects.
  const narrow = unique("rd-scope")
  await fakeFor(request, narrow, { scopes: "identity read" })
  expect((await consentAs(request, "reddit", narrow)).get("error")).toContain("PostJr needs permission to")
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).map((c) => c.handle)).not.toContain(`u/${narrow}`)

  // A consent answer can be used once.
  const replay = await startUrl(request, "reddit")
  replay.searchParams.set("__handle", unique("rd-replay"))
  const approved = await request.get(replay.toString(), { maxRedirects: 0 })
  const callback = new URL(approved.headers().location!)
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("connected=")
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("error=")
})

test("the composer asks for the subreddit, and the flair the subreddit requires, with no default, and sends only what was chosen", async ({ page, request }) => {
  const handle = unique("rd-compose")
  const channelId = await connectVia(request, "reddit", handle)
  const body = `Composed for ${handle}\nThe body, with a second line.\nAnd a third.`
  const draft = await json(await request.post("/v1/posts", { data: { body } }), Post)
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle)
  const card = page.getByTestId(`preview-${channelId}`).first()
  const subreddit = card.getByRole("combobox", { name: "Subreddit for this Reddit post" })
  await expect(page.getByRole("combobox", { name: "Subreddit for this Reddit post" })).toHaveCount(1)
  await expect(subreddit).toHaveValue("")
  await expect(card.getByTestId("reddit-subreddit")).toHaveText("Choose a subreddit")
  await expect(card.getByTestId("reddit-title")).toHaveText(`Composed for ${handle}`)
  await expect(card.getByRole("checkbox", { name: "NSFW" })).not.toBeChecked()
  await expect(card.getByRole("checkbox", { name: "Spoiler" })).not.toBeChecked()
  // The suggestions are the subreddits the account follows.
  await expect.poll(() => subreddit.evaluate((input: HTMLInputElement) => Array.from(input.list?.options ?? [], (o) => o.value))).toEqual(["r/postjr_test", "r/flair_needed", "r/no_text", "r/no_images"])

  const publish = postNowButton(page)
  await expect(page.getByTestId("issues").getByText(/Choose a subreddit for this Reddit post/)).toBeVisible()
  await expect(publish).toBeDisabled()
  await expect(publish).toHaveAttribute("title", /Choose a subreddit for this Reddit post/)
  await page.screenshot({ path: shot("composer-required.png"), fullPage: true })

  // A subreddit that requires a flair: the flair has no default either, and the post waits for it.
  await subreddit.fill("r/flair_needed")
  await subreddit.press("Tab")
  const flair = card.getByRole("combobox", { name: "Flair for this Reddit post" })
  await expect(flair).toHaveValue("")
  expect(await flair.locator("option").allTextContents()).toEqual(["Choose…", "News", "Ask"])
  await expect(card.getByTestId("reddit-subreddit")).toHaveText("r/flair_needed")
  await expect(page.getByTestId("issues").getByText("r/flair_needed needs a flair on every post. Choose one.")).toBeVisible()
  await expect(publish).toBeDisabled()
  await flair.selectOption({ label: "News" })
  await expect(card.getByTestId("reddit-flair")).toHaveText("News")
  await expect(publish).toBeEnabled()
  await publish.click()

  await expect.poll(async () => (await postsOf(request, handle)).length, { timeout: 30_000 }).toBe(1)
  const [post] = await postsOf(request, handle)
  expect(post).toMatchObject({ subreddit: "flair_needed", flairId: "flair-news", title: `Composed for ${handle}`, body: "The body, with a second line.\nAnd a third.", nsfw: false, spoiler: false })
})

test("a text post goes with the first line as its title, the rest as its body and the choices, as the person using the account", async ({ request }) => {
  const handle = unique("rd-text")
  const channelId = await connectVia(request, "reddit", handle)
  const title = `A title with & and "quotes" ${handle}`
  const body = `${title}\nSecond line with <angle> brackets and émoji 🎬.\n\nA paragraph.`
  const done = await untilState(request, await publishNow(request, channelId, body, { subreddit: "r/typed_one", nsfw: true, spoiler: true }), ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")

  const [post] = await postsOf(request, handle)
  expect(done.externalId).toBe(post!.name)
  expect(done.externalUrl).toBe(post!.url)
  expect(post!.url).toMatch(/\/r\/typed_one\/comments\/\w+\//)
  // "r/typed_one" typed by the person is saved and sent as the name; the title is the first line, the body the rest.
  expect(post).toMatchObject({ subreddit: "typed_one", title, body: "Second line with <angle> brackets and émoji 🎬.\n\nA paragraph.", flairId: null, nsfw: true, spoiler: true })
  const [submit] = calls(handle, "/reddit/api/submit")
  expect(submit).toMatchObject({ status: 200, subreddit: "typed_one", kindSent: "self", apiType: "json", userAgent: AGENT })

  // Nothing is on by default.
  const plain = await untilState(request, await publishNow(request, channelId, `Plain ${handle}`, { subreddit: "postjr_test" }), ["published"], 60_000)
  expect(plain.state).toBe("published")
  expect((await postsOf(request, handle)).find((p) => p.title === `Plain ${handle}`)).toMatchObject({ nsfw: false, spoiler: false, flairId: null })
  await attachReceipts(handle)
})

test("a post without a subreddit, with a title over 300 characters, or an image with a body is refused with what to change", async ({ request }) => {
  const handle = unique("rd-refuse")
  const channelId = await connectVia(request, "reddit", handle)

  const refused = async (body: string, reddit: Choices | undefined, more: More = {}) => {
    const response = await send(request, channelId, body, reddit, more)
    expect(response.status(), await response.text()).toBe(422)

    return JSON.stringify(await response.json())
  }

  expect(await refused("No subreddit", undefined)).toContain("Choose a subreddit for this Reddit post")
  expect(await refused("Not a subreddit", { subreddit: "not a subreddit!" })).toContain("Choose a subreddit for this Reddit post")
  expect(await refused("x".repeat(301), { subreddit: "postjr_test" })).toContain("A Reddit title allows 300 characters; the first line has 301.")
  expect(await refused("A title\nand a body", { subreddit: "postjr_test" }, { media: await image(request) })).toContain("A Reddit image post takes a title only.")
  expect(await postsOf(request, handle)).toHaveLength(0)

  // A title of exactly 300 characters is the limit and goes.
  const limit = await untilState(request, await publishNow(request, channelId, "t".repeat(300)), ["published"], 60_000)
  expect(limit.state).toBe("published")
})

test("a subreddit's refusal in an HTTP 200 answer fails the post with the fix: another subreddit, a flair, or no image", async ({ request }) => {
  const handle = unique("rd-no")
  const channelId = await connectVia(request, "reddit", handle)

  const failedWith = async (reddit: Choices, message: string, more: More = {}) => {
    const done = await untilState(request, await publishNow(request, channelId, `Refused ${handle}`, reddit, more), ["failed"], 60_000)
    expect(done.errorMessage).toBe(message)
    expect(done.contentRejected).toBe(true)
  }

  await failedWith({ subreddit: "no_text" }, "r/no_text does not allow text posts. Choose another subreddit.")
  await failedWith({ subreddit: "no_images" }, "r/no_images does not allow image posts. Remove the image, or choose another subreddit.", { media: await image(request) })
  await failedWith({ subreddit: "flair_needed" }, "r/flair_needed needs a flair on every post. Choose one in the Reddit preview.")
  await failedWith({ subreddit: "flair_needed", flairId: "flair-gone" }, "r/flair_needed does not have that flair. Choose another one in the Reddit preview.")
  await failedWith({ subreddit: "missing_sub" }, "r/missing_sub does not exist, is private, or does not let you post. Choose another subreddit.")
  await failedWith({ subreddit: "private_club" }, "r/private_club does not exist, is private, or does not let you post. Choose another subreddit.")

  await fakeFor(request, handle, { publish: "reject" })
  await failedWith({ subreddit: "postjr_test" }, "r/postjr_test does not let you post there. Choose another subreddit.")
  expect(await postsOf(request, handle)).toHaveLength(0)
  // A refusal is judged on the 200 answer's errors: the fake answered every submit it saw with HTTP 200.
  expect(calls(handle, "/reddit/api/submit").every((r) => r.status === 200 && r.error !== undefined)).toBe(true)
  await attachReceipts(handle)
})

test("an image post is uploaded to the leased address, Reddit answers only a websocket, and the post is found in the person's own listing", async ({ request }) => {
  const handle = unique("rd-image")
  const channelId = await connectVia(request, "reddit", handle)
  // The listing shows a new post only after a few seconds, as Reddit's can; the one submit is not repeated while it waits.
  await fakeFor(request, handle, { lagMs: 2500 })
  const title = `Harbour walk ${handle}`
  const done = await untilState(request, await publishNow(request, channelId, title, { subreddit: "postjr_test" }, { media: await image(request) }), ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")

  const [post] = await postsOf(request, handle)
  expect(post).toMatchObject({ subreddit: "postjr_test", title, body: "", images: [expect.objectContaining({ mime: "image/jpeg" })] })
  expect(post!.images[0]!.bytes).toBeGreaterThan(0)
  expect(done.externalId).toBe(post!.name)
  expect(done.externalUrl).toBe(post!.url)

  expect(calls(handle, "/reddit/api/media/asset.json").map((r) => r.status)).toEqual([200])
  expect(calls(handle, "/reddit/s3").map((r) => r.status)).toEqual([201])
  expect(calls(handle, "/reddit/api/submit").map((r) => [r.status, r.kindSent])).toEqual([[200, "image"]])
  // The first look at the listing came before the post was in it.
  const looks = calls(handle, "/reddit/user/" + handle + "/submitted").map((r) => r.items)
  expect(looks.length).toBeGreaterThan(1)
  expect(looks[0]).toBe(0)
  expect(looks.at(-1)).toBe(1)
  expect(await postsOf(request, handle)).toHaveLength(1)
  await attachReceipts(handle)
})

test("Reddit's own post limit waits for the time it names, says so, posts nothing, and the post goes out then", async ({ request }) => {
  const handle = unique("rd-limit")
  const channelId = await connectVia(request, "reddit", handle)
  await fakeFor(request, handle, { publish: "rate-limit" })
  const id = await publishNow(request, channelId, `Over the limit ${handle}`)
  const waiting = await untilState(request, id, ["scheduled"], 30_000)
  expect(waiting.dueAt).toBeGreaterThan(Date.now() + 90_000)
  expect(waiting.dueAt).toBeLessThanOrEqual(Date.now() + 150_000)
  expect(waiting.errorMessage).toBe("Reddit limits how often this account can post: you are doing that too much. try again in 2 minutes.")
  expect(await postsOf(request, handle)).toHaveLength(0)

  // The wait is over: the next run sends it, once.
  await fakeFor(request, handle, { publish: "ok" })
  await tick(request, waiting.dueAt + 1000)
  const done = await untilState(request, id, ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  expect(await postsOf(request, handle)).toHaveLength(1)
  expect(calls(handle, "/reddit/api/submit").map((r) => r.error ?? null)).toEqual(["RATELIMIT", null])
  await attachReceipts(handle)
})

test("a lost answer is unconfirmed, then found in the person's submitted listing, and the post is never sent again", async ({ playwright, request }) => {
  test.setTimeout(180_000)
  const handle = unique("rd-late")

  // A short fake timeout and late commit preserve the lost-answer ordering without a 9-second network wait.
  await withWorker("reddit-late", playwright, { FAKE_PROVIDER_TIMEOUT_MS: "1000", FAKE_RECONCILE_MS: "8000" }, async (api) => {
    const channelId = await connectVia(api, "reddit", handle)
    await fakeFor(request, handle, { publish: "timeout-after", lateMs: 2000 })
    const id = await publishNow(api, channelId, `Late answer ${handle}`)
    await untilState(api, id, ["scheduled", "unconfirmed"], 60_000)
    // Right after the lost answer the listing has nothing yet. That is not proof of anything: the copy waits.
    expect((await publication(api, id)).state).toBe("unconfirmed")

    await fakeFor(request, handle, { publish: "ok" })
    await expect.poll(async () => (await postsOf(request, handle)).length, { timeout: 30_000 }).toBe(1)
    const deadline = await armedAlarm(api)
    expect(deadline).not.toBeNull()
    await fireAlarm(api, deadline! - 1000)
    expect((await publication(api, id)).state).toBe("unconfirmed")
    // The look at the copy's own deadline: the alarm moved to the time it is armed for.
    await fireAlarm(api)
    const done = await untilState(api, id, ["published", "failed"])
    expect(done.state, done.errorMessage ?? "").toBe("published")
    expect(done.attempts.map((a) => a.outcome)).toEqual(["reconciled"])
    expect(done.externalUrl).toBe((await postsOf(request, handle))[0]!.url)
    expect(await postsOf(request, handle)).toHaveLength(1)
    expect(calls(handle, "/reddit/api/submit")).toHaveLength(1)
    expect(calls(handle, `/reddit/user/${handle}/submitted`).length).toBeGreaterThan(0)
    await attachReceipts(handle)
  })
})

test("later parts of a thread are comments on the post", async ({ request }) => {
  const handle = unique("rd-thread")
  const channelId = await connectVia(request, "reddit", handle)
  const title = `Thread ${handle}`
  const id = await publishNow(request, channelId, title, { subreddit: "postjr_test" }, { thread: [{ body: "First reply, as a comment." }, { body: "Second reply, as a comment." }] })
  const done = await untilState(request, id, ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  expect(done.comments).toBe(true)
  expect(done.parts).toHaveLength(3)

  const things = await thingsOf(request, handle)
  const [post] = things.filter((t) => t.kind === "post")
  expect(things.filter((t) => t.kind === "post")).toHaveLength(1)
  expect(things.filter((t) => t.kind === "comment").map((t) => [t.body, t.replyTo, t.subreddit])).toEqual([
    ["First reply, as a comment.", post!.name, "postjr_test"],
    ["Second reply, as a comment.", post!.name, "postjr_test"],
  ])
  expect(done.externalUrl).toBe(post!.url)
  await attachReceipts(handle)
})

test("deleting from Reddit removes the post, and a post already gone counts as deleted", async ({ request }) => {
  const handle = unique("rd-del")
  const channelId = await connectVia(request, "reddit", handle)
  const id = await publishNow(request, channelId, `Delete me ${handle}`)
  await untilState(request, id, ["published"], 60_000)
  expect(await postsOf(request, handle)).toHaveLength(1)

  expect((await request.post(`/v1/publications/${id}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, id)).deletion, { timeout: 30_000 }).toBe("deleted")
  expect(await postsOf(request, handle)).toHaveLength(0)
  expect(calls(handle, "/reddit/api/del").map((r) => [r.status, r.found])).toEqual([[200, true]])

  // Asking again finds nothing to remove, which Reddit answers 200 and PostJr takes as done.
  expect((await request.post(`/v1/publications/${id}/delete`)).status()).toBeLessThan(500)
  expect((await publication(request, id)).deletion).toBe("deleted")
  await attachReceipts(handle)
})

test("an access token that lives an hour is refreshed with the same refresh token, which Reddit never replaces", async ({ request }) => {
  const handle = unique("rd-tokens")
  // Access tokens that expire within PostJr's refresh margin are refreshed before each use.
  await fakeFor(request, handle, { tokenTtlS: 60 })
  const channelId = await connectVia(request, "reddit", handle)
  const refreshes = () => calls(handle, "/reddit/api/v1/access_token").filter((r) => r.grant === "refresh_token")
  const done = await untilState(request, await publishNow(request, channelId, `Fresh token ${handle}`), ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  const before = refreshes().length
  expect(before).toBeGreaterThan(0)
  await maintain(request, Date.now())
  await expect.poll(() => refreshes().length).toBeGreaterThan(before)
  expect(refreshes().every((r) => r.status === 200 && r.refreshToken === `rrt-${handle}` && r.userAgent === AGENT)).toBe(true)
  expect((await channelOf(request, channelId)).status).toBe("active")
  expect(await postsOf(request, handle)).toHaveLength(1)
})

test("a revoked grant fails the post, marks the account as needing to reconnect and offers Reconnect", async ({ page, request }) => {
  const handle = unique("rd-revoked")
  await fakeFor(request, handle, { tokenTtlS: 60 })
  const channelId = await connectVia(request, "reddit", handle)
  expect((await request.post(`${FAKE()}/__reddit/revoke?handle=${handle}`)).ok()).toBe(true)

  const failed = await untilState(request, await publishNow(request, channelId, `After the revoke ${handle}`), ["failed"], 60_000)
  expect(failed.errorCode).toBe("unauthorized")
  expect((await channelOf(request, channelId)).status).toBe("needs_reconnect")
  // Reddit answers the refused refresh token with HTTP 200 and an error.
  expect(calls(handle, "/reddit/api/v1/access_token").filter((r) => r.grant === "refresh_token").map((r) => [r.status, r.error])).toContainEqual([200, "invalid_grant"])
  expect(calls(handle, "/reddit/api/submit")).toHaveLength(0)
  expect(await postsOf(request, handle)).toHaveLength(0)

  await page.goto("/channels")
  const row = page.getByTestId("channel").filter({ hasText: handle })
  await expect(row).toHaveAttribute("data-status", "needs_reconnect")
  await expect(row.getByRole("button", { name: "Reconnect account" }).first()).toBeVisible()
  await attachReceipts(handle)
})

test("choosing a subreddit reads its flairs once and offers them at once, without the page looping on the answer", async ({ browser, baseURL }) => {
  const { context, request, page } = await freshUser(browser, baseURL!, { width: 1440, height: 900 })
  const handle = unique("rd-pick")
  const channelId = await connectVia(request, "reddit", handle)
  const other = unique("x-pick")
  await connectVia(request, "x", other)
  const draft = await json(await request.post("/v1/posts", { data: { body: "Flairs\nA body" } }), Post)
  const reads: string[] = []
  page.on("request", (r) => { if (r.url().includes(`/v1/channels/${channelId}/reddit?subreddit=`)) reads.push(r.url()) })

  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle, other)
  await page.getByRole("tab", { name: new RegExp(handle) }).click()
  const card = page.getByTestId(`preview-${channelId}`).first()
  const subreddit = card.getByRole("combobox", { name: "Subreddit for this Reddit post" })
  await subreddit.fill("r/flair_needed")
  await subreddit.press("Tab")
  // The answer takes milliseconds; the router's own 5 s cache is what a loop on it would wait for.
  const flair = card.getByRole("combobox", { name: "Flair for this Reddit post" })
  await expect(flair).toBeVisible({ timeout: 2_000 })
  await flair.selectOption({ label: "Ask" }, { timeout: 2_000 })
  await expect(flair).toHaveValue(/.+/)
  expect(reads).toHaveLength(1)
  await context.close()
})

test("screenshots: Add an account, the composer's Reddit tab and the Reddit preview, at 1440 and 390", async ({ browser, baseURL }) => {
  for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
    const { context, request, page } = await freshUser(browser, baseURL!, size)
    const handle = unique("rd-shot")
    const channelId = await connectVia(request, "reddit", handle)
    // A second account, so the composer shows its version tabs beside the Reddit one.
    const other = unique("x-shot")
    await connectVia(request, "x", other)
    const draft = await json(await request.post("/v1/posts", { data: { body: "How we cut our build from ten minutes to one\nThe write-up, with the three changes that mattered most, is at https://example.com/build #buildinpublic" } }), Post)

    await page.goto("/accounts")
    await page.getByRole("button", { name: "Add account" }).first().click()
    await expect(page.getByRole("button", { name: "Reddit", exact: true })).toBeVisible()
    // The sheet slides in; a fixed wait lets it settle before the picture.
    await pause(500)
    await page.screenshot({ path: shot(`accounts-add-${label}.png`) })
    await page.keyboard.press("Escape")

    await page.goto(`/posts/${draft.id}`)
    await addAccounts(page, handle, other)
    // On a phone the previews sit behind a disclosure, which starts open.
    const card = page.getByTestId(`preview-${channelId}`).first()
    await expect(card).toBeVisible()
    await expect(card.getByTestId("reddit-handle")).toContainText(handle)
    await expect(card.getByTestId("reddit-title")).toHaveText("How we cut our build from ten minutes to one")
    await expect(card.getByRole("combobox", { name: "Subreddit for this Reddit post" })).toBeVisible()
    await page.getByRole("tab", { name: new RegExp(handle) }).click()
    await page.screenshot({ path: shot(`composer-reddit-tab-${label}.png`), fullPage: true })

    const subreddit = card.getByRole("combobox", { name: "Subreddit for this Reddit post" })
    await subreddit.fill("r/flair_needed")
    await subreddit.press("Tab")
    await card.getByRole("combobox", { name: "Flair for this Reddit post" }).selectOption({ label: "Ask" })
    await card.scrollIntoViewIfNeeded()
    await card.screenshot({ path: shot(`reddit-preview-${label}.png`) })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page scrolls sideways at ${label}`).toBe(true)

    await context.close()
  }
})
