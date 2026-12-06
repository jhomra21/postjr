import { type APIRequestContext, type APIResponse, type Browser, type BrowserContext, expect, type Locator, type Page, type PlaywrightWorkerArgs, type Route, test as playwrightTest, type TestInfo } from "@playwright/test"
import { Predicate, Schema } from "effect"
import { execFile, spawn, type ChildProcess } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { appendFile, mkdir, rm } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { join, relative, resolve } from "node:path"
import { stopProcessTree } from "./process-tree.ts"
import { localState } from "./local-state.ts"
import { workerPorts, workerTag } from "./ports.ts"
import { ApiKey, Channel, Post, PublicationDetail } from "../packages/domain/src/api.ts"
import { derivePasswordKey } from "../packages/domain/src/password.ts"

export { expect } from "@playwright/test"

export type { APIRequestContext, APIResponse, Browser, Locator, Page } from "@playwright/test"

type StorageState = Awaited<ReturnType<APIRequestContext["storageState"]>>

/** The `playwright` fixture: the library itself, for opening request contexts outside the owner's session. */
export type Playwright = PlaywrightWorkerArgs["playwright"]

export const parallelIndex = () => playwrightTest.info().parallelIndex

export { PORT_SHIFT, workerTag } from "./ports.ts"

const workerPaths = (index: number) => ({
  fake: `http://127.0.0.1:${workerPorts(index).provider}`,
  receipts: `${import.meta.dirname}/results/receipts-${workerTag(index)}.jsonl`,
  state: `.state-${workerTag(index)}`,
  port: workerPorts(index).worker,
  providerPort: workerPorts(index).provider,
})

export const FAKE = () => workerPaths(parallelIndex()).fake
export const receiptsFile = () => workerPaths(parallelIndex()).receipts
export const stateDir = () => workerPaths(parallelIndex()).state

/** The local D1 and R2 files of this worker's stack (local-state.ts). */
export const localDb = () => localState(stateDir())

const sessions = new WeakMap<TestInfo, StorageState>()

/** The signed-in session of the running test's own workspace (see the `storageState` fixture): for a context the test opens itself, e.g. at another width. */
export const workspaceState = () => {
  const session = sessions.get(playwrightTest.info())

  if (!session) throw new Error("this test has no workspace session: it runs outside the storageState fixture")

  return session
}

/** The drafts rail starts open only from 1536px wide (so the editor keeps its width), but most specs read its rows at a smaller window: they start with it open, unless a spec has already set it. */
const openRail = (context: BrowserContext) =>
  context.addInitScript(() => {
    if (localStorage.getItem("j-post.drafts-rail") === null) localStorage.setItem("j-post.drafts-rail", "1")
  })

const coveragePages = new Set<Page>()
const coverageSessions = new Map<Page, Awaited<ReturnType<BrowserContext["newCDPSession"]>>>()
const mapRunTag = process.env.E2E_MAP_RUN_ID ?? "uninitialized"
let activeSpec: string | undefined
const sourceAssets = new Map<string, { sourceFiles: Array<string> }>()

const sourceAsset = (filename: string, mapPath: string) => {
  const cached = sourceAssets.get(filename)

  if (cached) return cached

  const mapContent = readFileSync(mapPath, "utf8")

  const sourceMap = Schema.decodeUnknownSync(Schema.Struct({
    sources: Schema.Array(Schema.String),
    sourceRoot: Schema.optional(Schema.String),
  }))(JSON.parse(mapContent))

  const asset = {
    sourceFiles: sourceMap.sources.map((source) =>
      relative(resolve(import.meta.dirname, ".."), resolve(import.meta.dirname, "../apps/web/dist/assets", sourceMap.sourceRoot ?? "", source)).replace(/\\/g, "/"),
    ),
  }

  sourceAssets.set(filename, asset)

  return asset
}

const beginCoverage = async (page: Page, spec: string) => {
  if (!process.env.E2E_MAP || coveragePages.has(page)) return

  coveragePages.add(page)
  let session: Awaited<ReturnType<BrowserContext["newCDPSession"]>> | undefined

  try {
    session = await page.context().newCDPSession(page)
    await session.send("Profiler.enable")
    await session.send("Profiler.startPreciseCoverage", { callCount: true, detailed: true })
  } catch (error) {
    coveragePages.delete(page)

    if (session) await session.detach().catch(() => {})

    if (page.isClosed() || String(error).includes("Target.attachToTarget")) return

    throw error
  }

  if (!session) return
  coverageSessions.set(page, session)

  const originalClose = page.close.bind(page)
  page.close = async (...args: Parameters<Page["close"]>) => {
    await finishCoverage(page, session, spec)

    return originalClose(...args)
  }
}

const finishCoverage = async (page: Page, session: Awaited<ReturnType<BrowserContext["newCDPSession"]>>, spec: string) => {
  try {
    const { result } = await session.send("Profiler.takePreciseCoverage")
    const loadedAssets = await page.evaluate(() => performance.getEntriesByType("resource").map((entry) => entry.name)).catch(() => [])

    // Source maps identify modules per bundle, not which module callbacks ran; loaded bundles are the conservative unit.
    const usedAssets = new Set([
      ...result.filter((script) => script.functions.some((fn) => fn.ranges.some((range) => range.count > 0))).map((script) => script.url),
      ...loadedAssets,
    ])

    for (const url of usedAssets) {

      if (!url.includes("/assets/") || !url.includes("localhost")) continue

      const assetPath = decodeURIComponent(new URL(url).pathname.replace(/^\/+/, ""))
      const snapshot = resolve(import.meta.dirname, "results", `map-sources-${mapRunTag}`, assetPath)
      const filename = existsSync(snapshot) ? snapshot : resolve(import.meta.dirname, "../apps/web/dist", assetPath)
      const mapPath = `${filename}.map`

      if (!existsSync(mapPath)) continue

      const asset = sourceAsset(filename, mapPath)

      for (const sourceFile of asset.sourceFiles) {
        if (sourceFile.startsWith("apps/web/src/")) {
          coverageResult.set(sourceFile, (coverageResult.get(sourceFile) ?? new Set()).add(spec))
        }
      }
    }
  } finally {
    await session.detach().catch(() => {})
    coveragePages.delete(page)
    coverageSessions.delete(page)
  }
}

const coverageResult = new Map<string, Set<string>>()

const instrumentContext = (context: BrowserContext, spec: string) => {
  const originalClose = context.close.bind(context)
  context.close = async (...args: Parameters<BrowserContext["close"]>) => {
    for (const page of context.pages()) {
      const session = coverageSessions.get(page)

      if (session) await finishCoverage(page, session, spec)
    }

    return originalClose(...args)
  }

  const originalNewPage = context.newPage.bind(context)
  context.newPage = async (...args: Parameters<BrowserContext["newPage"]>) => {
    const page = await originalNewPage(...args)

    await beginCoverage(page, spec)

    return page
  }

  context.on("page", (page) => { void beginCoverage(page, spec) })

  return context
}

export const test = playwrightTest.extend<{ coverage: void; storageState: StorageState }, { workerStack: void; baseURL: string }>({
  coverage: [async ({ browser, context }, use, testInfo) => {
    if (!process.env.E2E_MAP) return use()

    activeSpec = testInfo.file.split(/[\\/]/).pop()
    const originalNewContext = browser.newContext.bind(browser)
    const originalNewPage = browser.newPage.bind(browser)

    const instrumentedNewContext = async (...args: Parameters<Browser["newContext"]>) => {
      const opened = await originalNewContext(...args)
      instrumentContext(opened, activeSpec!)

      for (const page of opened.pages()) await beginCoverage(page, activeSpec!)

      return opened
    }

    const instrumentedNewPage = async (...args: Parameters<Browser["newPage"]>) => {
      const page = await originalNewPage(...args)

      await beginCoverage(page, activeSpec!)

      return page
    }

    // SAFETY: this wrapper preserves Browser.newContext's arguments and returns its context type.
    browser.newContext = instrumentedNewContext
    browser.newPage = instrumentedNewPage
    instrumentContext(context, activeSpec!)

    for (const page of context.pages()) await beginCoverage(page, activeSpec!)

    try {
      await use()
    } finally {
      for (const page of coveragePages) {
        const session = coverageSessions.get(page)

        if (session) await finishCoverage(page, session, activeSpec!)
      }

      browser.newContext = originalNewContext
      browser.newPage = originalNewPage
      const part = [...coverageResult].flatMap(([file, specs]) => [...specs].map((spec) => ({ file, spec })))

      if (part.length) await appendFile(`${import.meta.dirname}/results/map-worker-${mapRunTag}-${testInfo.workerIndex}.jsonl`, `${JSON.stringify(part)}\n`)

      if (activeSpec && testInfo.status !== "skipped") {
        await appendFile(`${import.meta.dirname}/results/map-specs-${mapRunTag}-${testInfo.workerIndex}.jsonl`, `${JSON.stringify(activeSpec)}\n`)
      }

      coverageResult.clear()
      activeSpec = undefined
    }
  }, { auto: true }],
  context: async ({ context }, use) => {
    await openRail(context)
    await use(context)
  },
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
      // The fake network starts beside the Worker and is not awaited by it: a first test must not reach it before it listens.
      await expect.poll(() => fetch(`${paths.fake}/health`).then((r) => r.ok, () => false), { timeout: 30_000 }).toBe(true)
      const api = await playwright.request.newContext({ baseURL: `http://localhost:${paths.port}` })
      // The fixed account that sign-in, password and passkey specs use; every test's own workspace is the `storageState` fixture's.
      await signUp(api, `http://localhost:${paths.port}`, OWNER)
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
  // Every test signs a new user up by API, so its `page` and `request` start in a workspace nothing else has touched.
  storageState: async ({ playwright, baseURL }, use, testInfo) => {
    const api = await playwright.request.newContext({ baseURL })
    await signUp(api, baseURL!, newAccount("ws"), { quick: true })
    const state = await api.storageState()
    await api.dispose()
    sessions.set(testInfo, state)
    await use(state)
  },
})

/** Overrides the config's saved owner session for contexts that must be signed out. */
export const SIGNED_OUT = { cookies: [], origins: [] }

export const OWNER = { email: "owner@example.com", password: "correct horse battery staple", name: "Owner" }

export const passwordAccount = async (account: typeof OWNER, origin: string) => ({
  ...account, password: await derivePasswordKey(account.password, account.email, origin),
})

export const MINUTE = 60_000

/** Reads a JSON body (an API or a page response) through its schema: a body off the contract fails here, naming the field, not at a later assertion. */
export const json = async <S extends Schema.ConstraintDecoder<unknown>>(response: Pick<APIResponse, "json">, schema: S): Promise<S["Type"]> =>
  Schema.decodeUnknownSync(schema)(await response.json())

/** One JSON line, read through its schema. */
export const jsonLine = <S extends Schema.ConstraintDecoder<unknown>>(schema: S): ((line: string) => S["Type"]) => Schema.decodeUnknownSync(Schema.fromJsonString(schema))

/** What a connect endpoint answers: the consent page to send the browser to. */
export const ConsentUrl = Schema.Struct({ url: Schema.String })

/** What POST /v1/api-keys answers: the key, with its secret this once. */
export const CreatedKey = Schema.Struct({ ...ApiKey.fields, key: Schema.String })

/** What the fake network records of a published post (e2e/fake-provider.ts). */
export const FakePost = Schema.Struct({
  handle: Schema.String,
  text: Schema.String,
  images: Schema.Array(Schema.Struct({ width: Schema.Finite, height: Schema.Finite, mime: Schema.String, alt: Schema.String, bytes: Schema.Finite })),
})

type PublishMode = "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"

/** What `fake` last set for each test's request, which `connectFake` applies to accounts connected afterwards. */
const workspaceModes = new WeakMap<APIRequestContext, FakeBehavior>()

/** Sets how the fake network answers every account of the caller's workspace, those connected later included. Other workspaces keep their own. */
export const fake = async (request: APIRequestContext, publish: PublishMode, options: { readback?: "ok" | "down"; retryInMs?: number } = {}) => {
  const behavior = { publish, ...options }
  workspaceModes.set(request, behavior)
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  await Promise.all(channels.map((channel) => fakeFor(request, channel.handle, behavior)))
}

/** The fake network's posts for one handle that fit `schema`: each fake (Threads, TikTok, X...) records its own shape. */
export const fakePostsOf = async <S extends Schema.ConstraintDecoder<{ readonly handle: string }>>(request: APIRequestContext, handle: string, schema: S): Promise<Array<S["Type"]>> => {
  const { posts } = await json(await request.get(`${FAKE()}/__posts`), Schema.Struct({ posts: Schema.Array(Schema.Unknown) }))

  return posts.filter(Schema.is(schema)).filter((p) => p.handle === handle)
}

export const fakePosts = (request: APIRequestContext, handle: string) => fakePostsOf(request, handle, FakePost)

export interface FakeBehavior {
  readonly publish?: PublishMode
  readonly readback?: "ok" | "down"
  readonly retryInMs?: number
  /** timeout-after: record the post this long after the request, once the client has given up, instead of at once. */
  readonly lateMs?: number
  /** Hold each publish and delete response this long. */
  readonly delayMs?: number
  /** Hold each health check (GET /me) this long; the verdict is decided when it arrives. */
  readonly healthDelayMs?: number
  /** "unavailable": health checks (GET /me) answer 503 while the token stays good. */
  readonly health?: "ok" | "unavailable"
  /** Park each describe call under this id until `releaseDescribe`; "" clears the hold. */
  readonly describeHold?: string
  /** X: hold each refresh-token answer this long. */
  readonly refreshDelayMs?: number
  /** Answer 202 with a container that finishes after this long. */
  readonly processMs?: number
  readonly processResult?: "finished" | "error"
  /** Threads and Instagram: how long a newly issued token lasts, in seconds, and the 24-hour post quota. */
  readonly tokenTtlS?: number
  readonly quotaTotal?: number
  /** Instagram: how many Instagram accounts the login shares (default 1). */
  readonly igAccounts?: number
  /** Instagram: refuse comments, as a login configuration without instagram_manage_comments does. */
  readonly commentsRefused?: boolean
  /** TikTok and X: the scopes a consent grants (by default what PostJr asks for). */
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
  readonly urlOwnership?: "verified" | "unverified"
  readonly readsRefused?: boolean
  /** TikTok: hold video reads under this id until `releaseRead`. */
  readonly readsHold?: string
  /** X: see e2e/fake/x.ts. */
  readonly lagMs?: number
  readonly backdateMs?: number
  readonly xUpload?: "ok" | "lose-append-answer" | "lose-finalize-answer"
  readonly credits?: "ok" | "depleted"
  /** X, Bluesky and Mastodon: refuse the Nth post the handle sends (a thread fails at that part); 0 refuses none. */
  readonly rejectNth?: number
}

export const fakeFor = async (request: APIRequestContext, handle: string, behavior: FakeBehavior) =>
  expect((await request.post(`${FAKE()}/__mode`, { data: { handle, ...behavior } })).ok()).toBe(true)

/** How the fake model answers the caller's workspace: "error" refuses, `describeDelayMs` slows each answer, `describeHold` parks it. Other workspaces are not affected. */
export const describeFor = async (request: APIRequestContext, behavior: { readonly describe?: "ok" | "error"; readonly describeDelayMs?: number; readonly describeHold?: string }) => {
  const { workspaceId } = await json(await request.get("/v1/me"), Schema.Struct({ workspaceId: Schema.String }))

  return fakeFor(request, workspaceId, behavior)
}

/** Holds the caller's describe calls under `id` until `releaseDescribe`; pass "" to clear it. */
export const holdDescribe = (request: APIRequestContext, id: string) => describeFor(request, { describeHold: id })

/** Waits until a describe call is parked under `id`. */
export const describeArrived = (request: APIRequestContext, id: string) =>
  expect.poll(async () => (await json(await request.get(`${FAKE()}/__describe/held?id=${id}`), Schema.Struct({ count: Schema.Finite }))).count).toBeGreaterThanOrEqual(1)

export const releaseDescribe = async (request: APIRequestContext, id: string) =>
  expect((await request.post(`${FAKE()}/__describe/release`, { data: { id } })).ok()).toBe(true)

export const readArrived = (request: APIRequestContext, id: string) =>
  expect.poll(async () => (await json(await request.get(`${FAKE()}/__reads/held?id=${id}`), Schema.Struct({ count: Schema.Finite }))).count).toBeGreaterThanOrEqual(1)

export const releaseRead = async (request: APIRequestContext, id: string) =>
  expect((await request.post(`${FAKE()}/__reads/release`, { data: { id } })).ok()).toBe(true)

/** One line of the receipts file: a call the fake network took. Each fake adds its own fields; mail and describe calls name no handle. */
export const Receipt = Schema.Struct({
  receivedAt: Schema.Finite,
  path: Schema.String,
  status: Schema.Finite,
  handle: Schema.optional(Schema.NullOr(Schema.String)),
  idempotencyKey: Schema.optional(Schema.NullOr(Schema.String)),
})

export type Receipt = typeof Receipt.Type

export const receiptsFor = (handles: ReadonlyArray<string>): Array<Receipt> => {
  const wanted = new Set(handles)

  return readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Receipt)).filter((r) => wanted.has(r.handle ?? ""))
}

/**
 * Fires the Worker's catch-up run (sweep and claim, no maintenance) as if the clock read `time`, for every workspace on the stack.
 * Only a spec that tests the cron itself uses it; every other spec fires its own workspace's alarm with `tick`.
 */
export const tickAll = async (request: APIRequestContext, time: number) =>
  expect((await request.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent("* * * * *")}&time=${time}`)).ok()).toBe(true)

/** The same catch-up for the caller's workspace alone. */
export const tick = async (request: APIRequestContext, time: number) => {
  await fireAlarm(request, time)
}

const Alarm = Schema.Struct({ ranAt: Schema.Finite, armed: Schema.NullOr(Schema.Finite) })

/**
 * Runs the caller's workspace alarm (claims and sweeps, feed checks, its retry after a failure) as if the clock read `time`,
 * by default the time it is armed for: "move to the alarm". Answers when it is armed next. The clock moves for this one run only:
 * nothing is shared with other workspaces, so a spec never waits for the real one, and none leaks its time into another.
 */
export const fireAlarm = async (request: APIRequestContext, time?: number) => {
  const response = await request.post("/v1/__test/alarm", { data: { time } })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Alarm)
}

/** When the caller's workspace alarm is armed, or null. */
export const armedAlarm = async (request: APIRequestContext) =>
  (await json(await request.get("/v1/__test/alarm"), Schema.Struct({ armed: Schema.NullOr(Schema.Finite) }))).armed

/** The waits a spec may set for its own workspace (apps/worker/src/test-timings.ts); the others keep the suite's settings. */
export interface Timings {
  readonly providerTimeoutMs?: number
  readonly reconcileMs?: number
  readonly unconfirmedPatienceMs?: number
  readonly alarmRetryMs?: number
  readonly channelLeaseMs?: number
  readonly uploadLinkTtlMs?: number
}

/** Sets the caller's workspace's waits, replacing any set before. The workspace is the test's own, so nothing leaks into another test. */
export const setTimings = async (request: APIRequestContext, timings: Timings) => {
  const response = await request.post("/v1/__test/timings", { data: timings })

  expect(response.ok(), await response.text()).toBe(true)
}

const Idle = Schema.Struct({ idle: Schema.Boolean })

/** Resolves once nothing the caller's workspace owns can still run (alarm unarmed or in the future, no copy claimed or publishing, no look due). */
export const untilIdle = (request: APIRequestContext, timeout = 30_000) =>
  expect.poll(async () => (await json(await request.get("/v1/__test/timings"), Idle)).idle, { timeout, message: "the workspace never went idle" }).toBe(true)


/** A fresh fake channel per test keeps posts and receipts apart. */
export const connectFake = async (request: APIRequestContext, handle: string) => {
  const response = await request.post("/v1/channels/fake", { data: { handle } })
  expect(response.ok(), await response.text()).toBe(true)
  const mode = workspaceModes.get(request)

  if (mode) await fakeFor(request, handle, mode)

  return json(response, Channel)
}

export const createPost = async (request: APIRequestContext, body: string, media: Array<{ assetId: string; alt: string }> = []) => {
  const response = await request.post("/v1/posts", { data: { body, media } })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Post)
}

export const schedule = async (request: APIRequestContext, postId: string, channelIds: Array<string>, dueAt?: number) => {
  const response = await request.post(`/v1/posts/${postId}/schedule`, { data: { channelIds, dueAt } })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Post)
}

export type PublicationView = typeof PublicationDetail.Type

export const publication = (request: APIRequestContext, id: string) => request.get(`/v1/publications/${id}`).then((r) => json(r, PublicationDetail))

export const untilState = async (request: APIRequestContext, id: string, states: Array<string>, timeout = 45_000) => {
  await expect.poll(async () => (await publication(request, id)).state, { timeout }).toMatch(new RegExp(`^(${states.join("|")})$`))

  return publication(request, id)
}

/**
 * Replaces the page's live socket with one that says nothing until `hint()`, which makes the app refetch what an
 * event names, as a real event does. A focus change no longer does that: short absences keep the data.
 */
export const quietEvents = async (page: Page) => {
  const sockets: Array<import("@playwright/test").WebSocketRoute> = []
  await page.routeWebSocket("**/v1/events", (socket) => void sockets.push(socket))

  return { hint: () => sockets.at(-1)?.send(JSON.stringify([{ type: "refresh" }])) }
}

/** Far enough ahead that the workspace alarm, which runs on the real clock, never claims it during a test. */
export const later = (minutes = 120) => Date.now() + minutes * MINUTE

/**
 * A fixed wait. Negative assertions use it to say nothing happens within `ms`;
 * the race specs use it to let an in-flight request reach the fake before the
 * test acts. A wait for an observable state polls it instead (expect.poll, untilState).
 */
export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Holds every request the filter accepts until `release()`, so a test asserts a pending state for as long as it needs and a loaded
 * machine cannot end the hold early. Held requests then continue, or `fulfill` answers them. `seen` lists what was held.
 */
export const holdRequests = async (page: Page, accepts: (method: string, path: string) => boolean, fulfill?: (route: Route) => Promise<void>) => {
  const seen: Array<string> = []
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))

  await page.route("**/*", async (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())

    if (!accepts(request.method(), pathname)) return route.fallback()
    seen.push(`${request.method()} ${pathname}`)
    await gate

    if (fulfill) return fulfill(route)
    await route.continue().catch(() => undefined)
  })

  return { seen, release }
}

const DESIGN_DIR = fileURLToPath(new URL("results/design/", import.meta.url))

/** The path of a design-review screenshot under e2e/results/design/<folder>/ (gitignored; the suite never writes into docs/). Creates the folder. */
export const designPath = async (folder: string, name: string) => {
  const dir = join(DESIGN_DIR, folder)
  await mkdir(dir, { recursive: true })

  return join(dir, name)
}

/** Saves a design-review screenshot under e2e/results/design/<folder>/. */
export const designShot = async (page: Page, folder: string, name: string, fullPage = false) =>
  page.screenshot({ path: await designPath(folder, name), fullPage })

/** Resolves once no dialog or popover is open: keys.ts drops a key pressed while one is (selector from apps/web/src/keys.ts:16). */
export const keysFree = (page: Page) => expect(page.locator("dialog[open]:not([data-state=closed]), [data-slot=popover-content][data-state=open]")).toHaveCount(0)

/** Attaches the handle's receipts whole, every field the fake wrote, and returns them typed. */
export const attachReceipts = async (handle: string) => {
  const lines = readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean)
  const mine = lines.filter((l) => jsonLine(Receipt)(l).handle === handle)
  await test.info().attach(`receipts-${handle}.json`, { body: JSON.stringify(mine.map((l) => JSON.parse(l)), null, 2), contentType: "application/json" })

  return mine.map(jsonLine(Receipt))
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
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT, viewport, extraHTTPHeaders: { "cf-connecting-ip": randomAddress() } })

  await openRail(context)
  await signUp(context.request, baseURL, newAccount("fresh", { name: "Ferry" }))

  return { context, request: context.request, page: await context.newPage() }
}

/** Sign-in limits count per address, so each new user comes from its own. */
export const randomAddress = () => `192.0.2.${100 + Math.floor(Math.random() * 150)}`

export const newAccount = (label: string, overrides: Partial<typeof OWNER> = {}) => ({ ...OWNER, email: `${unique(label)}@example.com`, ...overrides })

/**
 * Signs `account` up through `request`, whose cookies become its session, and answers the account. The one place the suite calls
 * sign-up. `quick` skips the 600,000-round key derivation (the server takes any 43-character key): for a user nobody signs in as again.
 */
export const signUp = async (request: APIRequestContext, baseURL: string, account = newAccount("user"), { quick = false, address = randomAddress() } = {}) => {
  const password = quick ? "q".repeat(43) : (await passwordAccount(account, baseURL)).password
  const response = await request.post("/api/auth/sign-up/email", { data: { ...account, password }, headers: { origin: baseURL, "cf-connecting-ip": address } })
  expect(response.ok(), await response.text()).toBe(true)

  return account
}

/** Adds accounts to the composer through its "Add account" menu, then closes the menu. */
export const addAccounts = async (page: Page, ...handles: Array<string>) => {
  const menu = page.getByRole("dialog", { name: "Accounts and groups" })

  for (const handle of handles) {
    if (!(await menu.isVisible())) await page.getByRole("button", { name: /Choose accounts|Add recipient/ }).click()
    await menu.getByRole("checkbox", { name: new RegExp(handle) }).check()
  }

  await page.keyboard.press("Escape")
  await expect(menu).toBeHidden()
}

/** Sets the composer's time to a local date and time ("2030-06-01T09:30"; "" clears the field) in the time panel, then closes it. The send control then reads "Schedule · …". */
export const scheduleAt = async (page: Page, at: string) => {
  await page.getByTestId("time-trigger").click()
  await page.getByLabel("Publish at").fill(at)
  await page.keyboard.press("Escape")
}

/** The composer's "Post now": the primary action while no time is chosen. */
export const postNowButton = (page: Page) => page.getByRole("button", { name: "Post now", exact: true })

/** Publishes the composer's post at once: one press of "Post now". */
export const postNow = (page: Page) => postNowButton(page).click()

/** Gives one account its own text: opens its version tab and presses "Customize text". */
export const customizeFor = async (page: Page, handle: string | RegExp) => {
  await page.getByRole("tab", { name: handle }).click()
  await page.getByRole("button", { name: "Customize text" }).click()
}

/** Opens the sidebar's account menu, which holds Sign out. */
export const openAccountMenu = (page: Page) => page.getByRole("button", { name: "Account menu" }).click()

/** Resolves when a surface has finished sliding or fading in, so a screenshot shows it at rest. */
export const settled = (surface: Locator) => surface.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))

/** Picks a network in the Add account sheet: one that signs in on its own page ("X") goes straight there; "Bluesky" and "Test network" open their form. */
export const chooseNetwork = async (page: Page, label: string) => {
  await page.getByRole("button", { name: "Add account" }).click()
  await page.getByRole("button", { name: label, exact: true }).click()
}

const CLI = fileURLToPath(new URL("../apps/cli/src/main.ts", import.meta.url))

/** Runs `postjr` as a script would, as a child process with its config from `env`; `input` goes to its stdin. */
export const runCli = (args: ReadonlyArray<string>, env: Record<string, string>, input?: string) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    const child = execFile("bun", [CLI, ...args], { env: { ...process.env, ...env } }, (error, stdout, stderr) =>
      resolve({ code: error ? (Predicate.isNumber(error.code) ? error.code : 1) : 0, stdout, stderr }),
    )

    child.stdin?.end(input ?? "")
  })

/** A post id chosen by the client, as PostJr's create endpoints accept: 26 ULID characters. */
export const clientId = () => `01${crypto.randomUUID().replaceAll("-", "").slice(0, 24).toUpperCase()}`
