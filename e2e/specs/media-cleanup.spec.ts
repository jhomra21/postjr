/**
 * The weekly media sweep, run by the daily maintenance on Sundays (there is no cleanup cron): an uploaded file that
 * no post's media or canvas and no publication snapshot names for a week is deleted, row and R2 object; everything
 * named stays.
 *
 * Failure modes guarded against:
 * - an asset still named by a post's media, a post's canvas or a publication snapshot is deleted
 * - an asset younger than a week is deleted
 * - an orphan is kept: its row still answers, or its file is still served
 * - the sweep never runs from the daily maintenance (an old orphan survives a Sunday run), or runs on every day
 *   instead of weekly (a Monday run sweeps, or logs a sweep)
 * - the sweep wrongly claims a publication due far ahead, which the maintenance run's catch-up would at a time that
 *   is past it (the copy is scheduled a month out, beyond every run here)
 * - an image uploaded again after the sweep deleted its row is stored under the key the sweep is about to delete the file of
 *   (the sweep deletes the row, then the file; a re-upload in between would be left with a row and no file)
 */
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { Post } from "../../packages/domain/src/api.ts"
import { connectFake, expect, freshUser, json, schedule, stateDir, test, unique, untilState, type APIRequestContext } from "../support.ts"
import { CLIP_MP4, LOCATION_PNG, uploadImage, uploadVideo } from "../fixtures.ts"
import { maintenance } from "../feed-fixtures.ts"

const FACTS = { width: 640, height: 360, durationMs: 3000 }
const DAY = 24 * 60 * 60_000

/** The first moment at least `days` ahead that falls on this UTC weekday (0 is Sunday). */
const onWeekday = (weekday: number, days: number) => {
  let time = Date.now() + days * DAY

  while (new Date(time).getUTCDay() !== weekday) time += DAY

  return time
}

/** The daily maintenance run as if the clock read `time`: it sweeps on Sundays. */
const sweep = (request: APIRequestContext, time: number) => maintenance(request, time)

const sweepsLogged = () =>
  readFileSync(`${import.meta.dirname}/../${stateDir()}/dev.log`, "utf8").split("\n").filter((line) => line.includes("orphan media sweep removed")).length

const status = async (request: APIRequestContext, media: { id: string; url: string }) => ({
  row: (await request.get(`/v1/media/${media.id}`)).status(),
  file: (await request.get(media.url)).status(),
})

test("the weekly sweep deletes week-old media nothing names and keeps the rest", async ({ request }) => {
  const channel = await connectFake(request, unique("sweep"))
  // Videos are never deduplicated, so each upload is its own asset with its own R2 object.
  const orphan = await uploadVideo(request, CLIP_MP4, FACTS)
  const inMedia = await uploadVideo(request, CLIP_MP4, FACTS)
  const onCanvas = await uploadVideo(request, CLIP_MP4, FACTS)
  const inSnapshot = await uploadVideo(request, CLIP_MP4, FACTS)

  expect((await request.post("/v1/posts", { data: { body: "Attached", media: [{ assetId: inMedia.id, alt: "A clip" }] } })).ok()).toBe(true)
  expect((await request.post("/v1/posts", { data: { body: "Scratch", canvas: [{ assetId: onCanvas.id, x: 0, y: 0, w: 320, h: 180, z: 0 }] } })).ok()).toBe(true)
  // Published, then taken out of the post: only the publication's snapshot still names the file.
  const published = await json(await request.post("/v1/posts", { data: { body: "Went out", media: [{ assetId: inSnapshot.id, alt: "A clip" }] } }), Post)
  const { publications } = await schedule(request, published.id, [channel.id])
  await untilState(request, publications[0]!.id, ["published"])
  const removed = await request.patch(`/v1/posts/${published.id}`, { data: { body: "Went out", media: [], expectedRevision: published.revision } })
  expect(removed.ok(), await removed.text()).toBe(true)
  // A copy scheduled far ahead must still be scheduled after a sweep dated past its time.
  const pending = await schedule(request, (await (await request.post("/v1/posts", { data: { body: "Later" } })).json()).id, [channel.id], Date.now() + 30 * DAY)

  // A Sunday less than a week ahead: the sweep runs, and the orphan is too young to go.
  const logged = sweepsLogged()
  await sweep(request, onWeekday(0, 0))
  expect(sweepsLogged()).toBe(logged + 1)
  expect(await status(request, orphan)).toEqual({ row: 200, file: 200 })

  // A Monday more than a week ahead: old enough, but the sweep is weekly, so it does not run.
  await sweep(request, onWeekday(1, 8))
  expect(sweepsLogged()).toBe(logged + 1)
  expect(await status(request, orphan)).toEqual({ row: 200, file: 200 })

  // The next Sunday after that: it runs and removes the orphan.
  await sweep(request, onWeekday(0, 8))
  expect(sweepsLogged()).toBe(logged + 2)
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

const keyOf = (id: string): string | null =>
  JSON.parse(execFileSync("bun", ["--no-env-file", "local-state.ts", "asset-key", id], { cwd: `${import.meta.dirname}/..`, encoding: "utf8", env: { ...process.env, E2E_STATE_DIR: stateDir() } })).key

test("an image uploaded again after the sweep removed it is stored under a new key", async ({ browser, baseURL, request }) => {
  // A new user's workspace has no earlier upload of these bytes to deduplicate against.
  const { context, request: user } = await freshUser(browser, baseURL!)

  try {
    const upload = () => uploadImage(user, LOCATION_PNG, "image/png")
    const first = await upload()
    const firstKey = keyOf(first.id)
    expect(firstKey).not.toBeNull()
    await sweep(request, onWeekday(0, 8))
    expect(await status(user, first)).toEqual({ row: 404, file: 404 })

    const again = await upload()
    expect(again.id).not.toBe(first.id)
    expect(keyOf(again.id)).not.toBe(firstKey)
    expect(await status(user, again)).toEqual({ row: 200, file: 200 })
  } finally {
    await context.close()
  }
})
