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
import { connectFake, describeArrived, expect, fakePosts, freshUser, holdDescribe, json, releaseDescribe, test, unique } from "../support.ts"

const PNG = readFileSync(new URL("../fixtures/location.png", import.meta.url))

test("a schedule that loses a race to a save answers 409 and never publishes the old text", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  const handle = unique("race")

  try {
    const channel = await connectFake(request, handle)
    const uploaded = await request.post("/v1/media", { data: PNG, headers: { "content-type": "image/png" } })
    const image = await json(uploaded, Media)
    // The image has no alt text the owner wrote, so scheduling waits for the model: the window the save lands in.
    const draft = await json(await request.post("/v1/posts", { data: { body: "Original text", media: [{ assetId: image.id }] } }), Post)
    const hold = unique("hold")
    await holdDescribe(request, hold)

    try {
      const racing = request.post(`/v1/posts/${draft.id}/schedule`, { data: { channelIds: [channel.id] } })
      await describeArrived(request, hold)

      const saved = await request.patch(`/v1/posts/${draft.id}`, { data: { body: "Edited text", media: [{ assetId: image.id }], expectedRevision: draft.revision } })
      expect(saved.status(), await saved.text()).toBe(200)
      const edited = await json(saved, Post)
      expect(edited.revision).toBe(draft.revision + 1)

      await releaseDescribe(request, hold)
      const lost = await racing
      const lostBody = await lost.text()
      expect(lost.status(), lostBody).toBe(409)
      // Released well inside the Worker's provider timeout, so this is the revision check, not a timeout.
      expect(lostBody).not.toMatch(/timeout|timed out/i)
      expect((await json(await request.get(`/v1/posts/${draft.id}`), Post)).publications).toEqual([])
    } finally {
      await releaseDescribe(request, hold)
      await holdDescribe(request, "")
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
