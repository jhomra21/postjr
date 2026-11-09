import { type APIRequestContext, type Browser, expect, type Locator, type Page, test as playwrightTest } from "@playwright/test"
import { spawn, type ChildProcess } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { mkdir, rm } from "node:fs/promises"
import { stopProcessTree } from "./process-tree.ts"
import { derivePasswordKey } from "../packages/domain/src/password.ts"

export { expect } from "@playwright/test"

export type { APIRequestContext, APIResponse, Browser, Locator, Page } from "@playwright/test"

const parallelIndex = () => playwrightTest.info().parallelIndex

/** Moves every port the suite listens on, so two checkouts can run it at once: `E2E_PORT_SHIFT=200 bun run e2e`. */
const PORT_SHIFT = Number(process.env.E2E_PORT_SHIFT ?? 0)

const workerPaths = (index: number) => ({
  fake: `http://127.0.0.1:${4320 + PORT_SHIFT + index}`,
  receipts: `${import.meta.dirname}/results/receipts-${index}.jsonl`,
  owner: `results/owner-${index}.json`,
  state: `.state-${index}`,
  port: 8800 + PORT_SHIFT + index,
  providerPort: 4320 + PORT_SHIFT + index,
})

export const FAKE = () => workerPaths(parallelIndex()).fake
export const receiptsFile = () => workerPaths(parallelIndex()).receipts
export const ownerState = () => workerPaths(parallelIndex()).owner
export const uiOwnerState = () => ownerState().replace("owner-", "ui-owner-")
export const stateDir = () => workerPaths(parallelIndex()).state

export const test = playwrightTest.extend<{}, { workerStack: void; baseURL: string; storageState: string }>({
  workerStack: [async ({ playwright }, use, workerInfo) => {
    const index = workerInfo.parallelIndex
    const paths = workerPaths(index)
    await mkdir("results", { recursive: true })
    await rm(paths.receipts, { force: true })

    const fake = spawn("bun", ["fake-provider.ts"], {
      cwd: import.meta.dirname,
      env: { ...process.env, FAKE_PROVIDER_PORT: String(paths.providerPort), RECEIPTS_FILE: paths.receipts },
      windowsHide: true,
      stdio: "ignore",
    })

    const worker: ChildProcess = spawn("bun", ["start-worker.ts", paths.state, String(paths.port)], {
      cwd: import.meta.dirname,
      env: { ...process.env, STAGE: `e2e-${index}`, FAKE_PROVIDER_URL: paths.fake, RECEIPTS_FILE: paths.receipts, E2E_STATE_DIR: paths.state },
      windowsHide: true,
      stdio: "ignore",
    })

    try {
      await expect.poll(async () => {
        try {
          return (await fetch(`http://localhost:${paths.port}/v1/health`)).ok
        } catch {
          return false
        }
      }, { timeout: 180_000 }).toBe(true)
      await stackReady(paths.state, 1)
      const api = await playwright.request.newContext({ baseURL: `http://localhost:${paths.port}` })
      const origin = `http://localhost:${paths.port}`

      const response = await api.post("/api/auth/sign-up/email", {
        data: await passwordAccount(OWNER, origin),
        headers: { origin },
      })

      if (!response.ok()) throw new Error(`Worker ${index} owner signup failed: ${await response.text()}`)
      await api.storageState({ path: paths.owner })
      await api.dispose()
      await use()
    } finally {
      if (worker.pid) await stopProcessTree(worker.pid)

      if (fake.pid) await stopProcessTree(fake.pid)
    }
  }, { scope: "worker", auto: true }],
  baseURL: async ({ workerStack: _workerStack }, use, workerInfo) => {
    await use(`http://localhost:${workerPaths(workerInfo.parallelIndex).port}`)
  },
  storageState: async ({ workerStack: _workerStack }, use, workerInfo) => {
    await use(workerPaths(workerInfo.parallelIndex).owner)
  },
})

/** Overrides the config's saved owner session for contexts that must be signed out. */
export const SIGNED_OUT = { cookies: [], origins: [] }

export const OWNER = { email: "owner@example.com", password: "correct horse battery staple", name: "Owner" }

export const passwordAccount = async (account: typeof OWNER, origin: string) => ({
  ...account, password: await derivePasswordKey(account.password, account.email, origin),
})

export const MINUTE = 60_000

type PublishMode = "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"

export const fake = async (request: APIRequestContext, publish: PublishMode, options: { readback?: "ok" | "down"; retryInMs?: number } = {}) =>
  expect((await request.post(`${FAKE()}/__mode`, { data: { publish, ...options } })).ok()).toBe(true)

export const fakePosts = async (request: APIRequestContext, handle: string) =>
  ((await (await request.get(`${FAKE()}/__posts`)).json()) as { posts: Array<{ handle: string; text: string; images: Array<{ width: number; height: number; mime: string; alt: string }> }> }).posts.filter(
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
  expect((await request.post(`${FAKE()}/__mode`, { data: { handle, ...behavior } })).ok()).toBe(true)

export interface Receipt {
  readonly receivedAt: number
  readonly path: string
  readonly status: number
  readonly handle: string
  readonly idempotencyKey: string | null
}

export const receiptsFor = (handles: ReadonlyArray<string>): Array<Receipt> => {
  const wanted = new Set(handles)

  return readFileSync(receiptsFile(), "utf8")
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
  const lines = readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean)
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

/** A browser context signed in as a new user, whose workspace is empty: for what only a first visit shows. Close the context when done. */
export const freshUser = async (browser: Browser, baseURL: string, viewport = { width: 1440, height: 900 }) => {
  const context = await browser.newContext({
    baseURL,
    storageState: SIGNED_OUT,
    viewport,
    extraHTTPHeaders: { "cf-connecting-ip": `192.0.2.${100 + Math.floor(Math.random() * 150)}` },
  })

  const account = { email: `${unique("fresh")}@example.com`, password: OWNER.password, name: "Ferry" }
  const response = await context.request.post("/api/auth/sign-up/email", { data: await passwordAccount(account, baseURL), headers: { origin: baseURL } })
  expect(response.ok(), await response.text()).toBe(true)

  return { context, request: context.request, page: await context.newPage() }
}

/** Adds accounts to the composer through its "Account or group" menu, then closes the menu. */
export const addAccounts = async (page: Page, ...handles: Array<string>) => {
  const menu = page.getByRole("dialog", { name: "Accounts and groups" })

  for (const handle of handles) {
    // Other tests share the workspace; a live channels refetch can close the menu between two picks.
    if (!(await menu.isVisible())) await page.getByRole("button", { name: "Account or group" }).click()
    await menu.getByRole("checkbox", { name: new RegExp(handle) }).check()
  }

  await page.keyboard.press("Escape")
}

/** Schedules the composer for a local date and time ("2030-06-01T09:30"; "" clears the field) through the split button's menu. */
export const scheduleAt = async (page: Page, at: string) => {
  await page.getByRole("button", { name: "Choose when to post" }).click()
  await page.getByRole("radio", { name: "Schedule…" }).check()
  await page.getByLabel("Publish at").fill(at)
  await page.keyboard.press("Escape")
}

/** Opens the sidebar's account menu, which holds Sign out. */
export const openAccountMenu = (page: Page) => page.getByRole("button", { name: "Account menu" }).click()

/** Resolves when a surface has finished sliding or fading in, so a screenshot shows it at rest. */
export const settled = (surface: Locator) => surface.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))

/** Opens the Add account sheet on a network's own step ("Bluesky", "X", "Test network"). */
export const chooseNetwork = async (page: Page, label: string) => {
  await page.getByRole("button", { name: "Add account" }).click()
  await page.getByRole("button", { name: label, exact: true }).click()
}

/** A post id chosen by the client, as J-Post's create endpoints accept: 26 ULID characters. */
export const clientId = () => `01${crypto.randomUUID().replaceAll("-", "").slice(0, 24).toUpperCase()}`
