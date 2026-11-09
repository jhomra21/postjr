/**
 * The weekly media sweep (CLEANUP_CRON): an uploaded file that no post's
 * media or canvas and no publication snapshot names for a week is deleted,
 * row and R2 object; everything named stays.
 *
 * Failure modes guarded against:
 * - an asset still named by a post's media, a post's canvas or a publication snapshot is deleted
 * - an asset younger than a week is deleted
 * - an orphan is kept: its row still answers, or its file is still served
 * - the sweep claims publications as well, like the daily run would at a time a week ahead
 */
import { CLEANUP_CRON } from "@j-post/domain/publication"
import { readFileSync } from "node:fs"
import { Media, Post } from "../../packages/domain/src/api.ts"
import { connectFake, expect, json, schedule, stateDir, test, unique, untilState, type APIRequestContext } from "../support.ts"

const CLIP = readFileSync(new URL("../fixtures/clip.mp4", import.meta.url))
const META = { "content-type": "video/mp4", "x-media-width": "640", "x-media-height": "360", "x-media-duration-ms": "3000" }
const DAY = 24 * 60 * 60_000

/** Videos are never deduplicated, so each upload is its own asset with its own R2 object. */
const uploadVideo = async (request: APIRequestContext) => {
  const response = await request.post("/v1/media", { data: CLIP, headers: META })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Media)
}

const sweep = async (request: APIRequestContext, time: number) =>
  expect((await request.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(CLEANUP_CRON)}&time=${time}`)).ok()).toBe(true)

const status = async (request: APIRequestContext, media: { id: string; url: string }) => ({
  row: (await request.get(`/v1/media/${media.id}`)).status(),
  file: (await request.get(media.url)).status(),
})

test("the weekly sweep deletes week-old media nothing names and keeps the rest", async ({ request }) => {
  const channel = await connectFake(request, unique("sweep"))
  const orphan = await uploadVideo(request)
  const inMedia = await uploadVideo(request)
  const onCanvas = await uploadVideo(request)
  const inSnapshot = await uploadVideo(request)

  expect((await request.post("/v1/posts", { data: { body: "Attached", media: [{ assetId: inMedia.id, alt: "A clip" }] } })).ok()).toBe(true)
  expect((await request.post("/v1/posts", { data: { body: "Scratch", canvas: [{ assetId: onCanvas.id, x: 0, y: 0, w: 320, h: 180, z: 0 }] } })).ok()).toBe(true)
  // Published, then taken out of the post: only the publication's snapshot still names the file.
  const published = await json(await request.post("/v1/posts", { data: { body: "Went out", media: [{ assetId: inSnapshot.id, alt: "A clip" }] } }), Post)
  const { publications } = await schedule(request, published.id, [channel.id])
  await untilState(request, publications[0]!.id, ["published"])
  const removed = await request.patch(`/v1/posts/${published.id}`, { data: { body: "Went out", media: [], expectedRevision: published.revision } })
  expect(removed.ok(), await removed.text()).toBe(true)
  // A copy scheduled far ahead must still be scheduled after a sweep dated past its time.
  const pending = await schedule(request, (await (await request.post("/v1/posts", { data: { body: "Later" } })).json()).id, [channel.id], Date.now() + 2 * DAY)

  // Too young today: nothing goes.
  await sweep(request, Date.now())
  expect(await status(request, orphan)).toEqual({ row: 200, file: 200 })

  await sweep(request, Date.now() + 8 * DAY)
  expect(await status(request, orphan)).toEqual({ row: 404, file: 404 })

  for (const kept of [inMedia, onCanvas, inSnapshot]) expect(await status(request, kept)).toEqual({ row: 200, file: 200 })
  expect((await request.get(`/v1/publications/${pending.publications[0]!.id}`).then((r) => r.json())).state).toBe("scheduled")

  const log = readFileSync(`${import.meta.dirname}/../${stateDir()}/dev.log`, "utf8")
  const runs = log.split("\n").filter((line) => line.includes("orphan media sweep removed"))
  await test.info().attach("media-sweep.json", {
    body: JSON.stringify({ orphan: orphan.id, kept: [inMedia.id, onCanvas.id, inSnapshot.id], statements: "1 DELETE … RETURNING, 1 R2 delete", runs }, null, 2),
    contentType: "application/json",
  })
})
