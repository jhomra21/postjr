/**
 * A schedule validates asynchronously (here: the model writing alt text takes
 * seconds) and must not publish a revision a save replaced meanwhile.
 *
 * Failure modes guarded against:
 * - the schedule read revision N, a save committed N+1, and the schedule still inserts its copy: the network gets N's text
 * - that copy belongs to a revision the post no longer shows, so the owner cannot see or cancel what is about to publish
 * - the losing schedule answers 200, so the client believes the new text is scheduled
 * - the loser leaves the post unschedulable: a retry after reloading must publish the new text
 */
import { Media, Post } from "../../packages/domain/src/api.ts"
import { readFileSync } from "node:fs"
import { connectFake, expect, FAKE, fakePosts, freshUser, json, test, unique } from "../support.ts"

const PNG = readFileSync(new URL("../fixtures/location.png", import.meta.url))

test("a schedule that loses a race to a save answers 409 and never publishes the old text", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  const handle = unique("race")

  try {
    const channel = await connectFake(request, handle)
    const uploaded = await request.post("/v1/media", { data: PNG, headers: { "content-type": "image/png" } })
    const image = await json(uploaded, Media)
    // The draft has no alt text, so scheduling it waits for the model: the window the save lands in.
    const draft = await json(await request.post("/v1/posts", { data: { body: "Original text", media: [{ assetId: image.id }] } }), Post)
    expect(draft.media).toEqual([{ assetId: image.id, alt: "" }])
    await request.post(`${FAKE()}/__mode`, { data: { describeDelayMs: 3000 } })

    try {
      const racing = request.post(`/v1/posts/${draft.id}/schedule`, { data: { channelIds: [channel.id] } })
      await new Promise((resolve) => setTimeout(resolve, 800))

      const saved = await request.patch(`/v1/posts/${draft.id}`, { data: { body: "Edited text", media: [{ assetId: image.id }], expectedRevision: draft.revision } })
      expect(saved.status(), await saved.text()).toBe(200)
      const edited = await json(saved, Post)
      expect(edited.revision).toBe(draft.revision + 1)

      const lost = await racing
      expect(lost.status(), await lost.text()).toBe(409)
      expect((await json(await request.get(`/v1/posts/${draft.id}`), Post)).publications).toEqual([])
    } finally {
      await request.post(`${FAKE()}/__mode`, { data: { describeDelayMs: 0 } })
    }

    // Nothing reached the network, and a schedule made from the reloaded post publishes the new text.
    expect(await fakePosts(request, handle)).toEqual([])
    const again = await request.post(`/v1/posts/${draft.id}/schedule`, { data: { channelIds: [channel.id] } })
    expect(again.status(), await again.text()).toBe(200)
    await expect.poll(async () => (await fakePosts(request, handle)).map((p) => p.text)).toEqual(["Edited text"])
  } finally {
    await context.close()
  }
})
