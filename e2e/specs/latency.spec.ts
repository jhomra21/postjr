/**
 * Time from "Publish now" to published, per network, through the real adapters and the fake network.
 * Each run writes e2e/results/latency/<network>.json (a receipt that repeats the measurement).
 *
 * Failure modes guarded against:
 * - the first attempt waits for a queue delay or a cron tick instead of starting when "Publish now" is pressed
 * - a container still processing is checked only after a long fixed wait, so the post goes out far later than the network finished
 * - a post is published before the network finished processing (the early checks must not skip the status gate)
 * - a network that never finishes processing is checked forever instead of giving up
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { expect, test, createPost, fakeFor, fakePosts, publication, schedule, unique, type APIRequestContext } from "../support.ts"
import { fixture, uploadImage } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"

const RESULTS = new URL("../results/latency/", import.meta.url)

/** What the fake network takes to finish processing, per case; the adapters' checks run every second there. */
const CASES = [
  { network: "threads", processMs: 0 },
  { network: "threads", processMs: 2000 },
  { network: "instagram", processMs: 0 },
  { network: "instagram", processMs: 2000 },
  { network: "linkedin", processMs: 0 },
] as const

/** An image post on the fake network is out well inside this; the production figures were 46 s and 83 s. */
const BUDGET_MS = 10_000

const publishImageNow = async (request: APIRequestContext, channelId: string, handle: string) => {
  const upload = await uploadImage(request, fixture("square.jpg"), "image/jpeg")
  const post = await createPost(request, `Latency ${handle}`, [{ assetId: upload.id, alt: "A gradient" }])
  const pressed = Date.now()
  const copy = (await schedule(request, post.id, [channelId])).publications[0]!
  const answered = Date.now()
  let published = 0

  await expect
    .poll(async () => {
      const state = (await publication(request, copy.id)).state

      if (state === "published") published = Date.now()

      return state
    }, { intervals: [100], timeout: 30_000 })
    .toBe("published")

  const done = await publication(request, copy.id)

  return { pressed, answered, published, attempts: done.attempts }
}

for (const { network, processMs } of CASES) {
  test(`${network} publishes an image ${processMs === 0 ? "that is ready at once" : `after ${processMs} ms of processing`} within ${BUDGET_MS / 1000} s of Publish now`, async ({ request }) => {
    const handle = unique(`lat-${network}`)
    const channelId = await connectVia(request, network, handle)
    await fakeFor(request, handle, { processMs })
    const run = await publishImageNow(request, channelId, handle)
    const first = run.attempts[0]!

    const receipt = {
      network,
      processMs,
      pressToAnswerMs: run.answered - run.pressed,
      pressToAttemptStartMs: first.startedAt - run.pressed,
      pressToPublishedMs: run.published - run.pressed,
      attempts: run.attempts.length,
      outcomes: run.attempts.map((a) => a.outcome),
    }

    mkdirSync(RESULTS, { recursive: true })
    writeFileSync(new URL(`${network}-${processMs}ms.json`, RESULTS), `${JSON.stringify(receipt, null, 2)}\n`)
    await test.info().attach(`latency-${network}-${processMs}ms.json`, { body: JSON.stringify(receipt, null, 2), contentType: "application/json" })

    // The first attempt starts with the request: no queue delay or cron tick in between.
    expect(receipt.pressToAttemptStartMs).toBeLessThan(2000)
    expect(receipt.pressToPublishedMs).toBeLessThan(BUDGET_MS)
    expect(await fakePosts(request, handle)).toHaveLength(1)
    // Published only once the network had finished processing.
    expect(receipt.pressToPublishedMs).toBeGreaterThanOrEqual(processMs)
  })
}
