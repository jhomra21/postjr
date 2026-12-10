/**
 * A TikTok video sent as a draft carries no caption: TikTok's inbox video endpoint takes only `source_info`. The copy therefore carries
 * `captionToPaste` (the words the person pastes in TikTok, with the short links the network would have received), and the web draws a visible
 * "Copy caption" button for it on the History row and on the post page. The composer says it before sending. Photo drafts carry their text, so
 * they get none of this. Screenshots go to e2e/results/design/tiktok-caption/.
 *
 * Failure modes guarded against:
 * - a photo draft or a direct video post carries a caption to paste, or a video draft with no words does
 * - the caption is the post's shared text, not the copy's own words, or keeps the original link of a post that shortens links
 * - the inbox video init is sent post_info (it is refused by TikTok), or the API and MCP answer differently
 * - the button is only inside the "…" menu, shows on a photo draft or a direct post, or copies the wrong text, or says nothing
 * - the post page lacks the button once the draft is sent
 * - the composer's line shows for photos or direct posts, or is missing for a video draft
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Schema } from "effect"
import { Post } from "../../packages/domain/src/api.ts"
import { CLIP_MP4, SQUARE_JPG, uploadImage, uploadVideo } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { addAccounts, CreatedKey, createPost, designShot, expect, fakePostsOf, json, test, unique, untilState } from "../support.ts"
import type { APIRequestContext, Page } from "../support.ts"

const INBOX = { mode: "inbox" } as const
const DIRECT = { privacy: "SELF_ONLY" } as const
const ToolResult = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })
const FakeDraft = Schema.Struct({ handle: Schema.String, mode: Schema.Literals(["direct", "inbox"]), postInfo: Schema.Record(Schema.String, Schema.Unknown) })
const NOTE = "TikTok takes no text with a video draft. Copy the caption from the post once it's sent."

const video = async (request: APIRequestContext) => (await uploadVideo(request, CLIP_MP4, { width: 640, height: 360, durationMs: 3000 })).id
const photo = async (request: APIRequestContext) => (await uploadImage(request, SQUARE_JPG, "image/jpeg")).id

/** Only the field under test, decoded strictly: a copy that lacks it fails the decode instead of reading as null. */
const Caption = Schema.Struct({ captionToPaste: Schema.NullOr(Schema.String) })
const rawCopy = async (request: APIRequestContext, id: string) => json(await request.get(`/v1/publications/${id}`), Caption)

test("a TikTok video draft carries the caption to paste, and the History row and post page offer a visible Copy caption", async ({ page, request, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])

  const handle = unique("tt-caption")
  const channelId = await connectVia(request, "tiktok", handle)
  const [clip, still] = [await video(request), await photo(request)]
  const [videoMark, photoMark, directMark] = [unique("cap-video"), unique("cap-photo"), unique("cap-direct")]

  const send = async (body: string, assetId: string, tiktok: typeof INBOX | typeof DIRECT, shortenLinks = false) => {
    const response = await request.post("/v1/posts", {
      data: { body, media: [{ assetId, alt: "A test pattern" }], shortenLinks, variants: [{ channelId, body: null, tiktok }], schedule: { channelIds: [channelId] } },
    })

    expect(response.ok(), await response.text()).toBe(true)

    return json(response, Post)
  }

  const sentVideo = await send(`${videoMark} see https://example.com/page`, clip, INBOX, true)
  const sentPhoto = await send(`${photoMark} photo words`, still, INBOX)
  const direct = await send(`${directMark} posted straight away`, clip, DIRECT)

  for (const post of [sentVideo, sentPhoto, direct]) await untilState(request, post.publications[0]!.id, ["published"], 30_000)

  const shortLink = (await json(await request.get(`/v1/posts/${sentVideo.id}`), Post)).shortLinks[0]!.short

  expect(shortLink).toContain("/l/")

  // The API: only the video draft has words to paste, and they hold the short link TikTok would have received.
  const caption = await rawCopy(request, sentVideo.publications[0]!.id)

  expect(caption.captionToPaste).toBe(`${videoMark} see ${shortLink}`)
  expect((await rawCopy(request, sentPhoto.publications[0]!.id)).captionToPaste).toBeNull()
  expect((await rawCopy(request, direct.publications[0]!.id)).captionToPaste).toBeNull()

  // A video draft with no words has nothing to paste.
  const blank = await send("   ", clip, INBOX)
  await untilState(request, blank.publications[0]!.id, ["published"], 30_000)
  expect((await rawCopy(request, blank.publications[0]!.id)).captionToPaste).toBeNull()

  // TikTok's inbox video was sent no post_info: nothing carries the words.
  const drafts = await fakePostsOf(request, handle, FakeDraft)
  const inboxVideos = drafts.filter((d) => d.mode === "inbox" && Object.keys(d.postInfo).length === 0)

  expect(inboxVideos).toHaveLength(2)

  // The MCP tool answers with the same field.
  const key = await json(await request.post("/v1/api-keys", { data: { name: "caption" } }), CreatedKey)
  const client = new Client({ name: "e2e", version: "1" })

  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))

  const read = Schema.decodeUnknownSync(ToolResult)(await client.callTool({ name: "get_publication", arguments: { id: sentVideo.publications[0]!.id } }))

  expect(Boolean(read.isError)).toBe(false)
  expect(Schema.decodeUnknownSync(Caption)(JSON.parse(read.content[0]!.text)).captionToPaste).toBe(`${videoMark} see ${shortLink}`)
  await client.close()

  // Still waiting for its time: the Agenda offers the caption too, and the click copies the words.
  const laterMark = unique("cap-later")

  const later = await request.post("/v1/posts", {
    data: { body: `${laterMark} waits for its time`, media: [{ assetId: clip, alt: "A test pattern" }], variants: [{ channelId, body: null, tiktok: INBOX }], schedule: { channelIds: [channelId], dueAt: Date.now() + 3 * 60 * 60_000 } },
  })

  expect(later.ok(), await later.text()).toBe(true)

  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  const rowOf = (mark: string) => page.getByTestId("post-block").filter({ hasText: mark })

  for (const [width, label] of [[1440, "1440"], [390, "390"]] as const) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto("/history")

    // Visible with the menu closed; a photo draft and a direct post have none.
    await expect(rowOf(videoMark).getByRole("button", { name: "Copy caption" })).toBeVisible()
    await expect(rowOf(photoMark).getByRole("button", { name: "Copy caption" })).toHaveCount(0)
    await expect(rowOf(directMark).getByRole("button", { name: "Copy caption" })).toHaveCount(0)
    await designShot(page, "tiktok-caption", `history-${label}.png`, true)

    await rowOf(videoMark).getByRole("button", { name: "Copy caption" }).click()
    await expect(page.getByText("Caption copied")).toBeVisible()
    expect(await clipboard()).toBe(`${videoMark} see ${shortLink}`)

    await page.goto("/agenda")

    const waiting = page.getByTestId("agenda-row").filter({ hasText: laterMark }).getByRole("button", { name: "Copy caption" })

    await expect(waiting).toBeVisible()
    await designShot(page, "tiktok-caption", `agenda-${label}.png`, true)
    await waiting.click()
    await expect.poll(clipboard).toBe(`${laterMark} waits for its time`)

    await page.goto(`/posts/${sentVideo.id}`)
    await expect(page.getByRole("button", { name: "Copy caption" })).toBeVisible()
    await designShot(page, "tiktok-caption", `post-page-${label}.png`)

    await page.goto(`/posts/${sentPhoto.id}`)
    await expect(page.getByTestId("draft-state")).toBeVisible()
    await expect(page.getByRole("button", { name: "Copy caption" })).toHaveCount(0)
  }
})

/** The composer for a post of one image or one video, with this account added and sent to the inbox. */
const inboxComposer = async (page: Page, request: APIRequestContext, handle: string, assetId: string) => {
  const post = await createPost(request, `Compose ${handle}`, [{ assetId, alt: "A test pattern" }])

  await page.goto(`/posts/${post.id}`)
  await addAccounts(page, handle)
  await page.getByRole("tab", { name: new RegExp(handle) }).click()
  await page.getByTestId("tiktok-settings").getByRole("radio", { name: "Send to your TikTok inbox as a draft" }).check()
  await page.getByRole("tab", { name: "Shared" }).click()
}

test("the composer says a TikTok video draft takes no text, and says nothing of the kind for photos or a direct post", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })

  const handle = unique("tt-note")
  await connectVia(request, "tiktok", handle)

  await inboxComposer(page, request, handle, await video(request))
  await expect(page.getByTestId("draft-line")).toHaveText(`@${handle} gets this as a TikTok draft`)
  await expect(page.getByTestId("draft-caption-note")).toHaveText(NOTE)
  await designShot(page, "tiktok-caption", "composer-video-1440.png", true)

  await page.setViewportSize({ width: 390, height: 900 })
  await expect(page.getByTestId("draft-caption-note")).toBeVisible()
  await designShot(page, "tiktok-caption", "composer-video-390.png")

  // Back to a direct post: no draft, no note.
  await page.getByRole("tab", { name: new RegExp(handle) }).click()
  await page.getByTestId("tiktok-settings").getByRole("radio", { name: "Post to your profile" }).check()
  await expect(page.getByTestId("draft-caption-note")).toHaveCount(0)

  const other = unique("tt-note-photo")
  await connectVia(request, "tiktok", other)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await inboxComposer(page, request, other, await photo(request))
  await expect(page.getByTestId("draft-line")).toBeVisible()
  await expect(page.getByTestId("draft-caption-note")).toHaveCount(0)
})
