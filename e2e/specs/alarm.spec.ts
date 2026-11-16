/**
 * Publishing on time without the cron: each workspace's Durable Object alarm wakes at its next deadline. These never call
 * tick() for the alarm's own work, so nothing but the alarm can claim; the clock is moved with fireAlarm (support.ts), which
 * runs the alarm's work as if the clock read a time, instead of waiting for the real alarm to reach it.
 *
 * Failure modes guarded against:
 * - the alarm is not armed at the post's time (armedAlarm is read before every move), so on a real clock nothing publishes on time
 * - a run just before the due time publishes early
 * - a post moved earlier keeps the old alarm and goes out late
 * - a cancelled post still publishes when its old alarm fires
 * - the second due time in a workspace is never armed after the first is claimed
 * - an alarm and a cron run at the same moment publish a post twice
 * - a publisher retry (rate limit) is never armed, so it waits for the next cron run
 * - the moved clock leaks into another test: it is one run in this workspace, and the posts other tests left far ahead stay not due
 */
import { Post } from "../../packages/domain/src/api.ts"
import { expect, test, type APIRequestContext } from "../support.ts"
import { armedAlarm, attachReceipts, connectFake, createPost, fakeFor, fakePosts, fireAlarm, json, later, publication, receiptsFor, schedule, tick, unique, untilState } from "../support.ts"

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
  expect(await armedAlarm(request)).toBeLessThanOrEqual(due)

  // A second before its time nothing goes out.
  await fireAlarm(request, due - 1000)
  expect((await publication(request, publications[0]!.id)).state).toBe("scheduled")
  expect(await fakePosts(request, handle)).toHaveLength(0)

  await fireAlarm(request, due)
  const done = await untilState(request, publications[0]!.id, ["published"])
  expect(done.attemptCount).toBe(1)
  expect(publishedAt(handle)).toHaveLength(1)
  await attachReceipts(handle)
})

test("moving a post earlier re-arms the alarm, and cancelling one keeps it from publishing", async ({ request }) => {
  const { handle, channel } = await setup(request, "alarm-move")
  const body = "Scheduled for later, then moved to a few seconds from now"
  const created = await request.post("/v1/posts", { data: { body, schedule: { channelIds: [channel.id], dueAt: later() } } })
  expect(created.ok(), await created.text()).toBe(true)
  const { id, revision } = await json(created, Post)
  const movedTo = inSeconds(4)
  const moved = await request.patch(`/v1/posts/${id}`, { data: { body, expectedRevision: revision, schedule: { channelIds: [channel.id], dueAt: movedTo } } })
  expect(moved.ok(), await moved.text()).toBe(true)
  const target = (await json(moved, Post)).publications.find((p) => p.state === "scheduled")!
  expect(await armedAlarm(request)).toBeLessThanOrEqual(movedTo)
  await fireAlarm(request, movedTo)
  await untilState(request, target.id, ["published"])

  const cancelled = await createPost(request, "Scheduled, then cancelled")
  const cancelledDue = inSeconds(3)
  const { publications } = await schedule(request, cancelled.id, [channel.id], cancelledDue)
  expect((await request.post(`/v1/posts/${cancelled.id}/cancel`)).ok()).toBe(true)
  // Its old alarm fires at its time: nothing is sent.
  await fireAlarm(request, cancelledDue + 1000)
  expect((await publication(request, publications[0]!.id)).state).toBe("cancelled")
  expect(await fakePosts(request, handle)).toHaveLength(1)
})

test("two due times in one workspace both publish, neither early", async ({ request }) => {
  const [a, b] = [await setup(request, "alarm-first"), await setup(request, "alarm-second")]
  const [first, second] = [await createPost(request, "First due"), await createPost(request, "Second due")]
  const [firstDue, secondDue] = [inSeconds(3), inSeconds(7)]
  const one = (await schedule(request, first.id, [a.channel.id], firstDue)).publications[0]!.id
  const two = (await schedule(request, second.id, [b.channel.id], secondDue)).publications[0]!.id

  // At the first time only the first goes, and the alarm is armed again for the second.
  const { armed } = await fireAlarm(request, firstDue)
  expect(armed).toBeLessThanOrEqual(secondDue)
  await untilState(request, one, ["published"])
  expect((await publication(request, two)).state).toBe("scheduled")
  expect(await fakePosts(request, b.handle)).toHaveLength(0)

  await fireAlarm(request, secondDue)
  await untilState(request, two, ["published"])
})

test("an alarm and a cron run at the same moment publish once", async ({ request }) => {
  const { handle, channel } = await setup(request, "alarm-race")
  const post = await createPost(request, "Claimed by whoever is first")
  const due = inSeconds(3)
  const { publications } = await schedule(request, post.id, [channel.id], due)
  await Promise.all([fireAlarm(request, due), tick(request, due)])
  const done = await untilState(request, publications[0]!.id, ["published"])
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

  // At the reset time, not whenever the next cron run comes: the alarm is armed for it.
  await expect.poll(() => armedAlarm(request)).toBeLessThanOrEqual(limited.dueAt)
  await fireAlarm(request, limited.dueAt)
  const done = await untilState(request, publications[0]!.id, ["published"])
  expect(done.attemptCount).toBe(2)
  expect(await fakePosts(request, handle)).toHaveLength(1)
})
