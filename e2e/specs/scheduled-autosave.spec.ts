/**
 * Saving a post that has scheduled copies (the composer autosaves) changes a
 * channel's copy only when what that copy publishes changed, and keeps its id either way.
 *
 * Failure modes guarded against:
 * - a save that changes nothing a copy publishes (canvas, chosen channels, another channel's text) touches the copy: new id, new snapshot, alarm re-armed
 * - a save that changes a copy's text, media or alt leaves the old snapshot scheduled, so the old text publishes
 * - a kept copy drops out of the post (its revision is not moved with the post), so the owner can no longer see or cancel it
 * - a kept copy changes its due time
 * - a channel that needs reconnecting makes every save of the post fail 422, though the save does not touch that channel's copy
 * - a channel that needs reconnecting accepts a change to its own copy, which could never be planned
 */
import { Channel, Media, Post, type UpdatePostInput } from "../../packages/domain/src/api.ts"
import { connectFake, expect, fakeFor, json, later, localDb, test, unique, type APIRequestContext } from "../support.ts"
import { CLIP_MP4, LOCATION_PNG, uploadVideo } from "../fixtures.ts"

const copies = (post: Post) => new Map(post.publications.filter((p) => p.state === "scheduled").map((p) => [p.handle, p]))

const save = async (request: APIRequestContext, post: Post, data: Partial<typeof UpdatePostInput.Type>) => {
  const response = await request.patch(`/v1/posts/${post.id}`, { data: { expectedRevision: post.revision, ...data } })

  return { response, post: response.ok() ? await json(response, Post) : post }
}

test("a save changes only the copies whose published content changed", async ({ request }) => {
  const [a, b] = [unique("auto-a"), unique("auto-b")]
  const [channelA, channelB] = await Promise.all([connectFake(request, a), connectFake(request, b)])
  const due = later(180)
  const scratch = await uploadVideo(request, CLIP_MP4, { width: 640, height: 360, durationMs: 3000 })
  const variants = [{ channelId: channelB.id, body: "B text" }]
  const first = await json(await request.post("/v1/posts", { data: { body: "Shared text", variants, schedule: { channelIds: [channelA.id, channelB.id], dueAt: due } } }), Post)
  const initial = copies(first)
  expect([...initial.keys()].sort()).toEqual([a, b].sort())

  // Canvas, chosen channels and a save of the same content change nothing a copy publishes.
  const sameContent = await save(request, first, {
    body: "Shared text", variants, channelIds: [channelA.id, channelB.id], canvas: [{ assetId: scratch.id, x: 0, y: 0, w: 320, h: 180, z: 0 }],
  })

  expect(sameContent.response.status(), await sameContent.response.text()).toBe(200)
  const kept = copies(sameContent.post)
  expect(kept.get(a)!.id).toBe(initial.get(a)!.id)
  expect(kept.get(b)!.id).toBe(initial.get(b)!.id)
  expect([...kept.values()].map((p) => p.dueAt)).toEqual([due, due])
  expect(sameContent.post.revision).toBe(first.revision + 1)

  // Another channel's own text is none of this copy's business.
  const bEdited = await save(request, sameContent.post, { body: "Shared text", variants: [{ channelId: channelB.id, body: "B text, edited" }] })
  expect(bEdited.response.status(), await bEdited.response.text()).toBe(200)
  const afterB = copies(bEdited.post)
  expect(afterB.get(a)!.id).toBe(initial.get(a)!.id)
  expect(afterB.get(b)!.id).toBe(initial.get(b)!.id)
  expect(afterB.get(b)!.text).toBe("B text, edited")
  expect(afterB.get(b)!.dueAt).toBe(due)

  // The shared text reaches only the channel without its own.
  const bodyEdited = await save(request, bEdited.post, { body: "Shared text, edited", variants: [{ channelId: channelB.id, body: "B text, edited" }] })
  const afterBody = copies(bodyEdited.post)
  expect(afterBody.get(a)!.id).toBe(afterB.get(a)!.id)
  expect(afterBody.get(a)!.text).toBe("Shared text, edited")
  expect(afterBody.get(b)!.id).toBe(afterB.get(b)!.id)
  expect(afterBody.get(b)!.text).toBe("B text, edited")

  // Media (or its alt text) changes what every copy publishes.
  const image = await json(await request.post("/v1/media", { data: LOCATION_PNG, headers: { "content-type": "image/png" } }), Media)
  const withImage = await save(request, bodyEdited.post, { body: "Shared text, edited", variants: [{ channelId: channelB.id, body: "B text, edited" }], media: [{ assetId: image.id, alt: "A picture" }] })
  expect(withImage.response.status(), await withImage.response.text()).toBe(200)
  const afterImage = copies(withImage.post)
  expect([...afterImage.values()].map((p) => p.media?.id)).toEqual([image.id, image.id])

  const withAlt = await save(request, withImage.post, { body: "Shared text, edited", variants: [{ channelId: channelB.id, body: "B text, edited" }], media: [{ assetId: image.id, alt: "A different alt" }] })
  const afterAlt = copies(withAlt.post)
  const alts = localDb().sql<{ alt: string }>(`SELECT json_extract(snapshot_json, '$.images[0].alt') AS alt FROM publication WHERE post_id = '${first.id}'`)
  expect(alts.map((row) => row.alt)).toEqual(["A different alt", "A different alt"])

  // The first two copies throughout.
  for (const [handle, copy] of initial) expect([afterImage.get(handle)!.id, afterAlt.get(handle)!.id]).toEqual([copy.id, copy.id])

  // The scheduled copies are the post's current ones, and none was left behind in another state.
  expect(withAlt.post.publications.map((p) => p.state)).toEqual(["scheduled", "scheduled"])
})

test("a channel that needs reconnecting does not block a save that leaves its copy alone", async ({ request }) => {
  const [a, b] = [unique("reconnect-a"), unique("reconnect-b")]
  const [channelA, channelB] = await Promise.all([connectFake(request, a), connectFake(request, b)])
  const variants = [{ channelId: channelB.id, body: "B text" }]
  const first = await json(await request.post("/v1/posts", { data: { body: "Shared text", variants, schedule: { channelIds: [channelA.id, channelB.id], dueAt: later(180) } } }), Post)
  const initial = copies(first)

  await fakeFor(request, b, { publish: "unauthorized" })
  expect((await json(await request.post(`/v1/channels/${channelB.id}/check`), Channel)).status).toBe("needs_reconnect")

  try {
    const aEdited = await save(request, first, { body: "Shared text, edited", variants })
    expect(aEdited.response.status(), await aEdited.response.text()).toBe(200)
    const afterA = copies(aEdited.post)
    expect(afterA.get(a)).toMatchObject({ id: initial.get(a)!.id, text: "Shared text, edited" })
    expect(afterA.get(b)!.id).toBe(initial.get(b)!.id)

    // Its own text cannot be replanned while the channel cannot publish.
    const bEdited = await save(request, aEdited.post, { body: "Shared text, edited", variants: [{ channelId: channelB.id, body: "B text, edited" }] })
    expect(bEdited.response.status()).toBe(422)
    expect(await bEdited.response.json()).toMatchObject({ problems: { [channelB.id]: [expect.stringContaining("needs reconnecting")] } })
  } finally {
    await fakeFor(request, b, { publish: "ok" })
  }
})
