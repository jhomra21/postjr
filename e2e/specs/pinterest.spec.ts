/**
 * Pinterest, through PostJr's real Pinterest adapter talking to the fake network's copy of Pinterest's OAuth 2.0 flow and
 * API v5 (e2e/fake/pinterest.ts). The fake refuses a consent without the four scopes PostJr needs, a token call without
 * HTTP Basic, a Pin for a board the account does not have, a title, description, link or alt text over Pinterest's
 * limits, a media source of another kind, and a video Pin whose upload has not finished processing.
 *
 * Failure modes guarded against:
 * - the consent asks for fewer scopes than PostJr needs, a consent that withholds one, a denied one or a replayed one connects, or a token reaches the browser
 * - the composer picks a board for the owner (no default), shows the board as an error line instead of in the card, or lets a Pin go with no board
 * - the title is not the first line, the description not the rest (or the whole text when the first line is too long), the link not the first URL, the alt text not the image's
 * - one image, a carousel and a video go out the wrong way (image_url, multiple_image_urls, a media upload then video_id)
 * - text alone, more than 5 images, a video under 4 seconds, or a post with no board is accepted, or refused without saying how to fix it
 * - the network's refusal, a board that is gone or a video that fails processing is retried instead of leading with the fix
 * - a rate limit is retried at once, spends the attempts, or does not wait for the reset the network named
 * - a lost answer to the create sends a second Pin, or is claimed to have failed (it is found in the board's own Pins)
 * - deleting leaves the Pin on the board
 * - a 30-day access token past its life is used, a refresh loses the refresh token, or a revoked grant keeps posting instead of asking to reconnect
 * - a board read that Pinterest has not allowed is retried in a loop or hidden: it says what the owner must do
 * - the look at an unconfirmed copy is armed for no deadline, so only a real wait would show it (the alarm is moved there with fireAlarm)
 */
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync } from "node:fs"
import type { ChildProcess } from "node:child_process"
import { Schema } from "effect"
import { Channel, Health, Post } from "../../packages/domain/src/api.ts"
import { CLIP_MP4 as CLIP, LANDSCAPE_PNG, SQUARE_JPG, TALL_JPG, uploadImage, uploadVideo } from "../fixtures.ts"
import { instance } from "../instance.ts"
import { connectVia, consentAs, maintain, startUrl } from "../oauth.ts"
import {
  addAccounts, armedAlarm, attachReceipts, chooseNetwork, createPost, expect, FAKE, fakeFor, fakePostsOf, fireAlarm, freshUser, json, jsonLine, OWNER, parallelIndex, passwordAccount,
  pause, postNowButton, publication, Receipt, receiptsFile, SIGNED_OUT, test, tick, unique, untilState, type APIRequestContext, type Playwright,
} from "../support.ts"

const SCOPES = ["boards:read", "boards:write", "pins:read", "pins:write", "user_accounts:read"]
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const SHOTS = new URL("../results/pinterest/", import.meta.url)
const shot = (name: string) => decodeURIComponent(new URL(name, SHOTS).pathname.replace(/^\//, ""))

mkdirSync(SHOTS, { recursive: true })

const Sent = Schema.Struct({
  ...Receipt.fields,
  grant: Schema.optional(Schema.NullOr(Schema.String)),
  refreshToken: Schema.optional(Schema.NullOr(Schema.String)),
  scope: Schema.optional(Schema.String),
  mode: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  link: Schema.optional(Schema.NullOr(Schema.String)),
  altText: Schema.optional(Schema.NullOr(Schema.String)),
  boardId: Schema.optional(Schema.String),
  sectionId: Schema.optional(Schema.NullOr(Schema.String)),
  sourceType: Schema.optional(Schema.String),
  pinId: Schema.optional(Schema.String),
  mediaId: Schema.optional(Schema.String),
  mediaStatus: Schema.optional(Schema.String),
  bytes: Schema.optional(Schema.Finite),
  sha256: Schema.optional(Schema.String),
  items: Schema.optional(Schema.Finite),
})

const receipts = (handle: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter((line) => line.includes('"/pinterest/')).map(jsonLine(Sent)).filter((r) => r.handle === handle)

const calls = (handle: string, path: string) => receipts(handle).filter((r) => r.path === path)

const Pin = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  handle: Schema.String,
  title: Schema.String,
  text: Schema.String,
  link: Schema.NullOr(Schema.String),
  altText: Schema.NullOr(Schema.String),
  boardId: Schema.String,
  sectionId: Schema.NullOr(Schema.String),
  kind: Schema.String,
  media: Schema.Array(Schema.Struct({ status: Schema.Finite, bytes: Schema.Finite, mime: Schema.String, alt: Schema.String, sha256: Schema.String })),
  videoSha256: Schema.NullOr(Schema.String),
  videoBytes: Schema.NullOr(Schema.Finite),
  cover: Schema.NullOr(Schema.String),
})

const pinsOf = (request: APIRequestContext, handle: string) => fakePostsOf(request, handle, Pin)

const Boards = Schema.Struct({
  boards: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String, privacy: Schema.String })),
  sections: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
})

const boardsOf = async (request: APIRequestContext, channelId: string, boardId?: string) => {
  const response = await request.get(`/v1/channels/${channelId}/pinterest/boards${boardId ? `?boardId=${boardId}` : ""}`)
  expect(response.status(), await response.text()).toBe(200)

  return json(response, Boards)
}

/** The id of the account's board with this name. */
const boardNamed = async (request: APIRequestContext, channelId: string, name: string) => (await boardsOf(request, channelId)).boards.find((b) => b.name === name)!.id

const channelOf = async (request: APIRequestContext, id: string) => (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.id === id)!

const image = async (request: APIRequestContext, bytes: Buffer = SQUARE_JPG, mime = "image/jpeg") => (await uploadImage(request, bytes, mime)).id

/** A MP4 `free` box of `size` bytes: skipped by players, so it makes a different file of the same video. */
const freeBox = (size: number) => {
  const box = Buffer.alloc(size)
  box.writeUInt32BE(size, 0)
  box.write("free", 4, "latin1")

  return box
}

/** The fixture clip with a unique tail, uploaded as a video with these facts: PostJr keeps one asset per file, so the same bytes would come back with another spec's facts. */
const clip = async (request: APIRequestContext, facts = { width: 640, height: 360, durationMs: 5000 }) => {
  const bytes = Buffer.concat([CLIP, freeBox(8 + Math.floor(Math.random() * 150_000))])

  return { id: (await uploadVideo(request, bytes, facts)).id, bytes }
}

interface Choice {
  readonly boardId?: string
  readonly boardSectionId?: string
}

const createPinPost = (request: APIRequestContext, channelId: string, body: string, media: Array<{ assetId: string; alt: string }>, pinterest: Choice | undefined) =>
  request.post("/v1/posts", { data: { body, media, variants: [{ channelId, body: null, pinterest }], schedule: { channelIds: [channelId] } } })

/** Publishes a Pin now; answers the publication id. */
const publishNow = async (request: APIRequestContext, channelId: string, body: string, media: Array<{ assetId: string; alt: string }>, pinterest: Choice) => {
  const response = await createPinPost(request, channelId, body, media, pinterest)
  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Post)).publications[0]!.id
}

const connected = async (request: APIRequestContext, prefix: string) => {
  const handle = unique(prefix)
  const channelId = await connectVia(request, "pinterest", handle)

  return { handle, channelId, board: await boardNamed(request, channelId, "Dinner ideas") }
}

test("a Pinterest account connects with HTTP Basic, the four scopes and a refresh token; a denied, replayed or permission-less consent does not", async ({ page, request }) => {
  const consent = await startUrl(request, "pinterest")
  expect(consent.pathname).toBe("/pinterest/oauth/")
  expect(consent.searchParams.get("client_id")).toBe("fake-pinterest-app")
  expect(consent.searchParams.get("response_type")).toBe("code")
  expect(consent.searchParams.get("scope")!.split(",")).toEqual(SCOPES)
  expect(consent.searchParams.get("redirect_uri")).toMatch(/\/v1\/channels\/oauth\/pinterest\/callback$/)
  expect((await json(await request.get("/v1/health"), Health)).networks.pinterest).toBe(true)

  const handle = unique("pin-ui")
  await page.goto("/channels")
  await chooseNetwork(page, "Pinterest")
  await page.getByLabel("Pinterest handle").fill(handle)
  await page.getByRole("button", { name: "Approve" }).click()
  await expect(page.getByTestId("channel").filter({ hasText: handle })).toBeVisible()
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  expect(channels).toContainEqual(expect.objectContaining({ network: "pinterest", handle: `@${handle}`, displayName: `Fake ${handle}`, status: "active" }))
  const state = JSON.stringify(await page.context().storageState())
  expect(state).not.toContain("pina_")
  expect(state).not.toContain("pinr_")
  expect(calls(handle, "/pinterest/v5/oauth/token").map((r) => [r.grant, r.status])).toEqual([["authorization_code", 200]])

  // The boards are read from Pinterest now, following the empty page its Sandbox answers first; a board's sections come with its id.
  const channelId = channels.find((c) => c.handle === `@${handle}`)!.id
  const boards = await boardsOf(request, channelId)
  expect(boards.boards.map((b) => [b.name, b.privacy])).toEqual([["Dinner ideas", "PUBLIC"], ["Garden", "PUBLIC"], ["Private notes", "SECRET"]])
  expect(boards.sections).toEqual([])
  expect((await boardsOf(request, channelId, boards.boards[0]!.id)).sections.map((s) => s.name)).toEqual(["Weeknights", "Baking"])
  expect(calls(handle, "/pinterest/v5/boards").map((r) => r.status)).toEqual([200, 200, 200, 200])

  await chooseNetwork(page, "Pinterest")
  await page.getByLabel("Pinterest handle").fill(unique("pin-denied"))
  await page.getByRole("button", { name: "Deny" }).click()
  await expect(page.getByRole("alert")).toHaveText("Pinterest did not grant access.")

  // A consent that withholds a scope never connects.
  const narrow = unique("pin-scope")
  await fakeFor(request, narrow, { scopes: "boards:read,user_accounts:read" })
  expect((await consentAs(request, "pinterest", narrow)).get("error")).toContain("permission to read your boards and create Pins")
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).map((c) => c.handle)).not.toContain(`@${narrow}`)

  // A consent answer can be used once.
  const replay = await startUrl(request, "pinterest")
  replay.searchParams.set("__handle", unique("pin-replay"))
  const approved = await request.get(replay.toString(), { maxRedirects: 0 })
  const callback = new URL(approved.headers().location!)
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("connected=")
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("error=")
})

test("the composer asks for the board and its section, with no default, and sends only what was chosen", async ({ page, request }) => {
  const { handle, channelId } = await connected(request, "pin-compose")
  const draft = await createPost(request, `Composed for ${handle}\nA second line.`, [{ assetId: await image(request), alt: "A test pattern" }])
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle)
  const card = page.getByTestId(`preview-${channelId}`).first()
  const board = card.getByRole("combobox", { name: "Board for this Pin" })
  await expect(page.getByRole("combobox", { name: "Board for this Pin" })).toHaveCount(1)
  await expect(board).toHaveValue("")
  expect(await board.locator("option").allTextContents()).toEqual(["Choose…", "Dinner ideas", "Garden", "Private notes (secret)"])
  await expect(card.getByRole("combobox", { name: "Board section for this Pin" })).toHaveCount(0)

  const publish = postNowButton(page)
  await expect(page.getByTestId("issues").getByText("Choose a board for this Pin.")).toBeVisible()
  await expect(publish).toBeDisabled()
  await expect(publish).toHaveAttribute("title", `@${handle}: Choose a board for this Pin.`)
  await page.screenshot({ path: shot("composer-required.png"), fullPage: true })

  // The board that has sections offers them, with "None" first; one that has none offers nothing.
  await board.selectOption({ label: "Garden" })
  await expect(publish).toBeEnabled()
  await expect(card.getByRole("combobox", { name: "Board section for this Pin" })).toHaveCount(0)
  await board.selectOption({ label: "Dinner ideas" })
  const section = card.getByRole("combobox", { name: "Board section for this Pin" })
  await expect(section.locator("option")).toHaveText(["None", "Weeknights", "Baking"])
  await section.selectOption({ label: "Baking" })
  await expect(publish).toBeEnabled()
  await publish.click()

  await expect.poll(async () => (await pinsOf(request, handle)).length, { timeout: 30_000 }).toBe(1)
  const [pin] = await pinsOf(request, handle)
  const boards = await boardsOf(request, channelId)
  expect(pin).toMatchObject({ title: `Composed for ${handle}`, text: "A second line.", boardId: boards.boards[0]!.id })
  expect(pin!.sectionId).toBe((await boardsOf(request, channelId, boards.boards[0]!.id)).sections[1]!.id)
})

test("a Pin takes the first line as its title, the rest as the description, the first link as its link and the image's alt text", async ({ request }) => {
  const { handle, channelId, board } = await connected(request, "pin-map")
  const body = `Weeknight pasta in 20 minutes\nBoil the pasta, save a cup of the water & finish it in the pan.\nFull recipe: https://example.com/pasta?x=1 and https://example.org/other #dinner`
  const id = await publishNow(request, channelId, body, [{ assetId: await image(request), alt: "A bowl of pasta" }], { boardId: board })
  const done = await untilState(request, id, ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")

  const [pin] = await pinsOf(request, handle)
  expect(done.externalUrl).toBe(pin!.url)
  expect(pin!.url).toMatch(/^https:\/\/www\.pinterest\.com\/pin\/\d+\/$/)
  expect(pin).toMatchObject({
    title: "Weeknight pasta in 20 minutes",
    text: "Boil the pasta, save a cup of the water & finish it in the pan.\nFull recipe: https://example.com/pasta?x=1 and https://example.org/other #dinner",
    link: "https://example.com/pasta?x=1",
    altText: "A bowl of pasta",
    boardId: board,
    sectionId: null,
    kind: "image",
  })

  // Pinterest fetched the one image itself, from a link PostJr served.
  expect(pin!.media.map((m) => [m.status, m.mime])).toEqual([[200, "image/jpeg"]])
  const sent = calls(handle, "/pinterest/v5/pins")
  expect(sent.map((r) => [r.status, r.sourceType, r.boardId, r.pinId])).toEqual([[201, "image_url", board, pin!.id]])
  expect(sent[0]).toMatchObject({ title: "Weeknight pasta in 20 minutes", link: "https://example.com/pasta?x=1", altText: "A bowl of pasta" })

  // A first line that is too long for a title is cut for it and still kept whole in the description.
  const long = `${"A first line that keeps going ".repeat(5).trim()} https://example.com/long\nAnd a second line.`
  expect(long.split("\n")[0]!.length).toBeGreaterThan(100)
  const second = await untilState(request, await publishNow(request, channelId, long, [{ assetId: await image(request), alt: "" }], { boardId: board }), ["published", "failed"], 60_000)
  expect(second.state, second.errorMessage ?? "").toBe("published")
  const pins = await pinsOf(request, handle)
  const cut = pins.find((p) => p.id !== pin!.id)!
  expect(cut.title.length).toBeLessThanOrEqual(100)
  expect(long.startsWith(cut.title)).toBe(true)
  expect(cut.text).toBe(long)
  expect(cut.link).toBe("https://example.com/long")
  await attachReceipts(handle)
})

test("two to five images go as a carousel, and one video is uploaded, processed and pinned with a cover from its own first frame", async ({ request }) => {
  const { handle, channelId, board } = await connected(request, "pin-media")
  await fakeFor(request, handle, { processMs: 2500 })

  const carousel = await untilState(request, await publishNow(request, channelId, `Two views ${handle}`, [
    { assetId: await image(request), alt: "First view" },
    { assetId: await image(request, TALL_JPG, "image/jpeg"), alt: "Second view" },
  ], { boardId: board }), ["published", "failed"], 60_000)

  expect(carousel.state, carousel.errorMessage ?? "").toBe("published")
  const [first] = await pinsOf(request, handle)
  expect(first).toMatchObject({ kind: "carousel", altText: "First view" })
  expect(first!.media.map((m) => m.status)).toEqual([200, 200])
  expect(calls(handle, "/pinterest/v5/pins").map((r) => r.sourceType)).toEqual(["multiple_image_urls"])

  const sent = await clip(request)
  const done = await untilState(request, await publishNow(request, channelId, `A short video ${handle}\nWith a description.`, [{ assetId: sent.id, alt: "A test pattern" }], { boardId: board }), ["published", "failed"], 90_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  const video = (await pinsOf(request, handle)).find((p) => p.kind === "video")!
  expect(done.externalUrl).toBe(video.url)
  expect(video).toMatchObject({ title: `A short video ${handle}`, text: "With a description.", altText: "A test pattern", videoBytes: sent.bytes.length, videoSha256: sha256(sent.bytes), cover: "frame:0" })

  // The order of the calls: register, send the file to the storage address with no bearer token, wait for processing, then create.
  expect(calls(handle, "/pinterest/v5/media").map((r) => r.status)).toEqual([201])
  expect(calls(handle, "/pinterest/upload").map((r) => [r.status, r.bytes, r.sha256])).toEqual([[204, sent.bytes.length, sha256(sent.bytes)]])
  const statuses = calls(handle, "/pinterest/v5/media/status").map((r) => r.mediaStatus)
  expect(statuses).toContain("processing")
  expect(statuses.at(-1)).toBe("succeeded")
  expect(calls(handle, "/pinterest/v5/pins").map((r) => [r.sourceType, r.status])).toEqual([["multiple_image_urls", 201], ["video_id", 201]])
  await attachReceipts(handle)
})

test("text alone, six images, a short video and a missing board are refused with what to change; a video Pinterest cannot process fails with the fix", async ({ request }) => {
  const { handle, channelId, board } = await connected(request, "pin-refuse")

  const refused = async (body: string, media: Array<{ assetId: string; alt: string }>, pinterest: Choice | undefined) => {
    const response = await createPinPost(request, channelId, body, media, pinterest)
    expect(response.status(), await response.text()).toBe(422)

    return JSON.stringify(await response.json())
  }

  const one = { assetId: await image(request), alt: "" }
  expect(await refused("Only words", [], { boardId: board })).toContain("Pinterest needs an image or a video.")
  expect(await refused("No board", [one], undefined)).toContain("Choose a board for this Pin.")
  expect(await refused("Six images", [one, one, one, one, one, one], { boardId: board })).toContain("Pinterest allows 5 images.")
  const short = await clip(request, { width: 640, height: 360, durationMs: 3000 })
  expect(await refused("Too short", [{ assetId: short.id, alt: "A short clip" }], { boardId: board })).toContain("Pinterest needs videos of at least 4 seconds.")
  expect(await refused(`${"x".repeat(801)}`, [one], { boardId: board })).toContain("Pinterest allows 800 characters; this has 801.")

  // Pinterest's own refusal leads with the fix, is not retried, and leaves no Pin.
  await fakeFor(request, handle, { publish: "reject" })
  const rejected = await untilState(request, await publishNow(request, channelId, `Rejected ${handle}`, [one], { boardId: board }), ["failed"], 60_000)
  expect(rejected.contentRejected).toBe(true)
  expect(rejected.errorMessage).toContain("The fake Pinterest rejected this Pin")
  expect(rejected.attemptCount).toBe(1)

  // A board that was deleted since it was chosen answers 404; the person is asked to choose again.
  await fakeFor(request, handle, { publish: "ok" })
  const gone = await untilState(request, await publishNow(request, channelId, `Board is gone ${handle}`, [one], { boardId: "123456789" }), ["failed"], 60_000)
  expect(gone.contentRejected).toBe(true)
  expect(gone.errorMessage).toBe("Choose the board again: Pinterest cannot find the board or section chosen for this Pin.")

  await fakeFor(request, handle, { publish: "ok", processMs: 500, processResult: "error" })
  const broken = await clip(request)
  const failed = await untilState(request, await publishNow(request, channelId, `Broken video ${handle}`, [{ assetId: broken.id, alt: "A broken clip" }], { boardId: board }), ["failed"], 60_000)
  expect(failed.contentRejected).toBe(true)
  expect(failed.errorMessage).toContain("Pinterest could not process the video. Fix video:")
  expect(await pinsOf(request, handle)).toHaveLength(0)
  expect(calls(handle, "/pinterest/v5/pins").map((r) => r.status)).toEqual([400, 404])
  await attachReceipts(handle)
})

test("Pinterest's rate limit waits for the reset it names, sends nothing, and the Pin goes out then", async ({ request }) => {
  const { handle, channelId, board } = await connected(request, "pin-limit")
  await fakeFor(request, handle, { publish: "rate-limit", retryInMs: 90_000 })
  const id = await publishNow(request, channelId, `Over the limit ${handle}`, [{ assetId: await image(request), alt: "" }], { boardId: board })
  const waiting = await untilState(request, id, ["scheduled"], 30_000)
  expect(waiting.dueAt).toBeGreaterThanOrEqual(Date.now() + 60_000)
  expect(waiting.dueAt).toBeLessThanOrEqual(Date.now() + 100_000)
  expect(waiting.errorMessage).toContain("Pinterest asked PostJr to slow down")
  expect(await pinsOf(request, handle)).toHaveLength(0)

  // The limit resets: the next run after the wait sends it, once, and the refusals were not counted as failed attempts.
  await fakeFor(request, handle, { publish: "ok" })
  await tick(request, waiting.dueAt + 1000)
  const done = await untilState(request, id, ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  expect(await pinsOf(request, handle)).toHaveLength(1)
  expect(calls(handle, "/pinterest/v5/pins").map((r) => r.status)).toEqual([429, 201])
  await attachReceipts(handle)
})

/** Runs `body` against a worker of its own on the fake network, with `env` on top, so a test can set the waits it is about. */
const withWorker = async (playwright: Playwright, env: Record<string, string>, body: (api: APIRequestContext) => Promise<void>) => {
  const inst = instance("pinterest-late", 0)
  let worker: ChildProcess | undefined
  const api = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })

  try {
    worker = await inst.start({ stage: `e2e-pinterest-${parallelIndex()}`, env: { FAKE_PROVIDER_URL: FAKE(), ...env } })
    expect((await api.post("/api/auth/sign-up/email", { data: await passwordAccount(OWNER, inst.base), headers: { origin: inst.base } })).ok()).toBe(true)
    await body(api)
  } finally {
    if (worker) await inst.stop(worker)
    await api.dispose()
  }
}

test("a lost answer to the create is unconfirmed, then found in the board's Pins, and the Pin is never sent again", async ({ playwright, request }) => {
  test.setTimeout(180_000)
  const handle = unique("pin-late")

  // A short fake timeout and late commit preserve the lost-answer ordering without a 9-second network wait.
  await withWorker(playwright, { FAKE_PROVIDER_TIMEOUT_MS: "1000", FAKE_RECONCILE_MS: "15000" }, async (api) => {
    const channelId = await connectVia(api, "pinterest", handle)
    const board = await boardNamed(api, channelId, "Dinner ideas")
    await fakeFor(request, handle, { publish: "timeout-after", lateMs: 2000 })
    const id = await publishNow(api, channelId, `Late answer ${handle}`, [{ assetId: await image(api), alt: "" }], { boardId: board })
    await untilState(api, id, ["scheduled", "unconfirmed"], 60_000)
    // Right after the lost answer the board has nothing yet. That is not proof of anything: the copy waits.
    expect((await publication(api, id)).state).toBe("unconfirmed")

    await fakeFor(request, handle, { publish: "ok" })
    await expect.poll(async () => (await pinsOf(request, handle)).length, { timeout: 30_000 }).toBe(1)
    const deadline = await armedAlarm(api)
    expect(deadline).not.toBeNull()
    await fireAlarm(api, deadline! - 1000)
    expect((await publication(api, id)).state).toBe("unconfirmed")
    // The look at the copy's own deadline: the alarm moved to the time it is armed for.
    await fireAlarm(api)
    const done = await untilState(api, id, ["published", "failed"])
    expect(done.state, done.errorMessage ?? "").toBe("published")
    expect(done.attempts.map((a) => a.outcome)).toEqual(["reconciled"])
    expect(done.externalUrl).toBe((await pinsOf(request, handle))[0]!.url)
    expect(await pinsOf(request, handle)).toHaveLength(1)
    expect(calls(handle, "/pinterest/v5/pins")).toHaveLength(1)
    expect(calls(handle, "/pinterest/v5/boards/pins").length).toBeGreaterThan(0)
    await attachReceipts(handle)
  })
})

test("deleting from Pinterest removes the Pin, and a Pin already gone counts as deleted", async ({ request }) => {
  const { handle, channelId, board } = await connected(request, "pin-del")
  const id = await publishNow(request, channelId, `Delete me ${handle}`, [{ assetId: await image(request), alt: "" }], { boardId: board })
  await untilState(request, id, ["published"], 60_000)
  expect(await pinsOf(request, handle)).toHaveLength(1)

  expect((await request.post(`/v1/publications/${id}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, id)).deletion, { timeout: 30_000 }).toBe("deleted")
  expect(await pinsOf(request, handle)).toHaveLength(0)
  expect(calls(handle, "/pinterest/v5/pins/delete").map((r) => r.status)).toEqual([204])

  // Asking again finds nothing to remove, which Pinterest answers 404 and PostJr takes as done.
  expect((await request.post(`/v1/publications/${id}/delete`)).status()).toBeLessThan(500)
  expect((await publication(request, id)).deletion).toBe("deleted")
  await attachReceipts(handle)
})

test("an access token near its end is refreshed, and the refresh token is the one Pinterest sent", async ({ request }) => {
  const handle = unique("pin-tokens")
  // Access tokens that expire within PostJr's refresh margin are refreshed before each use.
  await fakeFor(request, handle, { tokenTtlS: 60 })
  const channelId = await connectVia(request, "pinterest", handle)
  const board = await boardNamed(request, channelId, "Dinner ideas")
  const refreshes = () => calls(handle, "/pinterest/v5/oauth/token").filter((r) => r.grant === "refresh_token")
  const done = await untilState(request, await publishNow(request, channelId, `Fresh token ${handle}`, [{ assetId: await image(request), alt: "" }], { boardId: board }), ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  const before = refreshes().length
  expect(before).toBeGreaterThan(0)
  await maintain(request, Date.now())
  await expect.poll(() => refreshes().length).toBeGreaterThan(before)
  expect(refreshes().every((r) => r.status === 200 && r.refreshToken === `pinr_${handle}`)).toBe(true)
  expect((await channelOf(request, channelId)).status).toBe("active")
  expect(await pinsOf(request, handle)).toHaveLength(1)
})

test("a revoked grant fails the Pin, marks the account as needing to reconnect and offers Reconnect", async ({ page, request }) => {
  const handle = unique("pin-revoked")
  await fakeFor(request, handle, { tokenTtlS: 60 })
  const channelId = await connectVia(request, "pinterest", handle)
  const board = await boardNamed(request, channelId, "Dinner ideas")
  expect((await request.post(`${FAKE()}/__pinterest/revoke?handle=${handle}`)).ok()).toBe(true)

  const failed = await untilState(request, await publishNow(request, channelId, `After the revoke ${handle}`, [{ assetId: await image(request), alt: "" }], { boardId: board }), ["failed"], 60_000)
  expect(failed.errorCode).toBe("unauthorized")
  expect((await channelOf(request, channelId)).status).toBe("needs_reconnect")
  expect(calls(handle, "/pinterest/v5/oauth/token").filter((r) => r.grant === "refresh_token").map((r) => r.status)).toContain(400)
  expect(calls(handle, "/pinterest/v5/pins")).toHaveLength(0)
  expect(await pinsOf(request, handle)).toHaveLength(0)

  await page.goto("/channels")
  const row = page.getByTestId("channel").filter({ hasText: handle })
  await expect(row).toHaveAttribute("data-status", "needs_reconnect")
  await expect(row.getByRole("button", { name: "Reconnect account" }).first()).toBeVisible()
  await attachReceipts(handle)
})

test("a board read Pinterest has not allowed says what the owner must do, in the API and in the card", async ({ page, request }) => {
  const { handle, channelId } = await connected(request, "pin-denied-boards")
  expect((await request.post(`${FAKE()}/__pinterest/deny-boards?handle=${handle}`)).ok()).toBe(true)
  const response = await request.get(`/v1/channels/${channelId}/pinterest/boards`)
  expect(response.ok()).toBe(false)
  expect(await response.text()).toContain("Pinterest has not yet let this PostJr app read boards")
  // The two pages that connecting read, then one read answered 403: it is not retried in a loop.
  expect(calls(handle, "/pinterest/v5/boards").map((r) => r.status)).toEqual([200, 200, 403])

  const draft = await createPost(request, `Composed for ${handle}`, [{ assetId: await image(request), alt: "" }])
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle)
  const card = page.getByTestId(`preview-${channelId}`).first()
  await expect(card.getByRole("alert")).toContainText("Pinterest has not yet let this PostJr app read boards")
  await expect(postNowButton(page)).toBeDisabled()
})

test("screenshots: Add an account, the composer's Pinterest tab and the Pin preview, at 1440 and 390", async ({ browser, baseURL }) => {
  for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
    const { context, request, page } = await freshUser(browser, baseURL!, size)
    const handle = unique("pin-shot")
    const channelId = await connectVia(request, "pinterest", handle)
    // A second account, so the composer shows its version tabs beside the Pinterest one.
    const other = unique("x-shot")
    await connectVia(request, "x", other)

    const draft = await createPost(
      request,
      `Weeknight pasta in 20 minutes\nBoil the pasta, save a cup of the water and finish it in the pan. Full recipe at https://example.com/pasta #dinner`,
      [{ assetId: await image(request, LANDSCAPE_PNG, "image/png"), alt: "A bowl of pasta" }],
    )

    await page.goto("/accounts")
    await page.getByRole("button", { name: "Add account" }).first().click()
    await expect(page.getByRole("button", { name: "Pinterest", exact: true })).toBeVisible()
    // The sheet slides in; a fixed wait lets it settle before the picture.
    await pause(500)
    await page.screenshot({ path: shot(`accounts-add-${label}.png`) })
    await page.keyboard.press("Escape")

    await page.goto(`/posts/${draft.id}`)
    await addAccounts(page, handle, other)
    // On a phone the previews sit behind a disclosure, which starts open.
    const card = page.getByTestId(`preview-${channelId}`).first()
    await expect(card).toBeVisible()
    await expect(card.getByTestId("pin-title")).toContainText("Weeknight pasta in 20 minutes")
    await expect(card.getByTestId("pin-site")).toHaveText("example.com")
    await expect(card.getByTestId("pin-handle")).toContainText(handle)
    await expect(card.getByRole("combobox", { name: "Board for this Pin" })).toBeVisible()
    await expect(card.getByText("Choose a board for this Pin.")).toHaveCount(0)
    await page.getByRole("tab", { name: new RegExp(handle) }).click()
    await page.screenshot({ path: shot(`composer-pinterest-tab-${label}.png`), fullPage: true })

    await card.getByRole("combobox", { name: "Board for this Pin" }).selectOption({ label: "Dinner ideas" })
    await expect(card.getByRole("combobox", { name: "Board section for this Pin" })).toBeVisible()
    await card.scrollIntoViewIfNeeded()
    await card.screenshot({ path: shot(`pin-preview-${label}.png`) })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page scrolls sideways at ${label}`).toBe(true)

    await context.close()
  }
})
