/**
 * The publication state machine's waits, fences and exits (docs/state-machines/publishing.md, batch B), end to end: the
 * API, the scheduler, D1 and the fake network together. Each test writes e2e/results/publish-machine/<name>.json: the
 * publication's states and attempts, what the network received and the calls it took.
 *
 * Failure modes guarded against:
 * - a write that commits after the client gave up is retried on an early "absent" answer, and posts twice
 * - an outcome nobody can confirm blocks the post for good, or ends in a re-post, or ends with no word to the owner
 * - disconnecting an account leaves its unconfirmed copy for an owner who has no account to look at
 * - a delete request cancels a thread between parts on a network that cannot delete, though it deletes nothing
 * - a retry moves the sent parts of a copy whose deletion is under way, so the new copy answers a deleted post
 * - a thread's second "needs review" is never told to the owner's webhook, because its key repeats the first
 * - a copy waiting for a second look waits for the daily cron instead of its own deadline
 *
 * Time moves by fireAlarm (the workspace alarm as if the clock read its armed time) and tick, never by waiting. Failure modes of that:
 * - the alarm is armed too late or not at all, so only a real wait would show the look (armedAlarm is read before each move)
 * - the move leaks into the next test (it is one run in one workspace) or a look runs twice (the alarm and its message race: fenced on the attempt)
 * - a run moves the clock before the settle wait has passed and finds the copy absent (test 2 sends early looks and expects nothing)
 * What stays on the real clock is the fake network's own: a late commit, a client timeout, queue delivery.
 */
import { Schema } from "effect"
import { mkdirSync, writeFileSync } from "node:fs"
import type { ChildProcess } from "node:child_process"
import { Channel, Post } from "../../packages/domain/src/api.ts"
import { fixture, uploadImage } from "../fixtures.ts"
import { instance } from "../instance.ts"
import { connectVia, maintain } from "../oauth.ts"
import {
  armedAlarm, connectFake, createPost, expect, FAKE, fakeFor, fakePosts, fakePostsOf, fireAlarm, freshUser, json, later, MINUTE, OWNER, parallelIndex, passwordAccount, pause, publication,
  receiptsFor, schedule, SIGNED_OUT, test, tick, unique, untilState, type APIRequestContext, type Playwright,
} from "../support.ts"

const HOUR = 60 * MINUTE

const RESULTS = new URL("../results/publish-machine/", import.meta.url)

/** A cron run as production makes it: the sweep and claim, and the daily maintenance. */
const advance = async (request: APIRequestContext, time: number) => {
  await tick(request, time)
  await maintain(request, time)
}

/** What the run saw, as the receipt of one test: each publication, its attempts, and what the network took. */
const receipt = async (name: string, request: APIRequestContext, ids: ReadonlyArray<string>, handle: string, extra: { readonly events?: ReadonlyArray<string> } = {}) => {
  const publications = await Promise.all(ids.map((id) => publication(request, id)))
  mkdirSync(RESULTS, { recursive: true })

  const body = {
    test: name,
    publications: publications.map((p) => ({
      id: p.id, state: p.state, errorCode: p.errorCode, errorMessage: p.errorMessage, deletion: p.deletion, attemptCount: p.attemptCount, parts: p.parts.map((part) => part.externalId),
      attempts: p.attempts.map((a) => ({ outcome: a.outcome, finished: a.finishedAt !== null, providerCode: a.providerCode })),
    })),
    network: (await fakePostsOf(request, handle, Schema.Struct({ id: Schema.String, handle: Schema.String }))).map((p) => p.id),
    calls: receiptsFor([handle]).map((r) => ({ path: r.path, status: r.status })),
    ...extra,
  }

  writeFileSync(new URL(`${name}.json`, RESULTS), `${JSON.stringify(body, null, 2)}\n`)
}

/** Runs `body` against a worker of its own on the fake network, with `env` on top, so a test can set the waits it is about. */
const withWorker = async (playwright: Playwright, env: Record<string, string>, body: (api: APIRequestContext) => Promise<void>) => {
  const inst = instance("machine", 0)
  let worker: ChildProcess | undefined
  const api = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })

  try {
    worker = await inst.start({ stage: `e2e-machine-${parallelIndex()}`, env: { FAKE_PROVIDER_URL: FAKE(), ...env } })
    expect((await api.post("/api/auth/sign-up/email", { data: await passwordAccount(OWNER, inst.base), headers: { origin: inst.base } })).ok()).toBe(true)
    await body(api)
  } finally {
    if (worker) await inst.stop(worker)
    await api.dispose()
  }
}

const setup = async (request: APIRequestContext, label: string) => {
  const handle = unique(label)
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `${label} test post`)

  return { handle, channel, post }
}

test("a write that commits after the timeout is found by the later look and never posted twice", async ({ playwright, request }) => {
  test.setTimeout(180_000)

  // A short fake timeout and late commit preserve the lost-answer ordering without a 9-second network wait.
  await withWorker(playwright, { FAKE_PROVIDER_TIMEOUT_MS: "1000", FAKE_RECONCILE_MS: "15000" }, async (api) => {
    const { handle, channel, post } = await setup(api, "late")
    await fakeFor(request, handle, { publish: "timeout-after", lateMs: 2000 })
    const { publications } = await schedule(api, post.id, [channel.id])
    const id = publications[0]!.id
    await untilState(api, id, ["scheduled", "unconfirmed"], 30_000)
    // Right after the lost answer the network has nothing yet. That is not proof of anything: the copy waits.
    expect((await publication(api, id)).state).toBe("unconfirmed")

    // The write commits; from here the network is fine.
    await fakeFor(request, handle, { publish: "ok" })
    await expect.poll(async () => (await fakePosts(request, handle)).length, { timeout: 30_000 }).toBe(1)

    const deadline = await armedAlarm(api)
    expect(deadline).not.toBeNull()
    await fireAlarm(api, deadline! - 1000)
    expect((await publication(api, id)).state).toBe("unconfirmed")
    // The copy's own deadline comes: the alarm's run at the time it is armed for sends the look.
    await fireAlarm(api)
    const done = await untilState(api, id, ["published", "failed"])
    await receipt("late-commit", api, [id], handle)
    expect(done.state).toBe("published")
    expect(await fakePosts(request, handle)).toHaveLength(1)
    expect(done.attempts.map((a) => a.outcome)).toEqual(["reconciled"])
  })
})

test("a look delivered before the copy's deadline does nothing: no provider call, no new attempt", async ({ playwright, request }) => {
  test.setTimeout(120_000)

  // The deadline is 60 s away; the write commits far later than any look in this test.
  await withWorker(playwright, { FAKE_RECONCILE_MS: "60000" }, async (api) => {
    const { handle, channel, post } = await setup(api, "early-look")
    await fakeFor(request, handle, { publish: "timeout-after", lateMs: 600_000 })
    const { publications } = await schedule(api, post.id, [channel.id])
    const id = publications[0]!.id
    await untilState(api, id, ["unconfirmed"], 30_000)
    await fakeFor(request, handle, { publish: "ok" })
    const readsBefore = receiptsFor([handle]).length

    // A duplicate or delayed message arrives inside the settle window; the network would answer "absent" and authorize a retry.
    for (let i = 0; i < 3; i++) expect((await api.post("/v1/__test/reconcile", { data: { publicationId: id } })).ok()).toBe(true)
    await pause(8000)

    const held = await publication(api, id)
    await receipt("early-look", api, [id], handle)
    expect(held.state).toBe("unconfirmed")
    expect(held.attempts).toHaveLength(1)
    expect(receiptsFor([handle]).length).toBe(readsBefore)
  })
})

test("a copy the sweep ends as unconfirmed_expired is told to the owner's webhook as publication.failed", async ({ playwright, request }) => {
  // Short waits, and the alarm moved to each of its deadlines in turn: no cron, no message, no request touches the copy.
  await withWorker(playwright, { FAKE_RECONCILE_MS: "2000", FAKE_UNCONFIRMED_PATIENCE_MS: "6000" }, async (api) => {
    const { handle, channel, post } = await setup(api, "expire-hook")
    const name = unique("expired")
    const registered = await api.post("/v1/webhooks", { data: { url: `${FAKE()}/__webhook/${name}` } })
    expect(registered.ok(), await registered.text()).toBe(true)
    const Hits = Schema.Struct({ hits: Schema.Array(Schema.Struct({ body: Schema.String })) })
    const Event = Schema.Struct({ type: Schema.String, data: Schema.Struct({ error: Schema.optional(Schema.Struct({ code: Schema.NullOr(Schema.String) })) }) })
    const events = async () => (await json(await request.get(`${FAKE()}/__webhook-hits/${name}`), Hits)).hits.map((h) => Schema.decodeUnknownSync(Event)(JSON.parse(h.body)))

    await fakeFor(request, handle, { publish: "timeout-after", readback: "down" })
    const { publications } = await schedule(api, post.id, [channel.id])
    const id = publications[0]!.id

    // Only the endpoint is watched: reading the post through the API announces it, which would emit the event this test is about.
    await untilState(api, id, ["unconfirmed"])

    // Each run is at the time the alarm is armed for, which the look it leaves behind moves on, until the sweep ends the copy.
    await expect.poll(async () => (await fireAlarm(api), (await events()).filter((e) => e.type === "publication.failed").map((e) => e.data.error?.code)), { timeout: 30_000, intervals: [250] }).toEqual(["unconfirmed_expired"])
    expect((await publication(api, id)).errorCode).toBe("unconfirmed_expired")
    await receipt("expired-webhook", api, [id], handle, { events: (await events()).map((e) => e.type) })
  })
})

test("an outcome nobody can confirm is looked at again, then ends as failed with the reason, and the post is free", async ({ request }) => {
  const { handle, channel, post } = await setup(request, "stuck")
  await fakeFor(request, handle, { publish: "timeout-after", readback: "down" })
  const { publications } = await schedule(request, post.id, [channel.id])
  const id = publications[0]!.id
  await untilState(request, id, ["unconfirmed"], 30_000)

  // A look that learns nothing leaves it for the owner, with the reason.
  await advance(request, Date.now() + 10 * MINUTE)
  await expect.poll(async () => (await publication(request, id)).errorMessage ?? "", { timeout: 20_000 }).toContain("Needs review")
  expect((await publication(request, id)).state).toBe("unconfirmed")

  // Two days on, it stops waiting: failed, never published again, and it says the post may be live.
  await advance(request, Date.now() + 49 * HOUR)
  const ended = await untilState(request, id, ["failed"], 20_000)
  await receipt("unconfirmed-expired", request, [id], handle)
  expect(ended.errorCode).toBe("unconfirmed_expired")
  expect(ended.errorMessage).toContain("may")
  expect(ended.attempts).toHaveLength(1)
  expect(await fakePosts(request, handle)).toHaveLength(1)

  // The post can be scheduled again.
  await fakeFor(request, handle, { publish: "ok" })
  const again = await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id], dueAt: later(300) } })
  expect(again.ok(), await again.text()).toBe(true)
})

test("disconnecting an account ends its unconfirmed copy as failed, with the reason", async ({ request }) => {
  const { handle, channel, post } = await setup(request, "disc-unconfirmed")
  await fakeFor(request, handle, { publish: "timeout-after", readback: "down" })
  const { publications } = await schedule(request, post.id, [channel.id])
  const id = publications[0]!.id
  await untilState(request, id, ["unconfirmed"], 30_000)

  expect((await request.delete(`/v1/channels/${channel.id}`)).ok()).toBe(true)
  const ended = await untilState(request, id, ["failed"], 20_000)
  await receipt("disconnect-unconfirmed", request, [id], handle)
  expect(ended.errorCode).toBe("channel_disconnected")
  expect(ended.errorMessage).toContain("may")
  expect(ended.attempts.every((a) => a.finishedAt !== null)).toBe(true)
  expect(await fakePosts(request, handle)).toHaveLength(1)
})

test("a delete request on an Instagram thread between parts deletes nothing and leaves the thread going", async ({ request }) => {
  const handle = unique("del-ig")
  const channelId = await connectVia(request, "instagram", handle)
  const image = await uploadImage(request, fixture("square.jpg"), "image/jpeg")
  const tag = unique("t")
  const created = await request.post("/v1/posts", { data: { body: `Main ${tag}`, thread: [{ body: `Later ${tag}`, delayMinutes: 5 }], media: [{ assetId: image.id, alt: "A square" }] } })
  expect(created.ok(), await created.text()).toBe(true)
  const post = await json(created, Post)
  const scheduled = await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channelId] } })
  expect(scheduled.ok(), await scheduled.text()).toBe(true)
  const id = (await json(scheduled, Post)).publications.filter((p) => p.channelId === channelId).at(-1)!.id
  await expect.poll(async () => (await publication(request, id)).betweenParts, { timeout: 30_000 }).toBe(true)

  const asked = await request.post("/v1/publications/delete", { data: { publicationIds: [id] } })
  expect(asked.ok(), await asked.text()).toBe(true)
  expect((await asked.json()).results[0].status).toBe("skipped")
  expect(await publication(request, id)).toMatchObject({ state: "scheduled", betweenParts: true, deletion: null })

  // The comment still goes at its time.
  await tick(request, Date.now() + 6 * MINUTE)
  const done = await untilState(request, id, ["published"], 30_000)
  await receipt("delete-between-parts", request, [id], handle)
  expect(done.parts).toHaveLength(2)
})

test("a retry does not take the sent parts of a copy that is being deleted", async ({ request }) => {
  const handle = unique("retry-del")
  const response = await request.post("/v1/channels/bluesky", { data: { identifier: handle, appPassword: "app-password", service: FAKE() } })
  expect(response.ok(), await response.text()).toBe(true)
  const channelId = (await json(response, Channel)).id
  const tag = unique("t")
  const created = await request.post("/v1/posts", { data: { body: `One ${tag}`, thread: [{ body: `Two ${tag}` }] } })
  const post = await json(created, Post)

  const publishNow = async () => {
    const r = await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channelId] } })
    expect(r.ok(), await r.text()).toBe(true)

    return (await json(r, Post)).publications.filter((p) => p.channelId === channelId).at(-1)!.id
  }

  await fakeFor(request, handle, { rejectNth: 2 })
  const failedId = await publishNow()
  const failed = await untilState(request, failedId, ["failed"], 30_000)
  expect(failed.parts).toHaveLength(1)

  // Every call now takes 4 s, so the deletion is still under way when the owner schedules the post again.
  await fakeFor(request, handle, { rejectNth: 0, delayMs: 4000 })
  expect((await request.post(`/v1/publications/${failedId}/delete`)).ok()).toBe(true)
  await pause(1500)
  const retriedId = await publishNow()
  const retried = await untilState(request, retriedId, ["published", "failed"], 60_000)
  await expect.poll(async () => (await publication(request, failedId)).deletion, { timeout: 60_000 }).toBe("deleted")
  await receipt("retry-during-deletion", request, [failedId, retriedId], handle)
  expect(retried.state, retried.errorMessage ?? "").toBe("published")

  // Every part the new copy says it sent is still on the network.
  const onNetwork = new Set((await fakePostsOf(request, handle, Schema.Struct({ id: Schema.String, handle: Schema.String }))).map((p) => p.id))
  const claimed = (await publication(request, retriedId)).parts.map((p) => p.externalId)
  expect(claimed).toHaveLength(2)
  expect(claimed.every((externalId) => onNetwork.has(externalId))).toBe(true)
})

test("a delete request and a retry made at the same moment never leave the new copy on parts that were deleted", async ({ request }) => {
  test.setTimeout(240_000)
  const ids: Array<string> = []
  let handle = ""

  // Whichever commits first, the new copy either holds the old parts (and nothing deletes them) or starts again and sends its own.
  // Each round has an account of its own: the fake refuses the Nth call of an account, and counts from its first.
  for (let round = 0; round < 3; round++) {
    handle = unique("race-del")
    const response = await request.post("/v1/channels/bluesky", { data: { identifier: handle, appPassword: "app-password", service: FAKE() } })
    expect(response.ok(), await response.text()).toBe(true)
    const channelId = (await json(response, Channel)).id
    const tag = unique("t")
    const post = await json(await request.post("/v1/posts", { data: { body: `One ${tag}`, thread: [{ body: `Two ${tag}` }] } }), Post)
    const scheduleNow = () => request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channelId] } })

    await fakeFor(request, handle, { rejectNth: 2 })
    const failedId = (await json(await scheduleNow(), Post)).publications.filter((p) => p.channelId === channelId).at(-1)!.id
    await untilState(request, failedId, ["failed"], 30_000)
    await fakeFor(request, handle, { rejectNth: 0 })

    const [deleted, retried] = await Promise.all([request.post(`/v1/publications/${failedId}/delete`), scheduleNow()])
    expect(deleted.ok(), await deleted.text()).toBe(true)
    expect(retried.ok(), await retried.text()).toBe(true)
    const retriedId = (await json(retried, Post)).publications.filter((p) => p.channelId === channelId).at(-1)!.id
    ids.push(failedId, retriedId)

    const done = await untilState(request, retriedId, ["published", "failed"], 60_000)
    expect(done.state, done.errorMessage ?? "").toBe("published")
    await expect.poll(async () => (await publication(request, failedId)).deletion, { timeout: 60_000 }).not.toBe("pending")

    const onNetwork = new Set((await fakePostsOf(request, handle, Schema.Struct({ id: Schema.String, handle: Schema.String }))).map((p) => p.id))
    const claimed = (await publication(request, retriedId)).parts.map((p) => p.externalId)
    expect(claimed).toHaveLength(2)
    expect(claimed.every((externalId) => onNetwork.has(externalId))).toBe(true)
  }

  await receipt("retry-delete-race", request, ids, handle)
})

test("each time a thread copy needs review, the owner's webhook hears it", async ({ browser, baseURL }) => {
  test.setTimeout(240_000)
  const { context, request } = await freshUser(browser, baseURL!)
  const handle = unique("hook-x")
  const channelId = await connectVia(request, "x", handle)
  const name = unique("unconfirmed")
  const registered = await request.post("/v1/webhooks", { data: { url: `${FAKE()}/__webhook/${name}` } })
  expect(registered.ok(), await registered.text()).toBe(true)
  const Hits = Schema.Struct({ hits: Schema.Array(Schema.Struct({ body: Schema.String })) })
  const Event = Schema.Struct({ type: Schema.String })
  const types = async () => (await json(await request.get(`${FAKE()}/__webhook-hits/${name}`), Hits)).hits.map((h) => Schema.decodeUnknownSync(Event)(JSON.parse(h.body)).type)
  const tag = unique("t")
  const created = await request.post("/v1/posts", { data: { body: `One ${tag}`, thread: [{ body: `Two ${tag}` }] } })
  const post = await json(created, Post)

  // Part 1 goes out, its answer is lost, and nobody can read it back.
  await fakeFor(request, handle, { publish: "timeout-after", readback: "down" })
  const scheduled = await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channelId] } })
  expect(scheduled.ok(), await scheduled.text()).toBe(true)
  const id = (await json(scheduled, Post)).publications.filter((p) => p.channelId === channelId).at(-1)!.id
  await untilState(request, id, ["unconfirmed"], 60_000)
  await expect.poll(async () => (await types()).filter((t) => t === "publication.unconfirmed").length, { timeout: 30_000 }).toBe(1)

  // The network can be read again: part 1 is found, part 2 goes, and its answer is lost with the readback down once more.
  await fakeFor(request, handle, { publish: "timeout-after", readback: "ok" })

  let step = 0
  await expect.poll(async () => (await advance(request, Date.now() + ++step * 10 * MINUTE), (await publication(request, id)).parts.length), { timeout: 30_000, intervals: [250] }).toBe(1)
  await fakeFor(request, handle, { publish: "timeout-after", readback: "down" })
  await expect.poll(async () => (await types()).filter((t) => t === "publication.unconfirmed").length, { timeout: 60_000 }).toBe(2)
  await receipt("webhook-second-unconfirmed", request, [id], handle, { events: await types() })
  await context.close()
})

test("a copy that could not be read back is looked at again on its own deadline, with no cron", async ({ playwright, request }) => {
  // The alarm is moved to the time it is armed for, as the real one would reach it: the first look and the ones after it come from the copy's own deadline.
  await withWorker(playwright, { FAKE_RECONCILE_MS: "3000" }, async (api) => {
    const { handle, channel, post } = await setup(api, "deadline")
    await fakeFor(request, handle, { publish: "timeout-after", readback: "down" })
    const { publications } = await schedule(api, post.id, [channel.id])
    const id = publications[0]!.id
    await untilState(api, id, ["unconfirmed"], 30_000)
    expect(await armedAlarm(api)).not.toBeNull()
    await expect.poll(async () => (await fireAlarm(api), (await publication(api, id)).errorMessage ?? ""), { timeout: 15_000, intervals: [250] }).toContain("Needs review")

    // The network can be read now. Nothing calls the cron: only the copy's own deadline can wake the look.
    expect(await armedAlarm(api)).not.toBeNull()
    await fakeFor(request, handle, { publish: "ok", readback: "ok" })
    await expect.poll(async () => (await fireAlarm(api), (await publication(api, id)).state), { timeout: 15_000, intervals: [250] }).toBe("published")
    const done = await publication(api, id)
    await receipt("alarm-reconcile", api, [id], handle)
    expect(await fakePosts(request, handle)).toHaveLength(1)
    expect(done.attempts.map((a) => a.outcome)).toEqual(["reconciled"])
  })
})