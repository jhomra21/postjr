/**
 * Channels publish independently. Failure modes covered:
 * - a slow network holds up the other channels in the same batch (their calls wait for it, or
 *   their results are saved only when it finishes)
 * - one channel's failure stops or fails its siblings
 * - two posts to the same channel call the provider at the same time
 */
import { expect, test } from "../support.ts"
import { connectFake, createPost, fake, fakeFor, publication, type PublicationView, receiptsFor, schedule, unique, untilState } from "../support.ts"

test.afterEach(async ({ request }) => fake(request, "ok"))

test("a slow network does not hold up the others", async ({ request }) => {
  const [slow, fastA, fastB] = [unique("slow"), unique("fasta"), unique("fastb")]
  const channels = await Promise.all([slow, fastA, fastB].map((h) => connectFake(request, h)))
  // Under the instance's 6 s provider timeout, so the slow call succeeds instead of becoming ambiguous.
  await fakeFor(request, slow, { delayMs: 4000 })
  const post = await createPost(request, "Slow and fast")
  const { publications } = await schedule(request, post.id, channels.map((c) => c.id))
  const byChannel = new Map(publications.map((p) => [p.channelId, p.id]))
  // When each publication was saved as published (the API's updatedAt, on the Worker's clock).
  const saved = await Promise.all(channels.map(async (c) => ((await untilState(request, byChannel.get(c.id)!, ["published"])) as PublicationView & { updatedAt: number }).updatedAt))
  const receipts = receiptsFor([slow, fastA, fastB])
  expect(receipts).toHaveLength(3)
  // The fake writes a receipt when it answers, so the slow call ended at its receipt (the fake's clock).
  // Each fast channel was answered, and saved as published, before the slow one was: compared on one
  // clock at a time, not by reading states at one moment, which a loaded machine can blur.
  const answered = new Map(receipts.map((r) => [r.handle, r.receivedAt]))

  for (const [handle, at] of [[fastA, saved[1]!], [fastB, saved[2]!]] as const) {
    expect(answered.get(handle), handle).toBeLessThan(answered.get(slow)!)
    expect(at, handle).toBeLessThan(saved[0]!)
  }
})

test("one channel failing leaves the others alone", async ({ request }) => {
  const [bad, good] = [unique("bad"), unique("good")]
  const channels = await Promise.all([bad, good].map((h) => connectFake(request, h)))
  await fakeFor(request, bad, { publish: "reject", delayMs: 500 })
  await fakeFor(request, good, { delayMs: 1500 })
  const post = await createPost(request, "One fails")
  const { publications } = await schedule(request, post.id, channels.map((c) => c.id))
  const [badPub, goodPub] = channels.map((c) => publications.find((p) => p.channelId === c.id)!.id)
  const failed = await untilState(request, badPub!, ["failed"])
  expect(failed.errorMessage).toContain("rejected")
  expect((await publication(request, goodPub!)).state).toMatch(/^(publishing|published)$/)
  await untilState(request, goodPub!, ["published"])
})

test("posts to the same channel reach the provider one at a time", async ({ request }) => {
  const handle = unique("serial")
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, { delayMs: 2000 })
  const posts = await Promise.all(["first", "second"].map((t) => createPost(request, `Serial ${t}`)))
  const scheduled = await Promise.all(posts.map((p) => schedule(request, p.id, [channel.id])))

  for (const s of scheduled) await untilState(request, s.publications[0]!.id, ["published"])
  const [a, b] = receiptsFor([handle]).map((r) => r.receivedAt).sort((x, y) => x - y)
  // Each call is held 2 s, so the second can only finish 2 s after the first if they did not overlap.
  expect(b! - a!).toBeGreaterThanOrEqual(1900)
})
