/**
 * Failure modes guarded against:
 * - EXIF/XMP captions are lost during location stripping or browser re-encoding.
 * - Images reach the fake describer at original size or as a non-JPEG.
 * - A generated description replaces caller text or text entered while it runs.
 * - Model errors prevent 422 validation from identifying the media item.
 * - Video descriptions run without a browser-extracted frame or decode unsupported HEVC.
 * - REST, MCP or another workspace can bypass the shared description path.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { postNow, addAccounts, expect, test, FAKE } from "../support.ts"
import { Schema } from "effect"
import { Media, Post } from "../../packages/domain/src/api.ts"
import { readImageCaption, hasLocation } from "../../packages/image/src/metadata.ts"
import { connectFake, CreatedKey, createPost, describeArrived, describeFor, fakePosts, holdDescribe, json, jsonLine, localDb, releaseDescribe, schedule, unique } from "../support.ts"
import { CLIP_MP4 as CLIP, LANDSCAPE_PNG as PNG, LOCATION_JPG as JPEG, LOCATION_PNG as WITHOUT_CAPTION, uploadImage, uploadVideo } from "../fixtures.ts"

const CAPTION = "A caption written by the photographer"

const withXmpCaption = (source: Buffer) => {
  const xmp = Buffer.from(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:description><rdf:Alt><rdf:li xml:lang="x-default">${CAPTION}</rdf:li></rdf:Alt></dc:description></rdf:Description></rdf:RDF></x:xmpmeta>`)
  const segment = Buffer.alloc(xmp.length + 4)
  segment[0] = 0xff
  segment[1] = 0xe1
  segment.writeUInt16BE(xmp.length + 2, 2)
  xmp.copy(segment, 4)

  return Buffer.concat([source.subarray(0, 2), segment, source.subarray(2)])
}

const withExifCaption = (source: Buffer) => {
  const description = Buffer.from(`${CAPTION}\0`)
  const tiff = Buffer.alloc(26 + description.length)
  tiff.write("II", 0)
  tiff.writeUInt16LE(42, 2)
  tiff.writeUInt32LE(8, 4)
  tiff.writeUInt16LE(1, 8)
  tiff.writeUInt16LE(0x010e, 10)
  tiff.writeUInt16LE(2, 12)
  tiff.writeUInt32LE(description.length, 14)
  tiff.writeUInt32LE(26, 18)
  tiff.writeUInt32LE(0, 22)
  description.copy(tiff, 26)
  const payload = Buffer.concat([Buffer.from("Exif\0\0"), tiff])
  const segment = Buffer.alloc(payload.length + 4)
  segment[0] = 0xff
  segment[1] = 0xe1
  segment.writeUInt16BE(payload.length + 2, 2)
  payload.copy(segment, 4)

  return Buffer.concat([source.subarray(0, 2), segment, source.subarray(2)])
}

const attachDescriptions = async (request: Parameters<typeof connectFake>[0]) => {
  const response = await request.get(`${FAKE()}/__descriptions`)
  await test.info().attach("alt-text-descriptions.json", { body: JSON.stringify(await response.json(), null, 2), contentType: "application/json" })
}

test("EXIF and XMP captions survive upload while GPS is removed", async ({ request }) => {
  const handles = [unique("caption-exif"), unique("caption-xmp")]

  for (const [index, source] of [withExifCaption(JPEG), withXmpCaption(JPEG)].entries()) {
    expect(readImageCaption(source, "image/jpeg")).toBe(CAPTION)
    const channel = await connectFake(request, handles[index]!)
    const media = await uploadImage(request, source, "image/jpeg")
    const post = await createPost(request, "Captioned picture", [{ assetId: media.id, alt: "" }])
    expect(await (await request.get(`/v1/posts/${post.id}`)).json()).toMatchObject({
      media: [{ assetId: media.id, alt: CAPTION }],
    })
    await schedule(request, post.id, [channel.id])
    const stored = new Uint8Array(await (await request.get(media.url)).body())
    expect(hasLocation(stored, "image/jpeg")).toBe(false)
  }

  await attachDescriptions(request)
})

test("blank image alt is generated from a small JPEG when scheduling and explicit alt is preserved", async ({ request }) => {
  const handle = unique("alt-generated")
  const channel = await connectFake(request, handle)
  const media = await uploadImage(request, PNG, "image/png")
  const post = await createPost(request, "Generated alt", [{ assetId: media.id, alt: " " }])
  await schedule(request, post.id, [channel.id])
  await expect.poll(async () => (await fakePosts(request, handle))[0]?.images[0]?.alt).toBe("A fake description of the image.")
  // The fake's list is shared by every worker, so pick this asset's own call by id.
  const [call] = (await (await request.get(`${FAKE()}/__descriptions`)).json()).descriptions.filter((d: { assetId: string }) => d.assetId === media.id)
  expect(call).toMatchObject({ mime: "image/jpeg", width: 1024, height: 512, language: "en", status: 200 })
  expect(call.imageBytes).toBeGreaterThan(0)

  const explicit = await createPost(request, "Caller alt", [{ assetId: media.id, alt: "Caller-provided words" }])
  await expect((await request.get(`/v1/posts/${explicit.id}`)).json()).resolves.toMatchObject({
    media: [{ assetId: media.id, alt: "Caller-provided words" }],
  })
  await attachDescriptions(request)
})

test("a failed image model returns 422 with the existing media alt error when scheduling", async ({ request }) => {
  const channel = await connectFake(request, unique("alt-failure"))
  await describeFor(request, { describe: "error" })

  try {
    const media = await uploadImage(request, WITHOUT_CAPTION, "image/png")
    const response = await request.post("/v1/posts", { data: { body: "Failure", media: [{ assetId: media.id }], schedule: { channelIds: [channel.id] } } })
    expect(response.status()).toBe(422)
    expect(await response.json()).toMatchObject({ message: "Every image and video needs alt text.", problems: { media: ["Every image and video needs alt text."] } })
    await attachDescriptions(request)
  } finally {
    await describeFor(request, { describe: "ok" })
  }
})

test("composer keeps a source caption and generates alt before publishing an empty field", async ({ page, request }) => {
  const handle = unique("caption-ui")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Photo with an embedded caption")
  await addAccounts(page, handle)
  await page.locator('input[type="file"]').setInputFiles({ name: "caption.jpg", mimeType: "image/jpeg", buffer: withXmpCaption(JPEG) })
  await page.getByRole("button", { name: "Edit image 1" }).click()
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveValue(CAPTION)
  await postNow(page)
  await expect.poll(async () => (await (await request.get(`${FAKE()}/__posts`)).json()).posts.find((p: { handle: string }) => p.handle === handle)?.images[0]?.alt).toBe(CAPTION)

  const generatedHandle = unique("generated-ui")
  await connectFake(request, generatedHandle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Photo without a caption")
  await addAccounts(page, generatedHandle)
  await page.locator('input[type="file"]').setInputFiles({ name: "landscape.png", mimeType: "image/png", buffer: PNG })
  const used = Date.now()
  // The composer sends its own JPEG of the image, so the server has nothing to resize.
  const described = page.waitForRequest((r) => r.method() === "POST" && /\/v1\/media\/[^/]+\/describe$/.test(r.url()))
  const frame = await described
  const headers = await frame.allHeaders()
  expect(headers["content-type"]).toBe("image/jpeg")
  expect(Number(headers["content-length"])).toBeGreaterThan(0)
  await page.getByRole("button", { name: "Edit image 1" }).click()
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveValue("A fake description of the image.")
  await test.info().attach("describe-timing.json", { body: JSON.stringify({ useImageToAltTextMs: Date.now() - used }), contentType: "application/json" })
  await page.getByRole("textbox", { name: "Alt text" }).fill("")
  await postNow(page)
  await expect.poll(async () => (await (await request.get(`${FAKE()}/__posts`)).json()).posts.find((p: { handle: string }) => p.handle === generatedHandle)?.images[0]?.alt).toBe("A fake description of the image.")
  await attachDescriptions(request)
})

test("typing before the model responds is preserved", async ({ page, request }) => {
  await describeFor(request, { describeDelayMs: 1000 })

  try {
    await page.goto("/compose")
    await page.locator('input[type="file"]').setInputFiles({ name: "no-caption.png", mimeType: "image/png", buffer: WITHOUT_CAPTION })
    await page.getByRole("button", { name: "Edit image 1" }).click()
    const alt = page.getByRole("textbox", { name: "Alt text" })
    await expect(alt).toHaveAttribute("placeholder", "Writing a description…")
    await alt.fill("Words typed by the owner")
    await expect(alt).toHaveAttribute("placeholder", "Describe the image for people who cannot see it")
    await expect(alt).toHaveValue("Words typed by the owner")
  } finally {
    await describeFor(request, { describeDelayMs: 0 })
  }
})

test("a concurrent owner description wins over a held model answer", async ({ request }) => {
  const uploaded = await request.post("/v1/media/from-url", { data: { url: `${FAKE()}/__url/jpeg` } })
  const media = await json(uploaded, Media)
  const hold = unique("alt-hold")
  await holdDescribe(request, hold)

  try {
    const describing = request.post(`/v1/media/${media.id}/describe`, { data: JPEG, headers: { "content-type": "image/jpeg" } })
    await describeArrived(request, hold)
    const updated = await request.post("/v1/media/from-url", { data: { url: `${FAKE()}/__url/jpeg`, alt: "Words from the owner" } })
    expect(updated.ok(), await updated.text()).toBe(true)
    await releaseDescribe(request, hold)

    const response = await describing
    expect(response.ok(), await response.text()).toBe(true)
    expect(await response.json()).toMatchObject({ alt: "Words from the owner" })
    expect(localDb().sql<{ description: string }>(`SELECT description FROM media_asset WHERE id = '${media.id}'`)[0]?.description).toBe("Words from the owner")
  } finally {
    await releaseDescribe(request, hold)
    await describeFor(request, { describeHold: "" })
  }
})

test("video composer sends a JPEG frame; API video without a frame returns 422", async ({ page, request }) => {
  const handle = unique("video-frame")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Video with an automatic description")
  await addAccounts(page, handle)
  await page.locator('input[type="file"]').setInputFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: CLIP })
  const described = page.waitForRequest((r) => r.method() === "POST" && /\/v1\/media\/[^/]+\/describe$/.test(r.url()), { timeout: 60_000 })
  const assetId = new URL((await described).url()).pathname.split("/").at(-2)
  await page.getByRole("button", { name: "Edit video 1" }).click()
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveValue("A fake description of the image.", { timeout: 60_000 })
  // The fake's list is shared by every worker, so pick this video's own call by id.
  const own = (await (await request.get(`${FAKE()}/__descriptions`)).json()).descriptions.filter((d: { assetId: string }) => d.assetId === assetId)
  expect(own).toHaveLength(1)
  expect(own[0]).toMatchObject({ mime: "image/jpeg", width: 640, height: 360, status: 200 })
  await postNow(page)
  await expect.poll(async () => (await (await request.get(`${FAKE()}/__posts`)).json()).posts.find((p: { handle: string }) => p.handle === handle)?.video?.alt).toBe("A fake description of the image.")

  const video = await uploadVideo(request, CLIP, { width: 640, height: 360, durationMs: 3000 })
  const draft = await request.post("/v1/posts", { data: { body: "Video without frame", media: [{ assetId: video.id }] } })
  expect(draft.status(), await draft.text()).toBe(200)
  const missing = await request.post("/v1/posts", { data: { body: "Video without frame", media: [{ assetId: video.id }], schedule: { channelIds: [(await connectFake(request, unique("video-api"))).id] } } })
  expect(missing.status()).toBe(422)
  await attachDescriptions(request)
})

test("MCP create_post describes image media without alt text when it schedules", async ({ request, baseURL }) => {
  const channel = await connectFake(request, unique("alt-mcp"))
  const media = await uploadImage(request, PNG, "image/png")
  const { key } = await json(await request.post("/v1/api-keys", { data: { name: "alt text MCP" } }), CreatedKey)
  const client = new Client({ name: "alt-text-e2e", version: "1" })
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key}` } } }))

  try {
    const created = Schema.decodeUnknownSync(Schema.Struct({ content: Schema.Array(Schema.Struct({ text: Schema.String })) }))(
      await client.callTool({ name: "create_post", arguments: { body: "MCP description", media: [{ assetId: media.id }], schedule: { channelIds: [channel.id], dueAt: Date.now() + 2 * 60 * 60_000 } } }),
    )

    expect(jsonLine(Post)(created.content[0]!.text).media).toEqual([{ assetId: media.id, alt: "A fake description of the image." }])
    await attachDescriptions(request)
  } finally {
    await client.close()
  }
})
