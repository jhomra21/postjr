import { type APIRequestContext, expect, test } from "@playwright/test"
import { existsSync, readFileSync } from "node:fs"

const FAKE = "http://127.0.0.1:4311"
/** Overrides the config's saved owner session for contexts that must be signed out. */
export const SIGNED_OUT = { cookies: [], origins: [] }

export const OWNER = { email: "owner@example.com", password: "correct horse battery staple", name: "Owner" }
const MINUTE = 60_000

type PublishMode = "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"

export const fake = async (request: APIRequestContext, publish: PublishMode, options: { readback?: "ok" | "down"; retryInMs?: number } = {}) =>
  expect((await request.post(`${FAKE}/__mode`, { data: { publish, ...options } })).ok()).toBe(true)

export const fakePosts = async (request: APIRequestContext, handle: string) =>
  ((await (await request.get(`${FAKE}/__posts`)).json()) as { posts: Array<{ handle: string; text: string; images: Array<{ width: number; height: number; mime: string; alt: string }> }> }).posts.filter(
    (p) => p.handle === handle,
  )

/** Fires the Worker's cron handler as if it ran at `time`. */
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
  return (await response.json()) as { publications: Array<{ id: string; state: string; dueAt: number }> }
}

export interface PublicationView {
  id: string
  state: string
  attemptCount: number
  dueAt: number
  externalUrl: string | null
  errorCode: string | null
  errorMessage: string | null
  attempts: Array<{ outcome: string | null }>
}

export const publication = async (request: APIRequestContext, id: string) =>
  (await (await request.get(`/v1/publications/${id}`)).json()) as PublicationView

export const untilState = async (request: APIRequestContext, id: string, states: Array<string>) => {
  await expect.poll(async () => (await publication(request, id)).state, { timeout: 20_000 }).toMatch(new RegExp(`^(${states.join("|")})$`))
  return publication(request, id)
}

/** Far enough ahead that the automatic every-minute cron never claims it first. */
export const later = (minutes = 120) => Date.now() + minutes * MINUTE

/** Attaches the fake network's receipts for this test's handle to the report. */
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

/** How many times the stack in `stateDir` has finished starting. */
export const startsLogged = (stateDir: string) => {
  const log = `${import.meta.dirname}/${stateDir}/dev.log`
  return existsSync(log) ? (readFileSync(log, "utf8").match(/Done:/g) ?? []).length : 0
}

export const unique = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 8)}`
