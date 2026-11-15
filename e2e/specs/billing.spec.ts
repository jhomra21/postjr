/**
 * Billing and plan limits, against a second instance that has Stripe on (its own D1, started with a key) and the fake
 * network's Stripe (e2e/fake/stripe.ts). The main stack has no key, so the rest of the suite runs with billing off.
 * Every subscription change reaches PostJr as a signed webhook; nothing here writes the table directly.
 *
 * Failure modes guarded against:
 * - billing on a server with no key: a workspace is refused, or the webhook route answers (it must be 404)
 * - a workspace with no plan can connect an account or schedule a post, or is told it needs a plan in no plain words
 * - Checkout is created without the 7-day trial, without a card always collected, without the workspace on it, or twice for a plan already running
 * - the trial is not on the workspace after Checkout completes (the webhooks do not write the row), or a second trial is offered after one was used
 * - a card that already had a free trial on another workspace gets a second one, or its subscription is left running instead of cancelled, or the first workspace's trial is touched, or the same card cannot then start the plan without a trial
 * - a 7th account connects, or the limit blocks reconnecting an account already counted, or a disconnected account still counts
 * - a trial that becomes active, or a failed payment, is not read from the webhook (status, dates)
 * - a failed payment closes scheduling at once instead of after 7 days, or never closes it
 * - after the grace a workspace can still schedule or connect, or a post already scheduled stops publishing, or a published copy is touched
 * - a cancelled plan can schedule or connect
 * - the same event delivered twice is applied twice; a stale event overwrites a newer state
 * - a badly signed, unsigned or old-timestamp webhook changes anything, or is answered 200
 * - a series keeps creating occurrences after its plan ends, or its already scheduled copy stops publishing, or it does not resume (or resumes with a burst of missed days) when the plan returns
 * - an exempt workspace is refused whatever its subscription says
 * - deleting an account with a subscription fails on its foreign key, leaves it charging, or deletes the account while Stripe refused the cancel
 * - the refusal shows no plain message or no way to Billing in the web app; a failed payment shows no banner with its date
 * - the trial step, the Billing section or the banner overlap or overflow at 390px
 */
import { mkdir, writeFile } from "node:fs/promises"
import { readFileSync } from "node:fs"
import type { ChildProcess } from "node:child_process"
import { Schema } from "effect"
import { BillingStatus, BillingUrl, Me, Post, Publication, Series } from "../../packages/domain/src/api.ts"
import { DAY_MS } from "../../packages/domain/src/billing.ts"
import { type Instance, instance } from "../instance.ts"
import { change, setupStripe, startsTrial, type StripeSetup } from "../stripe.ts"
import { type APIRequestContext, connectFake, createPost, expect, FAKE, freshUser, json, jsonLine, later, OWNER, parallelIndex, passwordAccount, type Playwright, receiptsFile, Receipt, schedule, SIGNED_OUT, test, tick, unique, untilState } from "../support.ts"

const SECRET = "whsec_e2e_billing"
const PLAN_LIMIT_MESSAGE = "Your plan includes 6 accounts"

/** What the fake wrote of a Checkout session it was asked for, with the form it received. */
const CheckoutReceipt = Schema.Struct({ ...Receipt.fields, form: Schema.Record(Schema.String, Schema.String), problems: Schema.Array(Schema.String) })

const Refusal = Schema.Struct({ message: Schema.String, reason: Schema.String })

const Handled = Schema.Struct({ status: Schema.Finite, text: Schema.String })

const seen: Array<{ who: string; step: string } & BillingStatus> = []

/** The workspace's plan as the API tells it, kept for the receipt of what each workspace saw. */
const plan = async (api: APIRequestContext, who: string, step: string) => {
  const status = await json(await api.get("/v1/billing"), BillingStatus)
  seen.push({ who, step, ...status })

  return status
}

/** An event the fake Stripe sends as given, signed as `sign` says. */
interface Sent {
  readonly type: string
  readonly object: { readonly [key: string]: string | { readonly [key: string]: string } }
  readonly sign?: "bad" | "none" | "stale"
}

const refusal = async (response: Awaited<ReturnType<APIRequestContext["post"]>>) => {
  expect(response.status()).toBe(402)

  return json(response, Refusal)
}

test.describe.serial("billing on an instance with Stripe", () => {
  test.setTimeout(600_000)
  // Made in beforeAll: the instance's ports follow the worker's index, which only a running test knows.
  let inst: Instance
  let worker: ChildProcess | undefined

  const start = (exempt = "", keep = false) =>
    inst.start({
      stage: `e2e-billing-${parallelIndex()}`,
      env: { FAKE_PROVIDER_URL: FAKE(), E2E_STRIPE_SECRET_KEY: "sk_test_e2e", E2E_STRIPE_WEBHOOK_SECRET: SECRET, E2E_STRIPE_PRICE_ID: "price_fake_29", E2E_BILLING_EXEMPT_WORKSPACES: exempt },
      keep,
    })

  /** This instance's endpoint in the fake Stripe: its webhooks come back here, signed with SECRET. */
  const endpoint = () => `${inst.base}/v1/billing/webhook`

  /** Stripe settings for this instance's endpoint; `refuseCancel` and `card` are shared by every endpoint. */
  const setStripe = (request: APIRequestContext, setup: Omit<StripeSetup, "webhookUrl" | "secret">) => setupStripe(request, { webhookUrl: endpoint(), secret: SECRET, ...setup })

  /** An event sent to this instance, which names its endpoint: an exempt workspace has no Checkout to have given it one. */
  const webhook = (request: APIRequestContext, send: Sent) => request.post(`${FAKE()}/__stripe/send`, { data: { ...send, webhookUrl: endpoint() } })

  /** A new user, with a workspace of their own on the billing instance. */
  const signUp = async (playwright: Playwright, label: string) => {
    const api = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": `192.0.2.${100 + Math.floor(Math.random() * 150)}` } })
    const account = { ...OWNER, email: `${unique(label)}@example.com` }
    expect((await api.post("/api/auth/sign-up/email", { data: await passwordAccount(account, inst.base), headers: { origin: inst.base } })).ok()).toBe(true)
    const me = await json(await api.get("/v1/me"), Me)

    return { api, workspaceId: me.workspaceId, account }
  }

  test.beforeAll(async ({ playwright }) => {
    inst = instance("billing", 3)
    worker = await start()
    const request = await playwright.request.newContext()
    await setStripe(request, { clockBehindMs: 0 })
    await request.dispose()
  })

  test.afterAll(async () => {
    if (worker) await inst.stop(worker)
    await mkdir("results/billing", { recursive: true })
    await writeFile(`results/billing/states-${parallelIndex()}.json`, JSON.stringify(seen, null, 2))
  })

  test.afterEach(async () => {
    await test.info().attach("billing-states.json", { body: JSON.stringify(seen, null, 2), contentType: "application/json" })
  })

  test("a trial starts in Checkout, 6 accounts fit and the 7th is refused", async ({ playwright, request }) => {
    const { api, workspaceId } = await signUp(playwright, "trial")

    // No plan yet: nothing opens.
    const none = await plan(api, "trial", "no plan")
    expect(none).toMatchObject({ enabled: true, exempt: false, status: "none", canConnect: false, canSchedule: false, trialAvailable: true, accountsUsed: 0 })
    const noPlan = await refusal(await api.post("/v1/channels/fake", { data: { handle: unique("none") } }))
    expect(noPlan.reason).toBe("no_plan")
    expect(noPlan.message).toContain("7-day free trial")
    expect((await api.post("/v1/posts", { data: { body: "no plan yet", media: [] } })).ok(), "a draft needs no plan").toBe(true)

    // Checkout is made as the owner's rules say, and the trial starts only when its webhooks arrive.
    await startsTrial(api, request)
    const form = readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).filter((l) => l.includes('"path":"/v1/checkout/sessions"')).map(jsonLine(CheckoutReceipt)).filter((r) => r.handle === workspaceId)
    expect(form).toHaveLength(1)
    expect(form[0]).toMatchObject({ status: 200, problems: [], form: { mode: "subscription", payment_method_collection: "always", "subscription_data[trial_period_days]": "7", client_reference_id: workspaceId } })
    const trial = await plan(api, "trial", "trial")
    expect(trial).toMatchObject({ status: "trialing", canConnect: true, canSchedule: true, trialAvailable: false, accountLimit: 6 })
    expect(Math.abs(trial.trialEnd! - (Date.now() + 7 * DAY_MS))).toBeLessThan(60_000)

    // A plan already running is not started again.
    expect((await api.post("/v1/billing/checkout")).status()).toBe(409)

    // 6 fit; a reconnect of one of them at the limit still works; the 7th is refused, and nothing is added.
    const handles = Array.from({ length: 6 }, (_, i) => unique(`acct${i}`))
    const channels = []

    for (const handle of handles) channels.push(await connectFake(api, handle))
    expect((await plan(api, "trial", "six accounts")).accountsUsed).toBe(6)
    await connectFake(api, handles[0]!)
    const seventh = await refusal(await api.post("/v1/channels/fake", { data: { handle: unique("seventh") } }))
    expect(seventh).toEqual({ message: expect.stringContaining(PLAN_LIMIT_MESSAGE), reason: "account_limit" })
    expect((await plan(api, "trial", "seventh refused")).accountsUsed).toBe(6)

    // Disconnecting one makes room.
    expect((await api.delete(`/v1/channels/${channels[5]!.id}`)).ok()).toBe(true)
    expect((await plan(api, "trial", "one disconnected")).accountsUsed).toBe(5)
    await connectFake(api, unique("replacement"))
  })

  test("a bad, unsigned, old or repeated webhook changes nothing", async ({ playwright, request }) => {
    const { api, workspaceId } = await signUp(playwright, "hooks")
    await startsTrial(api, request)
    expect((await plan(api, "hooks", "trial")).status).toBe("trialing")

    // Each of these would cancel the plan if it were believed.
    const cancel = { type: "customer.subscription.deleted", object: { id: "sub_x", object: "subscription", customer: "cus_x", status: "canceled", metadata: { workspace_id: workspaceId } } }

    for (const sign of ["bad", "none", "stale"] as const) {
      const answer = await json(await webhook(request, { ...cancel, sign }), Handled)
      expect(answer.status, `${sign} signature`).toBe(400)
    }

    expect((await plan(api, "hooks", "after rejected webhooks")).status).toBe("trialing")

    // The same event again is acknowledged and not applied: the trial goes on to active once, and a replay of its old state does not undo it.
    const state = await json(await request.get(`${FAKE()}/__stripe/state`), Schema.Struct({ events: Schema.Array(Schema.Struct({ id: Schema.String, type: Schema.String, workspaceId: Schema.NullOr(Schema.String) })) }))
    const created = state.events.find((e) => e.type === "customer.subscription.created" && e.workspaceId === workspaceId)!
    await change(request, workspaceId, { status: "active" }, "subscription.updated")
    expect((await plan(api, "hooks", "active")).status).toBe("active")
    const replay = await json(await request.post(`${FAKE()}/__stripe/replay`, { data: { eventId: created.id } }), Handled)
    expect(replay).toMatchObject({ status: 200, text: "Already handled." })
    expect((await plan(api, "hooks", "after replay")).status).toBe("active")

    // An event older than the state it would replace is ignored too (Stripe does not deliver in order).
    await change(request, workspaceId, { status: "trialing", createdAgoMs: 60 * 60_000 }, "subscription.updated")
    expect((await plan(api, "hooks", "after stale event")).status).toBe("active")
  })

  test("trial to active, a failed payment keeps scheduling open for 7 days and scheduled posts publish, then it closes", async ({ playwright, request }) => {
    const { api, workspaceId } = await signUp(playwright, "grace")
    await startsTrial(api, request)
    const handle = unique("grace")
    const channel = await connectFake(api, handle)
    const post = await createPost(api, `Scheduled before the failure ${handle}`)
    const due = later(60)
    const first = (await schedule(api, post.id, [channel.id], due)).publications[0]!

    // The trial ends and the card is charged.
    await change(request, workspaceId, { status: "active" }, "subscription.updated")
    const active = await plan(api, "grace", "active")
    expect(active).toMatchObject({ status: "active", graceEndsAt: null, canSchedule: true })
    expect(Math.abs(active.currentPeriodEnd! - (Date.now() + 30 * DAY_MS))).toBeLessThan(60_000)

    // The renewal fails: still open, with the day it closes 7 days out.
    await change(request, workspaceId, {}, "invoice.payment_failed")
    const failed = await plan(api, "grace", "payment failed")
    expect(failed).toMatchObject({ status: "past_due", canSchedule: true, canConnect: true })
    expect(Math.abs(failed.graceEndsAt! - (Date.now() + 7 * DAY_MS))).toBeLessThan(60_000)
    const inGrace = await createPost(api, `Scheduled in the grace ${handle}`)
    await schedule(api, inGrace.id, [channel.id], later(90))

    // The post scheduled earlier still goes out in the grace.
    await tick(api, due)
    expect((await untilState(api, first.id, ["published"])).state).toBe("published")

    // A paid retry reopens everything.
    await change(request, workspaceId, { status: "active" }, "subscription.updated")
    expect(await plan(api, "grace", "paid again")).toMatchObject({ status: "active", graceEndsAt: null })
  })

  test("after the grace new scheduling and connecting are refused, and what was scheduled or published is untouched", async ({ playwright, request }) => {
    const { api, workspaceId } = await signUp(playwright, "lapsed")
    // The whole life of this subscription is 8 days old on Stripe's clock, so its failure is older than the 7-day grace.
    await setStripe(request, { clockBehindMs: 8 * DAY_MS })

    try {
      await startsTrial(api, request)
      const handle = unique("lapsed")
      const channel = await connectFake(api, handle)
      const published = await createPost(api, `Published before ${handle}`)
      const due = later(30)
      const sent = (await schedule(api, published.id, [channel.id], due)).publications[0]!
      await tick(api, due)
      await untilState(api, sent.id, ["published"])
      const waiting = await createPost(api, `Waiting ${handle}`)
      const waitingDue = later(180)
      const queued = (await schedule(api, waiting.id, [channel.id], waitingDue)).publications[0]!
      const draft = await createPost(api, `Draft ${handle}`)

      await change(request, workspaceId, { status: "active" }, "subscription.updated")
      await change(request, workspaceId, {}, "invoice.payment_failed")
      const lapsed = await plan(api, "lapsed", "grace over")
      expect(lapsed).toMatchObject({ status: "past_due", canSchedule: false, canConnect: false })
      expect(lapsed.graceEndsAt!).toBeLessThan(Date.now())

      // New work is refused with a plain message and changes nothing; a draft still saves.
      const refusedSchedule = await refusal(await api.post(`/v1/posts/${draft.id}/schedule`, { data: { channelIds: [channel.id], dueAt: later(240) } }))
      expect(refusedSchedule.reason).toBe("past_due")
      expect(refusedSchedule.message).toContain("payment failed")
      expect((await refusal(await api.post("/v1/channels/fake", { data: { handle: unique("late") } }))).reason).toBe("past_due")
      expect((await refusal(await api.post("/v1/posts", { data: { body: "now", media: [], schedule: { channelIds: [channel.id] } } }))).reason).toBe("past_due")
      await createPost(api, `Another draft ${handle}`)

      // The queued copy still goes out, and the published one is as it was.
      await tick(api, waitingDue)
      expect((await untilState(api, queued.id, ["published"])).state).toBe("published")
      expect(Schema.decodeUnknownSync(Publication)(await (await api.get(`/v1/publications/${sent.id}`)).json()).state).toBe("published")

      // Cancelling at the end closes it the same way, and the plan can be started again by paying.
      await change(request, workspaceId, { status: "canceled" }, "subscription.deleted")
      const canceled = await plan(api, "lapsed", "canceled")
      expect(canceled).toMatchObject({ status: "canceled", canSchedule: false, canConnect: false })
      expect((await refusal(await api.post(`/v1/posts/${draft.id}/schedule`, { data: { channelIds: [channel.id], dueAt: later(240) } }))).reason).toBe("canceled")
      expect((await api.post("/v1/billing/checkout")).ok(), "a cancelled plan can be restarted").toBe(true)
    } finally {
      await setStripe(request, { clockBehindMs: 0 })
    }
  })

  test("a series creates no new occurrence while the plan is cancelled, and resumes once, after now, when it comes back", async ({ playwright, request }) => {
    const { api, workspaceId } = await signUp(playwright, "series")
    await startsTrial(api, request)
    await change(request, workspaceId, { status: "active" }, "subscription.updated")
    const handle = unique("series")
    const channel = await connectFake(api, handle)
    const due = Math.ceil(later(60) / 60_000) * 60_000
    const time = new Date(due).toISOString().slice(11, 16)
    const created = await api.post("/v1/posts", { data: { body: `Daily ${handle}`, schedule: { channelIds: [channel.id], at: new Date(due).toISOString(), repeat: { frequency: "daily", time, timeZone: "UTC" } } } })
    expect(created.status(), await created.text()).toBe(200)
    const post = await json(created, Post)
    const mine = async () => (await json(await api.get("/v1/series"), Schema.Array(Series))).find((s) => s.id === post.seriesId)!
    expect(await mine()).toMatchObject({ createdCount: 1, nextAt: due })

    // The plan ends with the first occurrence still scheduled: it publishes, and no second one is created.
    await change(request, workspaceId, { status: "canceled" }, "subscription.deleted")
    expect((await plan(api, "series", "canceled")).canSchedule).toBe(false)
    await tick(api, due + 1000)
    expect((await untilState(api, post.publications[0]!.id, ["published"])).state).toBe("published")
    await tick(api, due + 2 * DAY_MS)
    expect(await mine()).toMatchObject({ state: "active", createdCount: 1, nextAt: null })

    // Paying again creates the one next occurrence after now, not the days missed.
    await change(request, workspaceId, { status: "active" }, "subscription.updated")
    const resumed = await mine()
    expect(resumed.createdCount).toBe(2)
    expect(resumed.nextAt).toBe(due + DAY_MS)
  })

  test("cancelling in the portal runs to the period end, then the plan stops", async ({ playwright, request }) => {
    const { api, workspaceId } = await signUp(playwright, "cancel")
    await startsTrial(api, request)
    await change(request, workspaceId, { status: "active" }, "subscription.updated")
    await change(request, workspaceId, { cancelAtPeriodEnd: true }, "subscription.updated")
    expect(await plan(api, "cancel", "cancel at period end")).toMatchObject({ status: "active", cancelAtPeriodEnd: true, canSchedule: true })
    const portal = await json(await api.post("/v1/billing/portal"), BillingUrl)
    expect((await request.get(portal.url)).ok()).toBe(true)
    await change(request, workspaceId, { status: "canceled" }, "subscription.deleted")
    expect(await plan(api, "cancel", "ended")).toMatchObject({ status: "canceled", canSchedule: false })
    expect((await api.post("/v1/billing/portal")).ok(), "the customer stays reachable in the portal").toBe(true)
  })

  test("deleting the account cancels the subscription at Stripe first, and stays if Stripe refuses", async ({ playwright, request }) => {
    const { api, workspaceId, account } = await signUp(playwright, "delete")
    await startsTrial(api, request)
    await change(request, workspaceId, { status: "active" }, "subscription.updated")
    await connectFake(api, unique("delete"))
    const state = await json(await request.get(`${FAKE()}/__stripe/state`), Schema.Struct({ subscriptions: Schema.Array(Schema.Struct({ id: Schema.String, workspaceId: Schema.String, status: Schema.String })) }))
    const sub = state.subscriptions.find((s) => s.workspaceId === workspaceId)!
    const cancels = () => readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Receipt)).filter((r) => r.path === "/v1/subscriptions" && r.handle === sub.id)
    const remove = async () => api.post("/api/auth/delete-user", { data: { password: (await passwordAccount(account, inst.base)).password }, headers: { origin: inst.base } })

    // Stripe is down: the account stays, with its plan, and the person is told to try again.
    await setStripe(request, { refuseCancel: true })

    try {
      const refused = await remove()
      expect(refused.status()).toBe(502)
      expect((await refused.json()).code).toBe("BILLING_NOT_CANCELED")
      expect(cancels().map((r) => r.status)).toEqual([500])
      expect(await plan(api, "delete", "stripe refused")).toMatchObject({ status: "active" })
    } finally {
      await setStripe(request, { refuseCancel: false })
    }

    // Stripe answers: the cancel arrives before the rows go, and the person cannot sign in again.
    const removed = await remove()
    expect(removed.status(), await removed.text()).toBe(200)
    expect(cancels().map((r) => r.status)).toEqual([500, 200])
    const after = await json(await request.get(`${FAKE()}/__stripe/state`), Schema.Struct({ subscriptions: Schema.Array(Schema.Struct({ id: Schema.String, status: Schema.String })) }))
    expect(after.subscriptions.find((s) => s.id === sub.id)?.status).toBe("canceled")
    expect((await api.get("/v1/me")).status()).toBe(401)
    const signIn = await api.post("/api/auth/sign-in/email", { data: await passwordAccount(account, inst.base), headers: { origin: inst.base } })
    expect(signIn.status()).toBe(401)
    await api.dispose()
  })

  test("the web app starts the trial, shows the plan, explains a refusal and warns of a failed payment", async ({ browser, request }) => {
    const { context, page, request: api } = await freshUser(browser, inst.base)
    await mkdir("results/billing", { recursive: true })

    const shoot = async (name: string) => {
      for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
        await page.setViewportSize(size)
        await page.screenshot({ path: `results/billing/${name}-${label}.png`, animations: "disabled" })
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits ${label}px`).toBe(true)
      }

      await page.setViewportSize({ width: 1440, height: 900 })
    }

    // A workspace with no plan sees the trial step in place of its pages.
    await page.goto("/agenda")
    await expect(page.getByRole("heading", { name: "Start your 7-day free trial" })).toBeVisible()
    await expect(page.getByText("up to 6 accounts")).toBeVisible()
    await expect(page.getByText(/Card required; you are charged \$29 on .+ unless you cancel\./)).toBeVisible()
    await shoot("trial-step")

    // The one button leads to Checkout; paying there returns to Billing with the trial running.
    await page.getByRole("button", { name: "Start your 7-day free trial" }).click()
    await expect(page.getByRole("heading", { name: "Fake Checkout" })).toBeVisible()
    await page.getByRole("button", { name: "Start trial" }).click()
    await expect(page).toHaveURL(/\/settings\?section=billing&checkout=success/)
    await expect(page.getByTestId("billing-status")).toHaveText(/^Trial ends \w+, \w+ \d+$/)
    await expect(page.getByTestId("billing-accounts")).toHaveText("0 of 6 used")
    await shoot("billing-trial")

    // Manage billing opens the portal.
    await page.getByRole("button", { name: "Manage billing" }).click()
    await expect(page.getByRole("heading", { name: "Fake billing portal" })).toBeVisible()
    await page.goto("/accounts")

    // At 6 accounts the 7th is refused in words, with the way to Billing.
    for (let i = 0; i < 6; i++) await connectFake(api, unique("ui"))
    await page.reload()
    await page.getByRole("button", { name: "Add account" }).first().click()
    const sheet = page.getByRole("dialog", { name: "Add account" })
    await sheet.getByRole("button", { name: "Test network" }).click()
    await sheet.getByLabel("Test handle").fill(unique("seventh"))
    await sheet.getByRole("button", { name: "Connect test channel" }).click()
    await expect(sheet.getByRole("alert")).toContainText(PLAN_LIMIT_MESSAGE)
    await expect(sheet.getByRole("link", { name: "Open Billing" })).toHaveAttribute("href", "/settings?section=billing")
    await shoot("seventh-refused")
    await page.keyboard.press("Escape")

    // A failed payment shows one banner with the day scheduling stops, without a reload.
    const me = await json(await api.get("/v1/me"), Me)
    await change(request, me.workspaceId, {}, "invoice.payment_failed")
    const banner = page.getByRole("status").filter({ hasText: "Your last payment failed" })
    await expect(banner).toHaveCount(1)
    await expect(banner).toContainText(/You can schedule posts until \w+, \w+ \d+/)
    await shoot("past-due-banner")
    await page.goto("/settings?section=billing")
    await expect(page.getByTestId("billing-status")).toHaveText(/^Payment failed · update your card by \w+, \w+ \d+$/)
    await shoot("billing-past-due")
    await context.close()
  })

  test("a card gets one free trial: a second workspace paying with it is charged from the start", async ({ playwright, request }) => {
    const first = await signUp(playwright, "card-a")
    const second = await signUp(playwright, "card-b")
    const checkouts = (workspaceId: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).filter((l) => l.includes('"path":"/v1/checkout/sessions"')).map(jsonLine(CheckoutReceipt)).filter((r) => r.handle === workspaceId)
    await setStripe(request, { card: "fp_one_card" })

    try {
      await startsTrial(first.api, request)
      expect(await plan(first.api, "card-a", "trial")).toMatchObject({ status: "trialing", trialRefused: false })

      // The second workspace is offered the trial, since it has not had one; the card is only known once it is paid with.
      expect(await plan(second.api, "card-b", "before checkout")).toMatchObject({ trialAvailable: true, trialRefused: false })
      await startsTrial(second.api, request)
      const refused = await plan(second.api, "card-b", "same card")
      expect(refused).toMatchObject({ status: "canceled", trialAvailable: false, trialRefused: true, canSchedule: false, canConnect: false })

      // Stripe was told to cancel the subscription that began with a trial, and the first workspace's trial is untouched.
      const state = await json(await request.get(`${FAKE()}/__stripe/state`), Schema.Struct({ subscriptions: Schema.Array(Schema.Struct({ id: Schema.String, workspaceId: Schema.String, status: Schema.String })) }))
      const cancelled = state.subscriptions.find((s) => s.workspaceId === second.workspaceId)!
      expect(cancelled.status).toBe("canceled")
      const cancels = readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Receipt)).filter((r) => r.path === "/v1/subscriptions" && r.handle === cancelled.id)
      expect(cancels.map((r) => r.status)).toEqual([200])
      expect((await plan(first.api, "card-a", "after the second")).status).toBe("trialing")

      // The same card starts the plan with no trial: the Checkout holds none, and the charge is immediate.
      await startsTrial(second.api, request)
      const forms = checkouts(second.workspaceId)
      expect(forms.map((r) => r.form["subscription_data[trial_period_days]"])).toEqual(["7", undefined])
      expect(await plan(second.api, "card-b", "paid without a trial")).toMatchObject({ status: "active", trialRefused: false, canSchedule: true, trialEnd: null })
    } finally {
      await setStripe(request, { card: "" })
    }
  })

  test("an exempt workspace is entitled whatever its subscription says", async ({ playwright, request }) => {
    const { api, workspaceId } = await signUp(playwright, "exempt")
    expect((await plan(api, "exempt", "before")).canSchedule).toBe(false)

    // Restarted with the workspace named in BILLING_EXEMPT_WORKSPACES, keeping its database.
    await inst.stop(worker!)
    worker = await start(workspaceId, true)
    const exempt = await plan(api, "exempt", "exempt, no plan")
    expect(exempt).toMatchObject({ enabled: true, exempt: true, canConnect: true, canSchedule: true })
    await connectFake(api, unique("exempt"))
    // A subscription that ended, as Stripe would tell it: the workspace stays entitled.
    const ended = await json(await webhook(request, { type: "customer.subscription.deleted", object: { id: "sub_exempt", object: "subscription", customer: "cus_exempt", status: "canceled", metadata: { workspace_id: workspaceId } } }), Handled)
    expect(ended.status).toBe(200)
    expect(await plan(api, "exempt", "exempt, canceled")).toMatchObject({ status: "canceled", exempt: true, canSchedule: true, canConnect: true })
    await connectFake(api, unique("exempt2"))
    expect((await api.post("/v1/billing/checkout")).status(), "an exempt workspace has no plan to start").toBe(409)
  })
})

test("billing is off without a Stripe key: everything is open and the webhook route does not exist", async ({ request }) => {
  const status = await json(await request.get("/v1/billing"), BillingStatus)
  expect(status).toMatchObject({ enabled: false, canConnect: true, canSchedule: true, accountLimit: null })
  expect((await request.post("/v1/billing/checkout")).status()).toBe(409)
  expect((await request.post("/v1/billing/webhook", { data: "{}", headers: { "stripe-signature": "t=1,v1=00" } })).status()).toBe(404)
  await test.info().attach("billing-off.json", { body: JSON.stringify(status, null, 2), contentType: "application/json" })
})
