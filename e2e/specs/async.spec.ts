/**
 * Networks that finish later (Meta containers, Mastodon media processing).
 * Failure modes covered:
 * - a worker is held open while the network processes
 * - a duplicate check (the cron sweep re-sending one) publishes twice
 * - a processing error or a network that never finishes leaves the post stuck
 * - the give-up time is judged by the clock of the run that sends the check, so a run that moves the clock (tick) gives up at once;
 *   a check sent before the give-up time must still park again, not fail early
 */
import { expect, test } from "../support.ts"
import { connectFake, createPost, fake, fakeFor, fakePosts, publication, receiptsFor, schedule, tick, unique, untilState } from "../support.ts"

test.afterEach(async ({ request }) => fake(request, "ok"))

const start = async (request: Parameters<typeof connectFake>[0], label: string, behavior: Parameters<typeof fakeFor>[2]) => {
  const handle = unique(label)
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, behavior)
  const post = await createPost(request, `${label} post`)
  const { publications } = await schedule(request, post.id, [channel.id])

  return { handle, id: publications[0]!.id }
}

test("a post the network processes first is parked, then published once", async ({ request }) => {
  const { handle, id } = await start(request, "container", { processMs: 4000 })
  await untilState(request, id, ["processing"])
  const done = await untilState(request, id, ["published"])
  expect(done.attempts).toHaveLength(1)
  expect(await fakePosts(request, handle)).toHaveLength(1)
  expect(receiptsFor([handle]).map((r) => r.status)).toEqual([202, 200])
})

test("a check sent twice publishes once", async ({ request }) => {
  const { handle, id } = await start(request, "dupcheck", { processMs: 3000 })
  await untilState(request, id, ["processing"])
  // The queue delivers the check a second time. A cron run could not stand in: the clock it moves to is past the give-up time.
  expect((await request.post("/v1/__test/check", { data: { publicationId: id } })).ok()).toBe(true)
  await untilState(request, id, ["published"])
  expect(await fakePosts(request, handle)).toHaveLength(1)
})

test("a processing error fails the publication with the network's reason", async ({ request }) => {
  const { id } = await start(request, "procerr", { processMs: 1000, processResult: "error" })
  const failed = await untilState(request, id, ["failed"])
  expect(failed.errorCode).toBe("processing_failed")
})

test("a network that never finishes processing is given up on", async ({ request }) => {
  const { handle, id } = await start(request, "forever", { processMs: 10 * 60_000 })
  await untilState(request, id, ["processing"])
  // The fake adapter gives up one minute after the container was created: a run two minutes on finds the check overdue and past that.
  await tick(request, Date.now() + 2 * 60_000)
  const failed = await untilState(request, id, ["failed"])
  expect(failed.errorCode).toBe("processing_timeout")
  expect(await fakePosts(request, handle)).toHaveLength(0)
  expect((await publication(request, id)).attempts[0]?.outcome).toBe("rejected")
})

test("disconnecting a channel stops its parked work, and reconnecting does not publish it", async ({ request }) => {
  const handle = unique("disc")
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, { processMs: 5000 })
  const post = await createPost(request, "Disconnect while processing")
  const { publications } = await schedule(request, post.id, [channel.id])
  const id = publications[0]!.id
  await untilState(request, id, ["processing"])
  expect((await request.delete(`/v1/channels/${channel.id}`)).ok()).toBe(true)
  const failed = await untilState(request, id, ["failed"])
  expect(failed.errorCode).toBe("channel_disconnected")
  await connectFake(request, handle)
  // Negative: the parked publish takes 5 s to finish (processMs); 7 s outlasts that, so a stale publish would have landed.
  await new Promise((r) => setTimeout(r, 7000))
  expect((await publication(request, id)).state).toBe("failed")
  expect(await fakePosts(request, handle)).toHaveLength(0)
})
