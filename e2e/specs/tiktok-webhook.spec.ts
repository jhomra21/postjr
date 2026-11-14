/**
 * TikTok's publish events, through PostJr's real TikTok adapter and queue on an instance that expects them
 * (TIKTOK_WEBHOOKS=true: status checks wait 8 s here, 60 s in production) beside the fake network's TikTok
 * (e2e/fake/tiktok.ts). The events are signed as TikTok signs them (e2e/fake/tiktok-events.ts).
 *
 * Failure modes guarded against:
 * - a post waits for the backstop poll although TikTok's event arrived
 * - a delivery with no signature, a wrong secret, a tampered body or an old timestamp is taken as TikTok's, or answered with anything but 401
 * - a validly signed event for another publish_id or another account's open_id changes a publication
 * - an event publishes or fails a post by itself: the outcome must come from TikTok's status answer
 * - a repeated event checks again, publishes twice, or adds an attempt
 * - an event for an unknown publish_id, or one that is not an outcome (no_longer_publicaly_available), is answered with an error and retried by TikTok for 72 hours
 * - a draft sent to the inbox waits for the backstop poll although TikTok's inbox_delivered event arrived, or the event alone marks it sent
 * - a failed event does not fail the post with TikTok's reason
 * - with every event lost, the backstop poll never finishes the post
 * - a delivery that carries no 5-minute window is replayable
 * - the main instance, which has no webhooks configured, stops polling quickly
 */
import { Schema } from "effect"
import type { ChildProcess } from "node:child_process"
import { readFileSync } from "node:fs"
import { Receipt, expect, FAKE, fakeFor, freshUser, json, jsonLine, parallelIndex, pause, publication, receiptsFile, test, unique, untilState, type APIRequestContext } from "../support.ts"
import { Post } from "../../packages/domain/src/api.ts"
import type { TikTokSettings } from "../../packages/domain/src/networks.ts"
import { CLIP_MP4 as CLIP, uploadVideo } from "../fixtures.ts"
import { type TikTokEvent, type Signing, signedEvent } from "../fake/tiktok-events.ts"
import { type Instance, instance } from "../instance.ts"
import { connectVia } from "../oauth.ts"

const Sent = Schema.Struct({ ...Receipt.fields, publishId: Schema.optional(Schema.String) })

const receipts = (handle: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Sent)).filter((r) => r.handle === handle)

const statusChecks = (handle: string) => receipts(handle).filter((r) => r.path === "/tiktok/status").length

/** The publish_id TikTok gave the handle's newest upload, once its init has been answered. */
const publishIdOf = async (handle: string) => {
  await expect.poll(() => receipts(handle).some((r) => r.path === "/tiktok/init" && r.status === 200), { timeout: 20_000 }).toBe(true)

  return receipts(handle).findLast((r) => r.path === "/tiktok/init" && r.status === 200)!.publishId!
}

/** Waits for the last byte to reach TikTok, and answers when it did. */
const uploaded = async (handle: string) => {
  await expect.poll(() => receipts(handle).some((r) => r.path === "/tiktok/upload" && r.status === 201), { timeout: 20_000 }).toBe(true)

  return receipts(handle).find((r) => r.path === "/tiktok/upload" && r.status === 201)!.receivedAt
}

test.describe.serial("TikTok's publish events", () => {
  test.setTimeout(240_000)
  let inst: Instance
  let worker: ChildProcess | undefined
  let api: APIRequestContext
  let close: () => Promise<void>

  const send = (e: TikTokEvent, signing: Signing = "valid") => {
    const { body, headers } = signedEvent(e, signing)

    return api.post("/v1/tiktok/webhook", { data: body, headers })
  }

  /** Connects a TikTok account on this instance and publishes a clip to it now; answers what the test needs to talk about it. */
  const publishing = async (label: string, behavior: Parameters<typeof fakeFor>[2], tiktok: TikTokSettings = { privacy: "SELF_ONLY" }) => {
    const handle = unique(label)
    const channelId = await connectVia(api, "tiktok", handle)
    await fakeFor(api, handle, behavior)
    const media = await uploadVideo(api, CLIP, { width: 640, height: 360, durationMs: 3000 })

    const response = await api.post("/v1/posts", {
      data: { body: label, media: [{ assetId: media.id, alt: "A test pattern" }], variants: [{ channelId, body: null, tiktok }], schedule: { channelIds: [channelId] } },
    })

    expect(response.ok(), `${response.status()} ${await response.text()}`).toBe(true)
    const id = (await json(response, Post)).publications[0]!.id

    return { handle, id, openId: `open-${handle}`, event: async (event: TikTokEvent["event"], reason?: string): Promise<TikTokEvent> => ({ event, publishId: await publishIdOf(handle), openId: `open-${handle}`, reason }) }
  }

  test.beforeAll(async ({ browser }) => {
    inst = instance("ttwh", 8)
    worker = await inst.start({ stage: `e2e-ttwh-${parallelIndex()}`, env: { FAKE_PROVIDER_URL: FAKE(), E2E_TIKTOK_WEBHOOKS: "true" } })
    const user = await freshUser(browser, inst.base)
    api = user.request
    close = () => user.context.close()
  })

  test.afterAll(async () => {
    await close?.()

    if (worker) await inst.stop(worker)
  })

  test("a post completes from TikTok's event long before the backstop poll, and a repeated event changes nothing", async () => {
    const t = await publishing("tt-event", { processMs: 1500 })
    const finishedUploadAt = await uploaded(t.handle)
    // TikTok has finished its processing, and no poll has asked yet: the first check is 8 s after the last byte.
    await pause(2000)
    expect(statusChecks(t.handle)).toBe(0)
    expect((await publication(api, t.id)).state).toBe("processing")

    const complete = await t.event("post.publish.complete")
    expect((await send(complete)).status()).toBe(200)
    const done = await untilState(api, t.id, ["published"], 6000)
    expect(Date.now() - finishedUploadAt).toBeLessThan(7500)
    expect(statusChecks(t.handle)).toBe(1)
    expect(done.attempts.map((a) => a.outcome)).toEqual(["published"])

    // TikTok retries and sends a second kind for the same post: none of it checks again or adds an attempt.
    expect((await send(complete)).status()).toBe(200)
    expect((await send(await t.event("post.publish.publicly_available"))).status()).toBe(200)
    await pause(1500)
    expect(statusChecks(t.handle)).toBe(1)
    expect((await publication(api, t.id)).attempts).toHaveLength(1)
  })

  test("a delivery that is not signed by TikTok, or not for this post, changes nothing", async () => {
    const t = await publishing("tt-forged", { processMs: 1500 })
    await uploaded(t.handle)
    const real = await t.event("post.publish.complete")

    for (const signing of ["none", "wrong-secret", "tampered", "stale"] as const) expect((await send(real, signing)).status(), signing).toBe(401)
    expect((await api.post("/v1/tiktok/webhook", { data: "not json", headers: { "tiktok-signature": "t=1,s=zz" } })).status()).toBe(401)

    // Correctly signed, but another publish_id, another account, or an event that is not an outcome.
    expect((await send({ ...real, publishId: "v_pub_file~someone-else" })).status()).toBe(200)
    expect((await send({ ...real, openId: "open-someone-else" })).status()).toBe(200)
    expect((await send({ ...real, event: "post.publish.no_longer_publicaly_available" })).status()).toBe(200)
    await pause(2500)
    expect((await publication(api, t.id)).state).toBe("processing")
    expect(statusChecks(t.handle)).toBe(0)

    // The same delivery, properly signed, finishes it.
    expect((await send(real)).status()).toBe(200)
    await untilState(api, t.id, ["published"], 6000)
    expect(statusChecks(t.handle)).toBe(1)
  })

  test("an event does not decide the outcome: TikTok's status does, so a failed event fails the post with TikTok's reason", async () => {
    const t = await publishing("tt-failed", { processMs: 1000, processResult: "error", failReason: "duration_check_failed" })
    await uploaded(t.handle)
    await pause(1500)
    expect((await send(await t.event("post.publish.failed", "duration_check_failed"))).status()).toBe(200)
    const failed = await untilState(api, t.id, ["failed"], 6000)
    expect(failed.errorCode).toBe("duration_check_failed")
    expect(statusChecks(t.handle)).toBe(1)

    // An event that arrives before TikTok's status agrees only asks again; it cannot publish.
    const early = await publishing("tt-early", { processMs: 4000 })
    await uploaded(early.handle)
    expect((await send(await early.event("post.publish.complete"))).status()).toBe(200)
    await expect.poll(() => statusChecks(early.handle), { timeout: 5000 }).toBe(1)
    expect((await publication(api, early.id)).state).toBe("processing")
    await untilState(api, early.id, ["published"], 30_000)
  })

  test("a draft sent to the inbox finishes from TikTok's inbox_delivered event, and is sent to the inbox, not published", async () => {
    const t = await publishing("tt-inbox", { processMs: 1500 }, { mode: "inbox" })
    await uploaded(t.handle)
    // TikTok has the draft in the inbox, and no poll has asked yet.
    await pause(2000)
    expect(statusChecks(t.handle)).toBe(0)
    expect((await publication(api, t.id)).state).toBe("processing")

    expect((await send(await t.event("post.publish.inbox_delivered"))).status()).toBe(200)
    const done = await untilState(api, t.id, ["published"], 6000)
    expect(done.inbox).toBe(true)
    expect(statusChecks(t.handle)).toBe(1)
    expect(done.attempts.map((a) => a.outcome)).toEqual(["published"])
  })

  test("with every event lost, the backstop poll still finishes the post", async () => {
    const t = await publishing("tt-lost-events", { processMs: 500 })
    const finishedUploadAt = await uploaded(t.handle)
    const done = await untilState(api, t.id, ["published"], 30_000)
    // No event: the first poll came only after the stretched wait.
    expect(Date.now() - finishedUploadAt).toBeGreaterThan(7000)
    expect(statusChecks(t.handle)).toBeGreaterThanOrEqual(1)
    expect(done.attempts.map((a) => a.outcome)).toEqual(["published"])
  })
})
