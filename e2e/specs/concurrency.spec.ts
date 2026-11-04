/**
 * Channels publish independently. Failure modes covered:
 * - a slow network holds up the other channels in the same batch
 * - one channel's failure stops or fails its siblings
 * - two posts to the same channel call the provider at the same time
 */
import { expect, test } from "@playwright/test"
import { connectFake, createPost, fake, fakeFor, publication, receiptsFor, schedule, unique, untilState } from "../support.ts"

test.afterEach(async ({ request }) => fake(request, "ok"))

test("a slow network does not hold up the others", async ({ request }) => {
  const [slow, fastA, fastB] = [unique("slow"), unique("fasta"), unique("fastb")]
  const channels = await Promise.all([slow, fastA, fastB].map((h) => connectFake(request, h)))
  // Under the instance's 6 s provider timeout, so the slow call succeeds instead of becoming ambiguous.
  await fakeFor(request, slow, { delayMs: 4000 })
  const post = await createPost(request, "Slow and fast")
  const { publications } = await schedule(request, post.id, channels.map((c) => c.id))
  const byChannel = new Map(publications.map((p) => [p.channelId, p.id]))
  await untilState(request, byChannel.get(channels[1]!.id)!, ["published"])
  await untilState(request, byChannel.get(channels[2]!.id)!, ["published"])
  expect((await publication(request, byChannel.get(channels[0]!.id)!)).state).toBe("publishing")
  await untilState(request, byChannel.get(channels[0]!.id)!, ["published"])
  expect(receiptsFor([slow, fastA, fastB])).toHaveLength(3)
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
