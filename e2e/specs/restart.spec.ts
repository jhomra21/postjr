import { FAKE, type APIRequestContext, expect, test } from "../support.ts"
import { connectFake, createPost, fake, fakePosts, OWNER, parallelIndex, passwordAccount, publication, schedule, SIGNED_OUT, tick, unique, untilState } from "../support.ts"
import type { ChildProcess } from "node:child_process"
import { instance } from "../instance.ts"

/**
 * Failure modes guarded against:
 * - an attempt cut off by a restart stays "publishing" for ever, or is posted a second time
 * - the look at it waits for the killed instance's channel lease on the real clock: a sweep's look is held against the sweep's time
 */
test("an attempt cut off by a restart is reconciled, then published once", async ({ playwright, request }) => {
  test.setTimeout(120_000)
  const inst = instance("restart", 0)

  // Its own stage, so its local queue is not shared with the main e2e instance.
  // A long provider timeout, so the kill always lands while the request is open.
  // A short channel lease, so the one the killed instance leaves behind expires in seconds, not minutes.
  const options = {
    stage: `e2e-restart-${parallelIndex()}`,
    env: { FAKE_PROVIDER_URL: FAKE(), FAKE_PROVIDER_TIMEOUT_MS: "60000", FAKE_CHANNEL_LEASE_MS: "15000" },
  }

  const api: APIRequestContext = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })
  let worker: ChildProcess | undefined

  try {
    worker = await inst.start(options)
    expect((await api.post("/api/auth/sign-up/email", { data: await passwordAccount(OWNER, inst.base), headers: { origin: inst.base } })).ok()).toBe(true)
    const handle = unique("restart")
    const channel = await connectFake(api, handle)
    const post = await createPost(api, "Survives a restart")
    const due = Date.now() + 2 * 60 * 60_000
    const { publications } = await schedule(api, post.id, [channel.id], due)
    const id = publications[0]!.id

    // The provider holds the request open; kill the Worker while it waits.
    await fake(request, "timeout-before")
    await tick(api, due)
    await expect.poll(async () => (await publication(api, id)).state).toBe("publishing")
    await inst.stop(worker)

    worker = await inst.start({ ...options, keep: true })
    expect((await publication(api, id)).state).toBe("publishing")
    // After the publication's lease the sweep marks it unconfirmed and queues a
    // reconcile. The killed instance also left its channel lease behind (15 s here):
    // the sweep that sends the look names its own time, which is past that lease, so
    // the look does not wait for the real clock before finding no post and scheduling a retry.
    await tick(api, Date.now() + 16 * 60_000)
    await untilState(api, id, ["unconfirmed"])
    // The look waits for the network to settle, then finds no post.
    await tick(api, Date.now() + 30 * 60_000)
    const retry = await untilState(api, id, ["scheduled"])
    // The cut-off attempt never recorded an outcome: the worker died mid-call, so the sweep closed it as ambiguous.
    expect(retry.attempts.map((a) => a.outcome)).toEqual(["ambiguous"])
    expect(retry.attempts.every((a) => a.finishedAt !== null)).toBe(true)
    await fake(request, "ok")
    await tick(api, retry.dueAt + 1000)
    await untilState(api, id, ["published"])
    expect(await fakePosts(request, handle)).toHaveLength(1)
  } finally {
    if (worker) await inst.stop(worker)
    await api.dispose()
    await fake(request, "ok")
  }
})
