/**
 * Video, through the API (the composer's editing is covered with the UI below).
 * fixtures/clip.mp4 is 3 s of 640x360 H.264 and AAC, made with:
 *   ffmpeg -f lavfi -i testsrc2=size=640x360:rate=30:duration=3 -f lavfi -i sine=frequency=440:sample_rate=48000:duration=3 \
 *     -c:v libx264 -profile:v main -pix_fmt yuv420p -g 30 -c:a aac -b:a 64k -movflags +faststart clip.mp4
 *
 * Failure modes guarded against:
 * - a video is buffered or altered on its way to the network (bytes or hash differ, no Content-Length)
 * - a file that is not video, or a video without its size and duration, is stored
 * - a post mixes a video with images, or exceeds a network's video limits, and still schedules
 * - a network that processes video later never gets the post created
 * - <video> cannot seek because the file endpoint ignores Range
 * - the composer uploads the original instead of its edit, or reports the wrong size or duration
 */
import { expect, test, type APIRequestContext } from "@playwright/test"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { connectFake, createPost, fakeFor, schedule, unique, untilState } from "../support.ts"

const CLIP = readFileSync(new URL("../fixtures/clip.mp4", import.meta.url))
const PNG = readFileSync(new URL("../fixtures/landscape.png", import.meta.url))
const META = { "x-media-width": "640", "x-media-height": "360", "x-media-duration-ms": "3000" }

const uploadVideo = async (request: APIRequestContext, headers: Record<string, string> = META, data: Buffer = CLIP) =>
  request.post("/v1/media", { data, headers: { "content-type": "video/mp4", ...headers } })

const video = async (request: APIRequestContext, headers: Record<string, string> = META) => {
  const response = await uploadVideo(request, headers)
  expect(response.ok(), await response.text()).toBe(true)
  return (await response.json()) as { id: string; kind: string; bytes: number; width: number; height: number; durationMs: number; url: string }
}

interface SentVideo {
  mime: string
  alt: string
  width: number
  height: number
  durationMs: number
  bytes: number
  received: { bytes: number; sha256: string; contentLength: number | null }
}

const sentVideo = async (request: APIRequestContext, handle: string) => {
  const { posts } = (await (await request.get("http://127.0.0.1:4311/__posts")).json()) as { posts: Array<{ handle: string; video?: SentVideo }> }
  return posts.find((p) => p.handle === handle)?.video
}

test("a video streams to the network unchanged, with its size, duration and alt text", async ({ request }) => {
  const handle = unique("video")
  const channel = await connectFake(request, handle)
  const media = await video(request)
  expect(media).toMatchObject({ kind: "video", bytes: CLIP.length, width: 640, height: 360, durationMs: 3000 })

  const post = await createPost(request, "A short clip", [{ assetId: media.id, alt: "A test pattern with a tone" }])
  const { publications } = await schedule(request, post.id, [channel.id])
  await untilState(request, publications[0]!.id, ["published"])
  const sent = await sentVideo(request, handle)
  expect(sent).toMatchObject({ mime: "video/mp4", alt: "A test pattern with a tone", width: 640, height: 360, durationMs: 3000, bytes: CLIP.length })
  expect(sent!.received).toEqual({ bytes: CLIP.length, sha256: createHash("sha256").update(CLIP).digest("hex"), contentLength: CLIP.length })
})

test("a network that processes the video first creates the post once it is ready", async ({ request }) => {
  const handle = unique("video-async")
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, { processMs: 2000 })
  const media = await video(request)
  const post = await createPost(request, "Processed later", [{ assetId: media.id, alt: "A test pattern" }])
  const { publications } = await schedule(request, post.id, [channel.id])
  await untilState(request, publications[0]!.id, ["processing"])
  await untilState(request, publications[0]!.id, ["published"], 30_000)
  expect((await sentVideo(request, handle))?.received.bytes).toBe(CLIP.length)
})

test("files that are not usable video are refused", async ({ request }) => {
  const { "x-media-duration-ms": _, ...noDuration } = META
  expect((await uploadVideo(request, noDuration)).status()).toBe(422)
  expect((await uploadVideo(request, { ...META, "x-media-width": "-5" })).status()).toBe(422)
  expect((await uploadVideo(request, META, Buffer.from("x".repeat(64)))).status()).toBe(422)
  const webm = await request.post("/v1/media", { data: CLIP, headers: { "content-type": "video/webm", ...META } })
  expect(webm.status()).toBe(422)
})

test("a video on its own and within the network's limits is the only video that schedules", async ({ request }) => {
  const channel = await connectFake(request, unique("video-rules"))
  const clip = await video(request)
  const image = (await (await request.post("/v1/media", { data: PNG, headers: { "content-type": "image/png" } })).json()) as { id: string }

  const mixed = await createPost(request, "Clip and picture", [{ assetId: clip.id, alt: "Clip" }, { assetId: image.id, alt: "Picture" }])
  const refused = await request.post(`/v1/posts/${mixed.id}/schedule`, { data: { channelIds: [channel.id] } })
  expect(refused.status()).toBe(422)
  expect(JSON.stringify(await refused.json())).toContain("takes one video on its own")

  // The test network allows a minute; the declared duration is what the rules see.
  const long = await video(request, { ...META, "x-media-duration-ms": "120000" })
  const tooLong = await createPost(request, "Long clip", [{ assetId: long.id, alt: "Clip" }])
  const response = await request.post(`/v1/posts/${tooLong.id}/schedule`, { data: { channelIds: [channel.id] } })
  expect(response.status()).toBe(422)
  expect(JSON.stringify(await response.json())).toContain("allows videos up to 1 minute")
})

test("the file endpoint serves byte ranges so a video can seek", async ({ request }) => {
  const media = await video(request)
  const whole = await request.get(media.url)
  expect(whole.headers()["accept-ranges"]).toBe("bytes")
  expect((await whole.body()).length).toBe(CLIP.length)
  const part = await request.get(media.url, { headers: { range: "bytes=100-199" } })
  expect(part.status()).toBe(206)
  expect(part.headers()["content-range"]).toBe(`bytes 100-199/${CLIP.length}`)
  expect(Buffer.compare(await part.body(), CLIP.subarray(100, 200))).toBe(0)
  const tail = await request.get(media.url, { headers: { range: "bytes=-10" } })
  expect(tail.headers()["content-range"]).toBe(`bytes ${CLIP.length - 10}-${CLIP.length - 1}/${CLIP.length}`)
})

test("the composer trims and crops a video in the browser before it uploads", async ({ page, request }) => {
  const handle = unique("video-ui")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Edited clip")
  await page.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await page.locator('input[type="file"]').setInputFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: CLIP })
  const editor = page.getByTestId("media-editor")
  await editor.getByRole("combobox", { name: "Crop" }).selectOption({ label: "Square (1:1)" })
  await editor.getByLabel("Trim start (seconds)").fill("0.5")
  await editor.getByLabel("Trim end (seconds)").fill("2")
  await editor.getByRole("button", { name: "Use video" }).click()
  await expect(page.locator("li video")).toHaveCount(1, { timeout: 60_000 })
  await expect(page.getByRole("button", { name: "Publish" })).toBeDisabled()
  await page.getByLabel("Alt text").fill("A cropped test pattern")
  await page.screenshot({ path: test.info().outputPath("compose-video.png"), fullPage: true })
  await page.getByRole("button", { name: "Publish" }).click()

  await expect.poll(() => sentVideo(request, handle), { timeout: 30_000 }).toBeTruthy()
  const sent = (await sentVideo(request, handle))!
  // The 640x360 source cropped square is 360x360; trimming 0.5-2 s leaves about 1.5 s.
  expect(sent).toMatchObject({ mime: "video/mp4", alt: "A cropped test pattern", width: 360, height: 360 })
  expect(sent.durationMs).toBeGreaterThanOrEqual(1400)
  expect(sent.durationMs).toBeLessThanOrEqual(1600)
  expect(sent.received.bytes).toBe(sent.bytes)
  expect(sent.bytes).not.toBe(CLIP.length)
})
