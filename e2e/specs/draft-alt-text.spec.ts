/**
 * A draft save stores media as sent and calls no model; only a save that
 * publishes (or replans what is scheduled) needs alt text.
 *
 * Failure modes guarded against:
 * - an autosave of an image without alt text calls the image model, so each keystroke costs a model call
 * - a failing model refuses a draft save with 422, so the draft cannot be kept
 * - a video, which has no frame to describe on the server, can never be saved as a draft
 * - a draft save writes made-up alt text the owner never saw
 * - scheduling stops requiring alt text: a post goes out with no description, or a model error is swallowed
 */
import { Media, Post } from "../../packages/domain/src/api.ts"
import { readFileSync } from "node:fs"
import { Schema } from "effect"
import { connectFake, expect, FAKE, fakePosts, freshUser, json, schedule, test, unique, type APIRequestContext } from "../support.ts"

const PNG = readFileSync(new URL("../fixtures/location.png", import.meta.url))
const CLIP = readFileSync(new URL("../fixtures/clip.mp4", import.meta.url))
const VIDEO = { "content-type": "video/mp4", "x-media-width": "640", "x-media-height": "360", "x-media-duration-ms": "3000" }
const DESCRIBED = "A fake description of the image."

const modelCalls = async (request: APIRequestContext) =>
  (await json(await request.get(`${FAKE()}/__descriptions`), Schema.Struct({ descriptions: Schema.Array(Schema.Unknown) }))).descriptions.length

const upload = async (request: APIRequestContext, data: Buffer, headers: Record<string, string>) => {
  const response = await request.post("/v1/media", { data, headers })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Media)
}

// A new user has a workspace of its own, so the image has no stored description from another test.
test("a draft with an image and no alt text saves and autosaves without the model", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)

  try {
    const image = await upload(request, PNG, { "content-type": "image/png" })
    const before = await modelCalls(request)
    const created = await request.post("/v1/posts", { data: { body: "Draft", media: [{ assetId: image.id, alt: "" }] } })
    expect(created.status(), await created.text()).toBe(200)
    const post = await json(created, Post)
    expect(post.media).toEqual([{ assetId: image.id, alt: "" }])

    const saved = await request.patch(`/v1/posts/${post.id}`, { data: { body: "Draft, edited", media: [{ assetId: image.id }], expectedRevision: post.revision } })
    expect(saved.status(), await saved.text()).toBe(200)
    expect((await json(saved, Post)).media).toEqual([{ assetId: image.id, alt: "" }])
    expect(await modelCalls(request)).toBe(before)
  } finally {
    await context.close()
  }
})

test("a failing model does not refuse a draft, and a video draft saves without a frame", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  await request.post(`${FAKE()}/__mode`, { data: { describe: "error" } })

  try {
    const image = await upload(request, PNG, { "content-type": "image/png" })
    const video = await upload(request, CLIP, VIDEO)
    const response = await request.post("/v1/posts", { data: { body: "Draft", media: [{ assetId: image.id }] } })
    expect(response.status(), await response.text()).toBe(200)
    const withVideo = await request.post("/v1/posts", { data: { body: "Video draft", media: [{ assetId: video.id }] } })
    expect(withVideo.status(), await withVideo.text()).toBe(200)
    expect((await json(withVideo, Post)).media).toEqual([{ assetId: video.id, alt: "" }])
  } finally {
    await request.post(`${FAKE()}/__mode`, { data: { describe: "ok" } })
    await context.close()
  }
})

test("scheduling still describes missing alt text, and still refuses when the model fails", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  const handle = unique("alt-schedule")

  try {
    const channel = await connectFake(request, handle)
    const image = await upload(request, PNG, { "content-type": "image/png" })
    const draft = await json(await request.post("/v1/posts", { data: { body: "Needs a description", media: [{ assetId: image.id }] } }), Post)
    await request.post(`${FAKE()}/__mode`, { data: { describe: "error" } })

    const refused = await request.post(`/v1/posts/${draft.id}/schedule`, { data: { channelIds: [channel.id] } })
    expect(refused.status()).toBe(422)
    expect(await refused.json()).toMatchObject({ message: "Every image and video needs alt text." })
    const refusedCreate = await request.post("/v1/posts", { data: { body: "Create and schedule", media: [{ assetId: image.id }], schedule: { channelIds: [channel.id] } } })
    expect(refusedCreate.status()).toBe(422)

    const refusedSave = await request.patch(`/v1/posts/${draft.id}`, {
      data: { body: "Save and schedule", media: [{ assetId: image.id }], expectedRevision: draft.revision, schedule: { channelIds: [channel.id] } },
    })

    expect(refusedSave.status()).toBe(422)
    expect(await fakePosts(request, handle)).toEqual([])

    await request.post(`${FAKE()}/__mode`, { data: { describe: "ok" } })
    const before = await modelCalls(request)
    const { publications, media } = await schedule(request, draft.id, [channel.id])
    expect(publications).toHaveLength(1)
    // The post shows the alt text it publishes with.
    expect(media).toEqual([{ assetId: image.id, alt: DESCRIBED }])
    expect(await modelCalls(request)).toBe(before + 1)
    await expect.poll(async () => (await fakePosts(request, handle))[0]?.images[0]?.alt).toBe(DESCRIBED)
  } finally {
    await request.post(`${FAKE()}/__mode`, { data: { describe: "ok" } })
    await context.close()
  }
})
