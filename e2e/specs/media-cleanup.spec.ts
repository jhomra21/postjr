/**
 * The weekly media sweep, run by the daily maintenance when a week has passed since the last one, recorded in
 * `maintenance_task` (there is no cleanup cron): an uploaded file that no post's media or canvas and no publication
 * snapshot names for a week is deleted, row and R2 object; everything named stays.
 *
 * Failure modes guarded against:
 * - an asset still named by a post's media, a post's canvas, an account's own media on a post or a publication snapshot is deleted
 * - an asset younger than a week is deleted
 * - one workspace's sweep deletes another's: a file its own post names, which nothing in the swept workspace does
 * - a sweep takes only the first workspaces, or only 100 files of all of them together
 * - an orphan is kept: its row still answers, or its file is still served
 * - the sweep never runs from the daily maintenance (an old orphan survives a run a week on)
 * - cleanup runs more than once a week: the next day's run sweeps, or two runs at once both do
 * - a week passes without it: the run a week after the last does not sweep, or only a fixed weekday does
 *   (a failed sweep also puts the record back so the next daily run retries; no spec can make the sweep fail)
 * - the sweep wrongly claims a publication due far ahead, which the maintenance run's catch-up would at a time that
 *   is past it (the copy is scheduled a month out, beyond every run here)
 * - an image uploaded again after the sweep deleted its row is stored under the key the sweep is about to delete the file of
 *   (the sweep deletes the row, then the file; a re-upload in between would be left with a row and no file)
 */
import { readFileSync } from "node:fs"
import { Me, Post } from "../../packages/domain/src/api.ts"
import { localDb, connectFake, expect, freshUser, json, schedule, stateDir, test, unique, untilState, type APIRequestContext } from "../support.ts"
import { CLIP_MP4, LOCATION_PNG, uploadImage, uploadVideo } from "../fixtures.ts"
import { maintenance } from "../feed-fixtures.ts"

const FACTS = { width: 640, height: 360, durationMs: 3000 }
const DAY = 24 * 60 * 60_000

/** The daily maintenance run as if the clock read `time`: it sweeps when a week has passed since the last sweep. */
const sweep = (request: APIRequestContext, time: number) => maintenance(request, time)

/** Forgets when the instance last swept (other specs' maintenance runs count), so the next run is due. */
const forgetSweeps = () =>
  localDb().setSweep(null)

/** When the instance last swept, as maintenance_task records it; D1 holds it before the run answers. */
const lastSweep = (): number | null =>
  localDb().lastSweep()

/** What the dev log says sweeps removed from this workspace; the log trails the sweep by a moment. */
const sweepsLogged = (workspaceId: string) =>
  readFileSync(`${import.meta.dirname}/../${stateDir()}/dev.log`, "utf8").split("\n").flatMap((line) => (line.includes("orphan media sweep removed") && line.includes(workspaceId) ? [line.slice(line.indexOf("orphan media"))] : []))

const status = async (request: APIRequestContext, media: { id: string; url: string }) => ({
  row: (await request.get(`/v1/media/${media.id}`)).status(),
  file: (await request.get(media.url)).status(),
})

/** The run queues the sweeps, a few workspaces to a message. */
const untilSwept = (request: APIRequestContext, media: { id: string; url: string }) => expect.poll(() => status(request, media), { timeout: 60_000 }).toEqual({ row: 404, file: 404 })

test("the weekly sweep deletes week-old media nothing names and keeps the rest", async ({ request, browser, baseURL }) => {
  const { workspaceId } = await json(await request.get("/v1/me"), Me)
  const channel = await connectFake(request, unique("sweep"))
  // Videos are never deduplicated, so each upload is its own asset with its own R2 object.
  const orphan = await uploadVideo(request, CLIP_MP4, FACTS)
  const inMedia = await uploadVideo(request, CLIP_MP4, FACTS)
  const onCanvas = await uploadVideo(request, CLIP_MP4, FACTS)
  const inSnapshot = await uploadVideo(request, CLIP_MP4, FACTS)
  const inVariant = await uploadVideo(request, CLIP_MP4, FACTS)

  expect((await request.post("/v1/posts", { data: { body: "Attached", media: [{ assetId: inMedia.id, alt: "A clip" }] } })).ok()).toBe(true)
  // Only an account's own media names this one: no post media, canvas or snapshot does.
  const own = await request.post("/v1/posts", { data: { body: "Own media", variants: [{ channelId: channel.id, body: null, media: [{ assetId: inVariant.id, alt: "A clip" }] }] } })
  expect(own.ok(), await own.text()).toBe(true)
  expect((await request.post("/v1/posts", { data: { body: "Scratch", canvas: [{ assetId: onCanvas.id, x: 0, y: 0, w: 320, h: 180, z: 0 }] } })).ok()).toBe(true)
  // Published, then taken out of the post: only the publication's snapshot still names the file.
  const published = await json(await request.post("/v1/posts", { data: { body: "Went out", media: [{ assetId: inSnapshot.id, alt: "A clip" }] } }), Post)
  const { publications } = await schedule(request, published.id, [channel.id])
  await untilState(request, publications[0]!.id, ["published"])
  const removed = await request.patch(`/v1/posts/${published.id}`, { data: { body: "Went out", media: [], expectedRevision: published.revision } })
  expect(removed.ok(), await removed.text()).toBe(true)
  // A copy scheduled far ahead must still be scheduled after a sweep dated past its time.
  const pending = await schedule(request, (await (await request.post("/v1/posts", { data: { body: "Later" } })).json()).id, [channel.id], Date.now() + 30 * DAY)

  // Another workspace, with an orphan and a file its own draft names.
  const other = await freshUser(browser, baseURL)
  const otherOrphan = await uploadVideo(other.request, CLIP_MP4, FACTS)
  const otherUsed = await uploadVideo(other.request, CLIP_MP4, FACTS)
  expect((await other.request.post("/v1/posts", { data: { body: "Theirs", media: [{ assetId: otherUsed.id, alt: "A clip" }] } })).ok()).toBe(true)

  // Never swept before, so today's run is due: it sweeps, and the orphan is too young to go.
  forgetSweeps()
  const first = Date.now()
  await sweep(request, first)
  expect(lastSweep()).toBe(first)
  expect(await status(request, orphan)).toEqual({ row: 200, file: 200 })

  // A day later the orphan is still young and the sweep is weekly: the run does not sweep.
  await sweep(request, first + DAY)
  expect(lastSweep()).toBe(first)

  // Eight days on the orphan is old enough and a week has passed. Two runs at once sweep once.
  const second = first + 8 * DAY
  await Promise.all([sweep(request, second), sweep(request, second)])
  expect(lastSweep()).toBe(second)
  await untilSwept(request, orphan)
  await untilSwept(other.request, otherOrphan)
  await expect.poll(() => sweepsLogged(workspaceId)).toEqual([`orphan media sweep removed 1 assets of ${workspaceId}`])
  expect(await status(other.request, otherUsed)).toEqual({ row: 200, file: 200 })
  await other.context.close()

  // A minute short of a week after that, no sweep; at a week, the next one: no weekday decides it and no week goes without.
  await sweep(request, second + 7 * DAY - 60_000)
  expect(lastSweep()).toBe(second)
  const last = await uploadVideo(request, CLIP_MP4, FACTS)
  await sweep(request, second + 7 * DAY)
  expect(lastSweep()).toBe(second + 7 * DAY)
  await untilSwept(request, last)

  for (const kept of [inMedia, onCanvas, inSnapshot, inVariant]) expect(await status(request, kept)).toEqual({ row: 200, file: 200 })
  expect((await request.get(`/v1/publications/${pending.publications[0]!.id}`).then((r) => r.json())).state).toBe("scheduled")

  const runs = sweepsLogged(workspaceId)
  await test.info().attach("media-sweep.json", {
    body: JSON.stringify({ orphan: orphan.id, kept: [inMedia.id, onCanvas.id, inSnapshot.id, inVariant.id], statements: "1 DELETE … RETURNING, 1 R2 delete", runs }, null, 2),
    contentType: "application/json",
  })
})

const keyOf = (id: string): string | null =>
  localDb().assetKey(id)

test("an image uploaded again after the sweep removed it is stored under a new key", async ({ request, request: user }) => {
  // A new user's workspace has no earlier upload of these bytes to deduplicate against.

  try {
    const upload = () => uploadImage(user, LOCATION_PNG, "image/png")
    const first = await upload()
    const firstKey = keyOf(first.id)
    expect(firstKey).not.toBeNull()
    forgetSweeps()
    await sweep(request, Date.now() + 8 * DAY)
    await untilSwept(user, first)

    const again = await upload()
    expect(again.id).not.toBe(first.id)
    expect(keyOf(again.id)).not.toBe(firstKey)
    expect(await status(user, again)).toEqual({ row: 200, file: 200 })
  } finally {
  }
})
