/**
 * Publishing on time without the cron: each workspace's Durable Object alarm
 * wakes at its next deadline. These run on the real clock and never call
 * tick(), so nothing but the alarm can claim within a test.
 *
 * Failure modes guarded against:
 * - alarms never fire in the local runtime, or the alarm cannot tell its workspace, so nothing publishes on time
 * - a post moved earlier keeps the old alarm and goes out late
 * - a cancelled post still publishes when its old alarm fires
 * - the second due time in a workspace is never armed after the first is claimed
 * - an alarm and a cron run at the same moment publish a post twice
 * - a publisher retry (rate limit) is never armed, so it waits for the next cron run
 */
import { Post } from "../../packages/domain/src/api.ts"
import { expect, test, type APIRequestContext } from "../support.ts"
import { attachReceipts, connectFake, createPost, fakeFor, fakePosts, json, later, publication, receiptsFor, schedule, tick, unique, untilState } from "../support.ts"

/** Seconds from now, as a due time. */
const inSeconds = (seconds: number) => Date.now() + seconds * 1000

/** When the fake network recorded each post for this handle. */
const publishedAt = (handle: string) => receiptsFor([handle]).filter((r) => r.path === "/posts" && r.status === 200).map((r) => r.receivedAt)

const setup = async (request: APIRequestContext, prefix: string) => {
  const handle = unique(prefix)
  const channel = await connectFake(request, handle)

  return { handle, channel }
}

test("a scheduled post publishes at its time, once", async ({ request }) => {
  const { handle, channel } = await setup(request, "alarm-due")
  const post = await createPost(request, "Due in five seconds")
  const due = inSeconds(5)
  const { publications } = await schedule(request, post.id, [channel.id], due)
  const done = await untilState(request, publications[0]!.id, ["published"], 20_000)
  expect(done.attemptCount).toBe(1)
  const times = publishedAt(handle)
  expect(times).toHaveLength(1)
  expect(times[0]! - due).toBeGreaterThanOrEqual(0)
  expect(times[0]! - due).toBeLessThan(5_000)
  await attachReceipts(handle)
})

test("moving a post earlier re-arms the alarm, and cancelling one keeps it from publishing", async ({ request }) => {
  const { handle, channel } = await setup(request, "alarm-move")
  const body = "Scheduled for later, then moved to a few seconds from now"
  const created = await request.post("/v1/posts", { data: { body, schedule: { channelIds: [channel.id], dueAt: later() } } })
  expect(created.ok(), await created.text()).toBe(true)
  const { id, revision } = await json(created, Post)
  const moved = await request.patch(`/v1/posts/${id}`, { data: { body, expectedRevision: revision, schedule: { channelIds: [channel.id], dueAt: inSeconds(4) } } })
  expect(moved.ok(), await moved.text()).toBe(true)
  const target = (await json(moved, Post)).publications.find((p) => p.state === "scheduled")!
  await untilState(request, target.id, ["published"], 20_000)

  const cancelled = await createPost(request, "Scheduled, then cancelled")
  const { publications } = await schedule(request, cancelled.id, [channel.id], inSeconds(3))
  expect((await request.post(`/v1/posts/${cancelled.id}/cancel`)).ok()).toBe(true)
  // Negative: the cancelled post was due 3 s after scheduling; 6 s outlasts that, so a publish would have landed.
  await new Promise((resolve) => setTimeout(resolve, 6_000))
  expect((await publication(request, publications[0]!.id)).state).toBe("cancelled")
  expect(await fakePosts(request, handle)).toHaveLength(1)
})

test("two due times in one workspace both publish, neither early", async ({ request }) => {
  const [a, b] = [await setup(request, "alarm-first"), await setup(request, "alarm-second")]
  const [first, second] = [await createPost(request, "First due"), await createPost(request, "Second due")]
  const [firstDue, secondDue] = [inSeconds(3), inSeconds(7)]
  const one = (await schedule(request, first.id, [a.channel.id], firstDue)).publications[0]!.id
  const two = (await schedule(request, second.id, [b.channel.id], secondDue)).publications[0]!.id
  await untilState(request, one, ["published"], 20_000)
  await untilState(request, two, ["published"], 20_000)
  expect(publishedAt(a.handle)[0]!).toBeGreaterThanOrEqual(firstDue)
  expect(publishedAt(b.handle)[0]!).toBeGreaterThanOrEqual(secondDue)
})

test("an alarm and a cron run at the same moment publish once", async ({ request }) => {
  const { handle, channel } = await setup(request, "alarm-race")
  const post = await createPost(request, "Claimed by whoever is first")
  const due = inSeconds(3)
  const { publications } = await schedule(request, post.id, [channel.id], due)
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, due - Date.now())))
  await tick(request, due)
  const done = await untilState(request, publications[0]!.id, ["published"], 20_000)
  expect(done.attemptCount).toBe(1)
  expect(await fakePosts(request, handle)).toHaveLength(1)
})

test("a rate-limited publish retries at the reset time without the cron", async ({ request }) => {
  const { handle, channel } = await setup(request, "alarm-retry")
  await fakeFor(request, handle, { publish: "rate-limit", retryInMs: 4_000 })
  const post = await createPost(request, "Retried after a rate limit")
  const { publications } = await schedule(request, post.id, [channel.id])
  const limited = await untilState(request, publications[0]!.id, ["scheduled"])
  expect(limited.attemptCount).toBe(1)
  await fakeFor(request, handle, { publish: "ok" })
  const done = await untilState(request, publications[0]!.id, ["published"], 20_000)
  expect(done.attemptCount).toBe(2)
  expect(await fakePosts(request, handle)).toHaveLength(1)
  // At the reset time, not whenever the next cron run comes.
  expect(publishedAt(handle)[0]! - limited.dueAt).toBeLessThan(5_000)
})
