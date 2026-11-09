/**
 * Every change to a post (save, schedule, cancel) validates asynchronously
 * (here: the model writing alt text takes seconds), so it must commit only if
 * no other change committed meanwhile.
 *
 * Failure modes guarded against:
 * - a save reads the post, a schedule commits a copy of the old content without moving the revision, and the save still passes its revision check: the old copy stays scheduled, invisible in the post
 * - a schedule that started before a cancel commits after it: the owner cancelled and the post is scheduled anyway
 * - the losing change answers 200, so its client believes the change took
 * - the loser leaves the post stuck: a retry from the reloaded post must work
 */
import { Media, Post } from "../../packages/domain/src/api.ts"
import { readFileSync } from "node:fs"
import { connectFake, expect, FAKE, freshUser, json, later, test, unique, type APIRequestContext } from "../support.ts"

const PNG = readFileSync(new URL("../fixtures/location.png", import.meta.url))
const JPG = readFileSync(new URL("../fixtures/square.jpg", import.meta.url))

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const upload = async (request: APIRequestContext, data: Buffer, type: string) => {
  const response = await request.post("/v1/media", { data, headers: { "content-type": type } })

  return json(response, Media)
}

const slowModel = (request: APIRequestContext, describeDelayMs: number) => request.post(`${FAKE()}/__mode`, { data: { describeDelayMs } })

test("a save that waits for the model loses to a schedule that committed meanwhile", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)

  try {
    const [a, b] = [await connectFake(request, unique("fence-a")), await connectFake(request, unique("fence-b"))]
    const [first, second] = [await upload(request, PNG, "image/png"), await upload(request, JPG, "image/jpeg")]
    const draft = await json(await request.post("/v1/posts", { data: { body: "Original text", media: [{ assetId: first.id, alt: "The first image" }] } }), Post)
    const onA = await request.post(`/v1/posts/${draft.id}/schedule`, { data: { channelIds: [a.id], dueAt: later() } })
    expect(onA.status(), await onA.text()).toBe(200)
    await slowModel(request, 3000)

    try {
      // A scheduled copy exists, so the save replans it and needs alt text for the new image: the model is asked.
      const racing = request.patch(`/v1/posts/${draft.id}`, { data: { body: "Edited text", media: [{ assetId: second.id }], expectedRevision: draft.revision } })
      await pause(800)
      const onB = await request.post(`/v1/posts/${draft.id}/schedule`, { data: { channelIds: [b.id], dueAt: later() } })
      expect(onB.status(), await onB.text()).toBe(200)

      const lost = await racing
      expect(lost.status(), await lost.text()).toBe(409)
    } finally {
      await slowModel(request, 0)
    }

    // Both copies stay visible, so the owner can see and cancel everything that will publish.
    const shown = await json(await request.get(`/v1/posts/${draft.id}`), Post)
    expect(shown.publications.map((p) => p.channelId).sort()).toEqual([a.id, b.id].sort())
    expect(shown.body).toBe("Original text")
    const again = await request.patch(`/v1/posts/${draft.id}`, { data: { body: "Edited text", media: [{ assetId: second.id }], expectedRevision: shown.revision } })
    expect(again.status(), await again.text()).toBe(200)
  } finally {
    await context.close()
  }
})

test("a schedule that waits for the model loses to a cancel that committed meanwhile", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)

  try {
    const channel = await connectFake(request, unique("fence-cancel"))
    const image = await upload(request, JPG, "image/jpeg")
    const draft = await json(await request.post("/v1/posts", { data: { body: "Cancelled text", media: [{ assetId: image.id }] } }), Post)
    await slowModel(request, 3000)

    try {
      const racing = request.post(`/v1/posts/${draft.id}/schedule`, { data: { channelIds: [channel.id], dueAt: later() } })
      await pause(800)
      const cancelled = await request.post(`/v1/posts/${draft.id}/cancel`)
      expect(cancelled.status(), await cancelled.text()).toBe(200)

      const lost = await racing
      expect(lost.status(), await lost.text()).toBe(409)
    } finally {
      await slowModel(request, 0)
    }

    expect((await json(await request.get(`/v1/posts/${draft.id}`), Post)).publications).toEqual([])
    const again = await request.post(`/v1/posts/${draft.id}/schedule`, { data: { channelIds: [channel.id], dueAt: later() } })
    expect(again.status(), await again.text()).toBe(200)
  } finally {
    await context.close()
  }
})
