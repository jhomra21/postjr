import { type APIRequestContext, expect, test } from "@playwright/test"
import { existsSync, readFileSync } from "node:fs"
import { derivePasswordKey } from "../packages/domain/src/password.ts"

const FAKE = "http://127.0.0.1:4311"
/** Overrides the config's saved owner session for contexts that must be signed out. */
export const SIGNED_OUT = { cookies: [], origins: [] }

export const OWNER = { email: "owner@example.com", password: "correct horse battery staple", name: "Owner" }
export const passwordAccount = async (account: typeof OWNER, origin: string) => ({
  ...account, password: await derivePasswordKey(account.password, account.email, origin),
})
export const MINUTE = 60_000

type PublishMode = "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"

export const fake = async (request: APIRequestContext, publish: PublishMode, options: { readback?: "ok" | "down"; retryInMs?: number } = {}) =>
  expect((await request.post(`${FAKE}/__mode`, { data: { publish, ...options } })).ok()).toBe(true)

export const fakePosts = async (request: APIRequestContext, handle: string) =>
  ((await (await request.get(`${FAKE}/__posts`)).json()) as { posts: Array<{ handle: string; text: string; images: Array<{ width: number; height: number; mime: string; alt: string }> }> }).posts.filter(
    (p) => p.handle === handle,
  )

export interface FakeBehavior {
  readonly publish?: PublishMode
  readonly readback?: "ok" | "down"
  readonly retryInMs?: number
  /** Hold each publish and delete response this long. */
  readonly delayMs?: number
  /** Answer 202 with a container that finishes after this long. */
  readonly processMs?: number
  readonly processResult?: "finished" | "error"
  /** Threads and Instagram: how long a newly issued token lasts, in seconds, and the 24-hour post quota. */
  readonly tokenTtlS?: number
  readonly quotaTotal?: number
  /** Instagram: how many Instagram accounts the handle's Facebook Pages carry (default 1), and whether deleting is allowed. */
  readonly igAccounts?: number
  readonly canDelete?: boolean
  /** TikTok and X: the scopes a consent grants (by default what J-Post asks for). */
  readonly scopes?: string
  /** TikTok: see e2e/fake/tiktok.ts. */
  readonly account?: "private" | "public"
  readonly audited?: boolean
  readonly maxDurationSec?: number
  readonly creatorError?: string | null
  readonly dailyCap?: number
  readonly upload?: "ok" | "lose-chunk-answer" | "lose-final-answer" | "expired"
  readonly failReason?: string
  readonly refreshTtlS?: number
  /** X: see e2e/fake/x.ts. */
  readonly lagMs?: number
  readonly xUpload?: "ok" | "lose-append-answer" | "lose-finalize-answer"
  readonly credits?: "ok" | "depleted"
}

export const fakeFor = async (request: APIRequestContext, handle: string, behavior: FakeBehavior) =>
  expect((await request.post(`${FAKE}/__mode`, { data: { handle, ...behavior } })).ok()).toBe(true)

export interface Receipt {
  readonly receivedAt: number
  readonly path: string
  readonly status: number
  readonly handle: string
  readonly idempotencyKey: string | null
}

export const receiptsFor = (handles: ReadonlyArray<string>): Array<Receipt> => {
  const wanted = new Set(handles)
  return readFileSync(`${import.meta.dirname}/results/receipts.jsonl`, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Receipt)
    .filter((r) => wanted.has(r.handle))
}

/** Fires a catch-up run (sweep and claim, no maintenance) as if the clock read `time`. */
export const tick = async (request: APIRequestContext, time: number) =>
  expect((await request.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent("* * * * *")}&time=${time}`)).ok()).toBe(true)

/** A fresh fake channel per test keeps posts and receipts apart. */
export const connectFake = async (request: APIRequestContext, handle: string) => {
  const response = await request.post("/v1/channels/fake", { data: { handle } })
  expect(response.ok(), await response.text()).toBe(true)
  return (await response.json()) as { id: string }
}

export const createPost = async (request: APIRequestContext, body: string, media: Array<{ assetId: string; alt: string }> = []) => {
  const response = await request.post("/v1/posts", { data: { body, media } })
  expect(response.ok(), await response.text()).toBe(true)
  return (await response.json()) as { id: string }
}

export const schedule = async (request: APIRequestContext, postId: string, channelIds: Array<string>, dueAt?: number) => {
  const response = await request.post(`/v1/posts/${postId}/schedule`, { data: { channelIds, dueAt } })
  expect(response.ok(), await response.text()).toBe(true)
  return (await response.json()) as { publications: Array<{ id: string; channelId: string; state: string; dueAt: number }> }
}

export interface PublicationView {
  id: string
  postId: string
  state: string
  attemptCount: number
  dueAt: number
  externalUrl: string | null
  deletion: "pending" | "deleted" | "failed" | null
  errorCode: string | null
  errorMessage: string | null
  attempts: Array<{ outcome: string | null }>
}

export const publication = async (request: APIRequestContext, id: string) =>
  (await (await request.get(`/v1/publications/${id}`)).json()) as PublicationView

export const untilState = async (request: APIRequestContext, id: string, states: Array<string>, timeout = 20_000) => {
  await expect.poll(async () => (await publication(request, id)).state, { timeout }).toMatch(new RegExp(`^(${states.join("|")})$`))
  return publication(request, id)
}

/** Far enough ahead that the workspace alarm, which runs on the real clock, never claims it during a test. */
export const later = (minutes = 120) => Date.now() + minutes * MINUTE

export const attachReceipts = async (handle: string) => {
  const lines = readFileSync(`${import.meta.dirname}/results/receipts.jsonl`, "utf8").split("\n").filter(Boolean)
  const mine = lines.map((l) => JSON.parse(l)).filter((r) => r.handle === handle)
  await test.info().attach(`receipts-${handle}.json`, { body: JSON.stringify(mine, null, 2), contentType: "application/json" })
  return mine as Array<{ status: number; idempotencyKey: string }>
}

/**
 * Waits until the local stack has finished starting `times` times. The Worker
 * answers before the queue consumer registers, and the local broker drops
 * messages sent in that gap.
 */
export const stackReady = (stateDir: string, times: number) =>
  expect.poll(() => startsLogged(stateDir), { timeout: 120_000, intervals: [500] }).toBeGreaterThanOrEqual(times)

export const startsLogged = (stateDir: string) => {
  const log = `${import.meta.dirname}/${stateDir}/dev.log`
  return existsSync(log) ? (readFileSync(log, "utf8").match(/Done:/g) ?? []).length : 0
}

export const unique = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 8)}`

/** A post id chosen by the client, as J-Post's create endpoints accept: 26 ULID characters. */
export const clientId = () => `01${crypto.randomUUID().replaceAll("-", "").slice(0, 24).toUpperCase()}`
