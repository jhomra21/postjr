/**
 * A save validates asynchronously (here: the model writing alt text takes
 * seconds) after it read the post's scheduled copies. The publisher claims and
 * publishes a copy meanwhile; the save must not commit over that.
 *
 * Failure modes guarded against:
 * - the save replans a copy that was claimed, published or failed since it read it, so a new scheduled copy publishes the same post to the channel again
 * - the losing save answers 200, so its client believes the edit took
 * - the post is left inconsistent: a published copy lost from the post, or a stray scheduled copy
 * - the save that lost cannot be retried from the reloaded post (on 409 the web composer stops autosaving and asks for a reload)
 */
import { Media, Post } from "../../packages/domain/src/api.ts"
import { readFileSync } from "node:fs"
import { connectFake, expect, FAKE, fakePosts, freshUser, json, later, schedule, test, tick, unique, untilState, type APIRequestContext } from "../support.ts"

const PNG = readFileSync(new URL("../fixtures/location.png", import.meta.url))
const JPG = readFileSync(new URL("../fixtures/square.jpg", import.meta.url))

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const upload = async (request: APIRequestContext, data: Buffer, type: string) => json(await request.post("/v1/media", { data, headers: { "content-type": type } }), Media)

const slowModel = (request: APIRequestContext, describeDelayMs: number) => request.post(`${FAKE()}/__mode`, { data: { describeDelayMs } })

test("a save that waits for the model loses to a copy that published meanwhile", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)

  try {
    const handle = unique("save-publish")
    const channel = await connectFake(request, handle)
    const [first, second] = [await upload(request, PNG, "image/png"), await upload(request, JPG, "image/jpeg")]
    const draft = await json(await request.post("/v1/posts", { data: { body: "Original text", media: [{ assetId: first.id, alt: "The first image" }] } }), Post)
    const scheduled = await schedule(request, draft.id, [channel.id], later())
    const copy = scheduled.publications[0]!
    await slowModel(request, 3000)
    let lost

    try {
      // A scheduled copy exists, so the save replans it and needs alt text for the new image: the model is asked.
      const racing = request.patch(`/v1/posts/${draft.id}`, { data: { body: "Edited text", media: [{ assetId: second.id }], expectedRevision: draft.revision } })
      await pause(800)
      await tick(request, later(180))
      await untilState(request, copy.id, ["published"])
      lost = await racing
    } finally {
      await slowModel(request, 0)
    }

    expect(lost.status(), await lost.text()).toBe(409)
    // Later runs would claim a replanned copy.
    await tick(request, later(240))
    await pause(1500)
    expect(await fakePosts(request, handle)).toHaveLength(1)
    const shown = await json(await request.get(`/v1/posts/${draft.id}`), Post)
    expect(shown.publications.map((p) => [p.id, p.state])).toEqual([[copy.id, "published"]])
    expect(shown.body).toBe("Original text")
  } finally {
    await context.close()
  }
})
