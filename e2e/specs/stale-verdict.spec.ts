/**
 * A publish or delete that the network refused with Unauthorized judges the
 * credentials it used. Its verdict may arrive after the owner reconnected the
 * channel, and must not mark the new credentials as broken.
 *
 * Failure modes guarded against:
 * - a publish that was refused on the old credentials marks the reconnected channel as needing a reconnect
 * - a delete that was refused on the old credentials does the same
 * - the fence hides the failure itself: the publication or deletion must still record that the network refused it
 * - the reconnect is lost: the channel keeps its id and its status after the old call answers
 */
import { Channel } from "../../packages/domain/src/api.ts"
import { Schema } from "effect"
import { connectFake, createPost, expect, fakeFor, json, publication, schedule, test, unique, untilState, type APIRequestContext } from "../support.ts"

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const statusOf = async (request: APIRequestContext, id: string) =>
  (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.id === id)?.status

test("a publish refused on old credentials does not mark a reconnected channel", async ({ request }) => {
  const handle = unique("verdict-publish")
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, { publish: "unauthorized", delayMs: 2500 })
  const { publications } = await schedule(request, (await createPost(request, `Refused ${handle}`)).id, [channel.id])
  const id = publications[0]!.id
  await expect.poll(async () => (await publication(request, id)).state).toBe("publishing")
  await pause(500)
  // The network answers well again, and the owner connects the account again while the old call waits.
  await fakeFor(request, handle, {})
  expect(await connectFake(request, handle)).toMatchObject({ id: channel.id, status: "active" })

  const failed = await untilState(request, id, ["failed"])
  expect(failed.errorCode).toBe("unauthorized")
  await pause(500)
  expect(await statusOf(request, channel.id)).toBe("active")
})

test("a delete refused on old credentials does not mark a reconnected channel", async ({ request }) => {
  const handle = unique("verdict-delete")
  const channel = await connectFake(request, handle)
  const { publications } = await schedule(request, (await createPost(request, `Delete ${handle}`)).id, [channel.id])
  const id = publications[0]!.id
  await untilState(request, id, ["published"])
  // Under the 6 s provider timeout; the queue may take a moment to hand over the delete, so the old call is held long.
  await fakeFor(request, handle, { publish: "unauthorized", delayMs: 5000 })
  expect((await request.post(`/v1/publications/${id}/delete`)).ok()).toBe(true)
  await pause(2500)
  await fakeFor(request, handle, {})
  expect(await connectFake(request, handle)).toMatchObject({ id: channel.id, status: "active" })

  await expect.poll(async () => (await publication(request, id)).deletion, { timeout: 20_000 }).toBe("failed")
  await pause(500)
  expect(await statusOf(request, channel.id)).toBe("active")
})
