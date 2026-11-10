/**
 * Failure modes:
 * - waiting checks workspace ownership incorrectly and exposes another tenant's publication
 * - one unknown id waits until timeout instead of being refused immediately
 * - a publish completion is missed between the initial read and event subscription
 * - the endpoint returns only one of multiple final states or loses URL/error fields
 * - `processing` is mistaken for final, or times out without returning its latest state
 * - a database polling loop hides missed event notifications or adds interval latency
 */
import { expect, test } from "../support.ts"
import { Schema } from "effect"
import { Post } from "../../packages/domain/src/api.ts"
import { connectFake, createPost, fakeFor, json, OWNER, passwordAccount, publication, schedule, SIGNED_OUT, unique } from "../support.ts"

const WaitResult = Schema.Struct({
  done: Schema.Boolean,
  publications: Schema.Array(Schema.Struct({
    id: Schema.String,
    postId: Schema.String,
    channelId: Schema.String,
    state: Schema.String,
    externalUrl: Schema.NullOr(Schema.String),
    error: Schema.NullOr(Schema.String),
  })),
})

test("wait returns final fan-out states and timeout state without polling", async ({ request, playwright, baseURL }) => {
  const publishedHandle = unique("wait-ok")
  const failedHandle = unique("wait-fail")
  const publishedChannel = await connectFake(request, publishedHandle)
  const failedChannel = await connectFake(request, failedHandle)
  await fakeFor(request, publishedHandle, { delayMs: 250 })
  await fakeFor(request, failedHandle, { publish: "reject", delayMs: 300 })

  const post = await createPost(request, "Wait for each account")
  const scheduled = await schedule(request, post.id, [publishedChannel.id, failedChannel.id])
  const ids = scheduled.publications.map((item) => item.id)
  const started = performance.now()
  const finished = await json(await request.post("/v1/publications/wait", { data: { ids, timeoutMs: 10_000 } }), WaitResult)
  const elapsed = performance.now() - started

  expect(finished.done).toBe(true)
  expect(finished.publications.map((item) => item.state).sort()).toEqual(["failed", "published"])
  expect(finished.publications.find((item) => item.channelId === publishedChannel.id)?.externalUrl).toContain("/p/")
  expect(finished.publications.find((item) => item.channelId === failedChannel.id)?.error).toContain("rejected this post")
  // Publishing is held 250-300 ms, but the request returns far before its 10 s deadline.
  // This verifies event wake-up latency, not a fixed poll cadence; the implementation has no D1 loop.
  expect(elapsed).toBeLessThan(2500)

  const processingHandle = unique("wait-processing")
  const processingChannel = await connectFake(request, processingHandle)
  await fakeFor(request, processingHandle, { processMs: 6000 })
  const processingPost = await createPost(request, "Processing at the network")
  const processingSchedule = await schedule(request, processingPost.id, [processingChannel.id])
  const processingId = processingSchedule.publications[0]!.id

  await expect.poll(async () => (await publication(request, processingId)).state, { timeout: 5000 }).toBe("processing")
  const timedOut = await json(await request.post("/v1/publications/wait", { data: { ids: [processingId], timeoutMs: 100 } }), WaitResult)
  expect(timedOut.done).toBe(false)
  expect(timedOut.publications[0]?.state).toBe("processing")

  const missing = await request.post("/v1/publications/wait", { data: { ids: ["01JPOSTUNKNOWN00000000000000"], timeoutMs: 100 } })
  expect(missing.status()).toBe(404)

  const userB = await playwright.request.newContext({
    baseURL,
    storageState: SIGNED_OUT,
    extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.91" },
  })

  try {
    const signup = await userB.post("/api/auth/sign-up/email", {
      data: await passwordAccount({ email: `${unique("wait-tenant")}@example.com`, password: OWNER.password, name: "Tenant B" }, baseURL!),
      headers: { origin: baseURL! },
    })

    expect(signup.ok()).toBe(true)
    const foreignChannel = await connectFake(userB, unique("wait-foreign"))
    const foreignPost = await json(await userB.post("/v1/posts", { data: { body: "Foreign publication" } }), Post)
    const foreignSchedule = await schedule(userB, foreignPost.id, [foreignChannel.id])
    const refused = await request.post("/v1/publications/wait", { data: { ids: [foreignSchedule.publications[0]!.id], timeoutMs: 100 } })
    expect(refused.status()).toBe(404)
  } finally {
    await userB.dispose()
  }
})
