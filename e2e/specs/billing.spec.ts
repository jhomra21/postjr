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
 * - a portal cancel on flexible billing (a cancel date, the old flag left false) is read as still renewing, or "Don't cancel" leaves it cancelling
 * - the same event delivered twice is applied twice; a stale event overwrites a newer state
 * - a badly signed, unsigned or old-timestamp webhook changes anything, or is answered 200
 * - a series keeps creating occurrences after its plan ends, or its already scheduled copy stops publishing, or it does not resume (or resumes with a burst of missed days) when the plan returns
 * - a recurring series puts a 21st copy on a full trial day (the cap holds only for one-off scheduling), or stops without saying why, or adds a copy before stopping, or is capped once the plan runs
 * - a reply that waits for likes or replies on X is scheduled during the trial (a paid X read), or the refusal also hits time-only waits, other networks, a copy due after the trial, or a workspace on the plan
 * - an exempt workspace is refused whatever its subscription says
 * - deleting an account with a subscription fails on its foreign key, leaves it charging, or deletes the account while Stripe refused the cancel
 * - the refusal shows no plain message or no way to Billing in the web app; a failed payment shows no banner with its date
 * - the trial step, the Billing section or the banner overlap or overflow at 390px
 *
 * Plans (Starter $29 and $279, Pro $49 and $470, Agency $99 and $950; 6, 30 and 100 connected accounts):
 * - the wrong plan after a webhook: a subscription on Pro read as Starter, a price the deployment does not know (or none, which is every
 *   subscription made before plans) not read as Starter monthly, or a later webhook of the same subscription undoing a change
 * - a price id that is not set is still offered, or a Checkout or a change to it is accepted
 * - a Checkout that sells another Price than the one chosen, or a reused open Checkout that still holds the old plan
 * - a plan change that is not prorated (no proration behaviour sent), an upgrade not invoiced at once, a downgrade charged, a declined card that still
 *   changes the plan, a change to the plan already held accepted, or a change when there is no running plan
 * - a 7th account connects on Starter, or a 31st on Pro, or the refusal names another plan
 * - a downgrade disconnects an account, lets a new one connect while the workspace is at or above the new limit, or hides one of the accounts it keeps
 * - a post to more accounts than the plan sends to is accepted after a downgrade, through create, schedule, update or bulk create (the CLI and MCP end in
 *   the same handlers), or leaves a draft or a copy behind when refused; a post to that many accounts that the plan does allow is refused
 * - a series made on a bigger plan keeps posting to all its accounts after a downgrade, or one copy of it is lost without a reason
 * - posts already scheduled on the bigger plan are cancelled by the downgrade, or no longer publish
 * - an existing $29 subscriber (no price on its row) changes plan, limit or interval
 * - a second free trial is given when a plan is chosen again, on any plan
 * - the composer lets Post be pressed over the plan's accounts, or gives the reason only after the press
 * - the plan cards, the confirmation or the composer's reason overlap or overflow at 390px
 */
import { mkdir, writeFile } from "node:fs/promises"
import { readFileSync } from "node:fs"
import type { ChildProcess } from "node:child_process"
import { Schema } from "effect"
import { BillingStatus, BillingUrl, Channel, Me, Post, Publication, Series } from "../../packages/domain/src/api.ts"
import { DAY_MS } from "../../packages/domain/src/billing.ts"
import { ANALYTICS_CRON } from "../../packages/domain/src/publication.ts"
import { connectVia } from "../oauth.ts"
import { type Instance, instance } from "../instance.ts"
import { change, PRICE_ENV, setupStripe, STARTER, startsTrial, type StripeSetup } from "../stripe.ts"
import { type APIRequestContext, connectFake, createPost, expect, FAKE, freshUser, json, jsonLine, later, MINUTE, parallelIndex, pause, passwordAccount, publication, type Playwright, receiptsFile, Receipt, schedule, SIGNED_OUT, test, tick, unique, untilState, signUp, newAccount } from "../support.ts"

const SECRET = "whsec_e2e_billing"
const PLAN_LIMIT_MESSAGE = "Your Starter plan includes 6 accounts"
const TRIAL_ACCOUNTS_MESSAGE = "During the free trial you can connect up to 6 different accounts. Start your plan now to connect more."
const POST_LIMIT_MESSAGE = "Your Starter plan sends a post to up to 6 accounts. Choose 6 or fewer, or upgrade."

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

type Json = string | number | boolean | null | ReadonlyArray<Json> | { readonly [key: string]: Json }

/** An event the fake Stripe sends as given, signed as `sign` says. */
interface Sent {
  readonly type: string
  readonly object: { readonly [key: string]: Json }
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

  const start = (exempt = "", keep = false, prices: Record<string, string> = PRICE_ENV) =>
    inst.start({
      stage: `e2e-billing-${parallelIndex()}`,
      env: { FAKE_PROVIDER_URL: FAKE(), E2E_STRIPE_SECRET_KEY: "sk_test_e2e", E2E_STRIPE_WEBHOOK_SECRET: SECRET, ...prices, E2E_BILLING_EXEMPT_WORKSPACES: exempt },
      keep,
    })

  /** This instance's endpoint in the fake Stripe: its webhooks come back here, signed with SECRET. */
  const endpoint = () => `${inst.base}/v1/billing/webhook`

  /** Stripe settings for this instance's endpoint; `refuseCancel` and `card` are shared by every endpoint. */
  const setStripe = (request: APIRequestContext, setup: Omit<StripeSetup, "webhookUrl" | "secret">) => setupStripe(request, { webhookUrl: endpoint(), secret: SECRET, ...setup })

  /** An event sent to this instance, which names its endpoint: an exempt workspace has no Checkout to have given it one. */
  const webhook = (request: APIRequestContext, send: Sent) => request.post(`${FAKE()}/__stripe/send`, { data: { ...send, webhookUrl: endpoint() } })

  /** A new user, with a workspace of their own on the billing instance. */
  const newTenant = async (playwright: Playwright, label: string) => {
    const api = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })
    const account = await signUp(api, inst.base, newAccount(label))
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
    const { api, workspaceId } = await newTenant(playwright, "trial")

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
    expect((await api.post("/v1/billing/checkout", { data: STARTER })).status()).toBe(409)

    // 6 fit; a reconnect of one of them at the limit still works; the 7th is refused, and nothing is added.
    const handles = Array.from({ length: 6 }, (_, i) => unique(`acct${i}`))
    const channels = []

    for (const handle of handles) channels.push(await connectFake(api, handle))
    expect((await plan(api, "trial", "six accounts")).accountsUsed).toBe(6)
    await connectFake(api, handles[0]!)
    const seventh = await refusal(await api.post("/v1/channels/fake", { data: { handle: unique("seventh") } }))
    expect(seventh).toEqual({ message: expect.stringContaining(PLAN_LIMIT_MESSAGE), reason: "account_limit" })
    expect((await plan(api, "trial", "seventh refused")).accountsUsed).toBe(6)

    // Disconnecting one makes room on the plan, not in the trial: a different account is refused, the same one signs in again.
    expect((await api.delete(`/v1/channels/${channels[5]!.id}`)).ok()).toBe(true)
    expect((await plan(api, "trial", "one disconnected")).accountsUsed).toBe(5)
    expect(await refusal(await api.post("/v1/channels/fake", { data: { handle: unique("replacement") } }))).toEqual({ message: TRIAL_ACCOUNTS_MESSAGE, reason: "trial_limit" })
    await connectFake(api, handles[5]!)
    expect((await plan(api, "trial", "same account again")).accountsUsed).toBe(6)
  })

  test("a bad, unsigned, old or repeated webhook changes nothing", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "hooks")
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
    const { api, workspaceId } = await newTenant(playwright, "grace")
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
    const { api, workspaceId } = await newTenant(playwright, "lapsed")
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
      expect((await api.post("/v1/billing/checkout", { data: STARTER })).ok(), "a cancelled plan can be restarted").toBe(true)
    } finally {
      await setStripe(request, { clockBehindMs: 0 })
    }
  })

  test("a series creates no new occurrence while the plan is cancelled, and resumes once, after now, when it comes back", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "series")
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
    const { api, workspaceId } = await newTenant(playwright, "cancel")
    await startsTrial(api, request)
    await change(request, workspaceId, { status: "active" }, "subscription.updated")
    // Flexible billing: the portal sets a cancel date and leaves the flag false. "Don't cancel" clears the date.
    await change(request, workspaceId, { cancelAt: true }, "subscription.updated")
    expect(await plan(api, "cancel", "cancel date")).toMatchObject({ status: "active", cancelAtPeriodEnd: true, canSchedule: true })
    await change(request, workspaceId, { cancelAt: false }, "subscription.updated")
    expect(await plan(api, "cancel", "cancel date undone")).toMatchObject({ status: "active", cancelAtPeriodEnd: false })
    await change(request, workspaceId, { cancelAtPeriodEnd: true }, "subscription.updated")
    expect(await plan(api, "cancel", "cancel at period end")).toMatchObject({ status: "active", cancelAtPeriodEnd: true, canSchedule: true })
    const portal = await json(await api.post("/v1/billing/portal"), BillingUrl)
    expect((await request.get(portal.url)).ok()).toBe(true)
    await change(request, workspaceId, { status: "canceled" }, "subscription.deleted")
    expect(await plan(api, "cancel", "ended")).toMatchObject({ status: "canceled", canSchedule: false })
    expect((await api.post("/v1/billing/portal")).ok(), "the customer stays reachable in the portal").toBe(true)
  })

  test("deleting the account cancels the subscription at Stripe first, and stays if Stripe refuses", async ({ playwright, request }) => {
    const { api, workspaceId, account } = await newTenant(playwright, "delete")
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
    await expect(page.getByTestId("plan-card")).toHaveCount(3)
    await expect(page.getByTestId("plan-card").first().getByText("Up to 6 connected accounts")).toBeVisible()
    await expect(page.getByText(/Card required; \$1 is held to check it and released at once\. Your first charge is on .+ unless you cancel\./)).toBeVisible()
    await shoot("trial-step")

    // A plan's button leads to Checkout; paying there returns to Billing with the trial running.
    await page.getByTestId("plan-card").first().getByRole("button", { name: "Start free trial" }).click()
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

  test("Billing shows the plans with a Monthly and Yearly switch, changes plan after one confirmation, and the composer says why Post is off after a downgrade", async ({ browser, request }) => {
    const { context, page, request: api } = await freshUser(browser, inst.base)
    await mkdir("results/billing", { recursive: true })
    await startsTrial(api, request, { plan: "pro", interval: "month" })
    const channels = []

    for (let i = 0; i < 8; i++) channels.push(await connectFake(api, unique("ui-dg")))

    const shoot = async (name: string) => {
      for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
        await page.setViewportSize(size)
        await page.screenshot({ path: `results/billing/${name}-${label}.png`, animations: "disabled", fullPage: true })
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits ${label}px`).toBe(true)
      }

      await page.setViewportSize({ width: 1440, height: 900 })
    }

    await page.goto("/settings?section=billing")
    const cards = page.getByTestId("plan-card")
    await expect(cards).toHaveCount(3)
    await expect(page.getByTestId("billing-plan")).toHaveText("Pro · $49 per month · up to 30 accounts")
    await expect(cards.nth(1)).toHaveAttribute("aria-current", "true")
    await expect(cards.nth(1)).toContainText("Current plan")
    await expect(cards.nth(0).getByRole("button")).toHaveText("Downgrade")
    await expect(cards.nth(2).getByRole("button")).toHaveText("Upgrade")
    await shoot("plans-monthly")

    // Yearly shows the yearly prices and what they save; the current plan is only current on its own interval.
    await page.getByRole("button", { name: "Yearly" }).click()
    await expect(cards.nth(0).getByTestId("plan-price")).toHaveText("$279 per year")
    await expect(cards.nth(1).getByTestId("plan-price")).toHaveText("$470 per year")
    await expect(cards.nth(2).getByTestId("plan-price")).toHaveText("$950 per year")
    await expect(cards.nth(1).getByRole("button")).toHaveText("Switch to yearly")
    await shoot("plans-yearly")
    await page.getByRole("button", { name: "Monthly" }).click()

    // A downgrade asks first, says what it does, and nothing changes until Confirm.
    await cards.nth(0).getByRole("button", { name: "Downgrade" }).click()
    const confirm = page.getByTestId("plan-confirm")
    await expect(confirm).toContainText("Downgrade to Starter, $29 per month")
    await expect(confirm).toContainText("Nothing is disconnected: you keep your 8 connected accounts, but one post goes to at most 6")
    await shoot("plan-downgrade-confirm")
    await expect(page.getByTestId("billing-plan")).toHaveText("Pro · $49 per month · up to 30 accounts")
    await confirm.getByRole("button", { name: "Confirm" }).click()
    await expect(page.getByTestId("billing-plan")).toHaveText("Starter · $29 per month · up to 6 accounts")
    await expect(page.getByTestId("billing-accounts")).toHaveText("8 of 6 used")
    await shoot("plans-after-downgrade")

    // The composer says why Post is off before it is pressed: seven accounts on Starter. Six are fine.
    await page.goto("/compose")
    await page.getByRole("button", { name: /Choose accounts|Add recipient/ }).click()
    const picker = page.getByRole("dialog", { name: "Accounts and groups" })

    for (const channel of channels.slice(0, 7)) await picker.getByRole("checkbox", { name: channel.handle }).check()
    await page.keyboard.press("Escape")
    await page.getByRole("textbox").first().fill("Seven accounts on Starter")
    const hold = page.getByTestId("plan-hold").first()
    await expect(hold).toHaveText("Your Starter plan sends a post to up to 6 accounts. Choose 6 or fewer, or upgrade.")
    await expect(page.getByRole("button", { name: "Post now" }).first()).toBeDisabled()
    await shoot("composer-over-plan")

    // On a phone the send bar docks at the bottom once the editor is not focused, and the message is in it.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole("textbox").first().blur()
    await expect(hold).toBeVisible()
    await expect(hold).toBeInViewport()
    await page.screenshot({ path: "results/billing/composer-over-plan-send-390.png", animations: "disabled" })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByRole("button", { name: /Add recipient|Choose accounts/ }).click()
    await picker.getByRole("checkbox", { name: channels[6]!.handle }).uncheck()
    await page.keyboard.press("Escape")
    await expect(page.getByTestId("plan-hold")).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Post now" }).first()).toBeEnabled()
    await context.close()
  })

  test("a card gets one free trial: a second workspace paying with it is charged from the start", async ({ playwright, request }) => {
    const first = await newTenant(playwright, "card-a")
    const second = await newTenant(playwright, "card-b")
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

  /** The receipts at the fake Stripe for one subscription's plan changes: the form of each update PostJr sent. */
  const updates = (subscriptionId: string) =>
    readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).filter((l) => l.includes('"path":"/v1/subscriptions/update"')).map(jsonLine(CheckoutReceipt)).filter((r) => r.handle === subscriptionId)

  const subscriptionOf = async (request: APIRequestContext, workspaceId: string) => {
    const state = await json(await request.get(`${FAKE()}/__stripe/state`), Schema.Struct({ subscriptions: Schema.Array(Schema.Struct({ id: Schema.String, customer: Schema.String, workspaceId: Schema.String, priceId: Schema.String })) }))

    return state.subscriptions.findLast((s) => s.workspaceId === workspaceId)!
  }

  const change_ = (api: APIRequestContext, choice: { plan: string; interval: string }) => api.post("/v1/billing/plan", { data: choice })

  test("each plan checks out on its own Price, and a Price that is not set is not offered", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "prices")
    const status = await plan(api, "prices", "before")
    expect(status.offered).toEqual([
      { plan: "starter", intervals: ["month", "year"] },
      { plan: "pro", intervals: ["month", "year"] },
      { plan: "agency", intervals: ["month", "year"] },
    ])
    expect(status).toMatchObject({ plan: "starter", interval: "month", accountLimit: 6, metricsRefreshMinutes: 60 })

    // Pro yearly: the Checkout sells that Price (and says so on the session), with the one trial.
    await startsTrial(api, request, { plan: "pro", interval: "year" })
    const forms = readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).filter((l) => l.includes('"path":"/v1/checkout/sessions"')).map(jsonLine(CheckoutReceipt)).filter((r) => r.handle === workspaceId)
    expect(forms).toHaveLength(1)
    expect(forms[0]).toMatchObject({ problems: [], form: { "line_items[0][price]": "price_fake_pro_year", "metadata[price_id]": "price_fake_pro_year", "subscription_data[trial_period_days]": "7" } })
    expect(await plan(api, "prices", "pro yearly")).toMatchObject({ status: "trialing", plan: "pro", interval: "year", accountLimit: 30, metricsRefreshMinutes: 15 })

    // Another webhook for the same subscription (here the trial turning active) keeps the plan.
    await change(request, workspaceId, { status: "active" }, "subscription.updated")
    expect(await plan(api, "prices", "after a webhook")).toMatchObject({ status: "active", plan: "pro", interval: "year", accountLimit: 30 })

    // A Price this deployment does not know, and one the subscription row never had, are Starter monthly.
    const sub = await subscriptionOf(request, workspaceId)
    const strange = { id: sub.id, object: "subscription", customer: sub.customer, status: "active", metadata: { workspace_id: workspaceId }, items: { data: [{ id: "si_x", price: { id: "price_unknown" } }] } }
    expect((await json(await webhook(request, { type: "customer.subscription.updated", object: strange }), Handled)).status).toBe(200)
    expect(await plan(api, "prices", "unknown price")).toMatchObject({ plan: "starter", interval: "month", accountLimit: 6 })

    // An instance with only STRIPE_PRICE_ID sells Starter monthly and nothing else.
    await inst.stop(worker!)
    worker = await start("", true, { E2E_STRIPE_PRICE_ID: PRICE_ENV.E2E_STRIPE_PRICE_ID })

    try {
      const only = await newTenant(playwright, "only-starter")
      expect((await plan(only.api, "only-starter", "one price")).offered).toEqual([{ plan: "starter", intervals: ["month"] }])

      for (const choice of [{ plan: "pro", interval: "month" }, { plan: "starter", interval: "year" }, { plan: "agency", interval: "year" }]) {
        expect((await only.api.post("/v1/billing/checkout", { data: choice })).status(), `${choice.plan} ${choice.interval} is not sold`).toBe(409)
      }

      await startsTrial(only.api, request)
      expect((await change_(only.api, { plan: "pro", interval: "month" })).status(), "a change to a Price that is not set").toBe(409)
    } finally {
      await inst.stop(worker!)
      worker = await start("", true)
    }
  })

  test("a plan changes through Stripe's update with proration, and a refused card or a repeat changes nothing", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "change")
    expect((await change_(api, { plan: "pro", interval: "month" })).status(), "no plan to change yet").toBe(409)
    await startsTrial(api, request)
    const sub = await subscriptionOf(request, workspaceId)
    expect(sub.priceId).toBe("price_fake_29")
    expect((await change_(api, { plan: "starter", interval: "month" })).status(), "already on that plan").toBe(409)

    // Upgrade during the trial: at once, invoiced at once (nothing is due in a trial), and the trial and its end are kept.
    const before = await plan(api, "change", "starter trial")
    const up = await json(await change_(api, { plan: "pro", interval: "month" }), BillingStatus)
    expect(up).toMatchObject({ status: "trialing", plan: "pro", interval: "month", accountLimit: 30, metricsRefreshMinutes: 15, trialEnd: before.trialEnd })
    expect(updates(sub.id).map((r) => r.form)).toEqual([expect.objectContaining({ "items[0][price]": "price_fake_pro_month", proration_behavior: "always_invoice", payment_behavior: "error_if_incomplete" })])
    expect((await subscriptionOf(request, workspaceId)).priceId).toBe("price_fake_pro_month")
    expect(await plan(api, "change", "after the webhook")).toMatchObject({ plan: "pro", interval: "month" })

    // A declined card leaves the plan as it was.
    await setStripe(request, { declineChange: true })

    try {
      const declined = await change_(api, { plan: "agency", interval: "month" })
      expect(declined.status()).toBe(409)
      expect((await declined.json()).message).toContain("declined")
      expect(await plan(api, "change", "declined")).toMatchObject({ plan: "pro", interval: "month", accountLimit: 30 })
    } finally {
      await setStripe(request, { declineChange: false })
    }

    // Down a plan, and to yearly: Stripe's default proration (a credit on the next invoice), never an invoice at once.
    expect(await json(await change_(api, { plan: "starter", interval: "month" }), BillingStatus)).toMatchObject({ plan: "starter", accountLimit: 6, metricsRefreshMinutes: 60 })
    expect(await json(await change_(api, { plan: "starter", interval: "year" }), BillingStatus)).toMatchObject({ plan: "starter", interval: "year", accountLimit: 6 })
    expect(updates(sub.id).map((r) => [r.form["items[0][price]"], r.form.proration_behavior])).toEqual([
      ["price_fake_pro_month", "always_invoice"],
      ["price_fake_agency_month", "always_invoice"],
      ["price_fake_29", "create_prorations"],
      ["price_fake_starter_year", "create_prorations"],
    ])

    // The one trial is not given again by choosing a plan again, and a failed payment pauses changes.
    expect(await plan(api, "change", "yearly")).toMatchObject({ trialAvailable: false })
    await change(request, workspaceId, {}, "invoice.payment_failed")
    expect((await change_(api, { plan: "pro", interval: "year" })).status(), "a failed payment first").toBe(409)
  })

  test("a subscription made before plans stays Starter monthly at its limit", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "legacy")
    // A subscription event as Stripe sent it before plans: no price on the row the Worker keeps.
    const legacy = { id: "sub_legacy", object: "subscription", customer: "cus_legacy", status: "active", metadata: { workspace_id: workspaceId }, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86_400 }
    expect((await json(await webhook(request, { type: "customer.subscription.created", object: legacy }), Handled)).status).toBe(200)
    expect(await plan(api, "legacy", "no price")).toMatchObject({ status: "active", plan: "starter", interval: "month", accountLimit: 6, metricsRefreshMinutes: 60, canSchedule: true })

    for (let i = 0; i < 6; i++) await connectFake(api, unique("legacy"))
    expect((await refusal(await api.post("/v1/channels/fake", { data: { handle: unique("seventh") } }))).reason).toBe("account_limit")
  })

  test("a downgrade keeps every connected account but limits one post to the plan's accounts, through every way of scheduling", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "downgrade")
    await startsTrial(api, request, { plan: "pro", interval: "month" })
    const channels = []

    for (let i = 0; i < 8; i++) channels.push(await connectFake(api, unique("dg")))
    // Past the trial, whose 20 copies a day this test would pass.
    await change(request, workspaceId, { status: "active" }, "subscription.updated")
    const ids = channels.map((c) => c.id)
    const connected = async () => (await json(await api.get("/v1/channels"), Schema.Array(Schema.Struct({ id: Schema.String, status: Schema.String })))).filter((c) => c.status !== "disconnected").length
    const drafts = async () => (await json(await api.get("/v1/posts?limit=200&view=brief"), Schema.Array(Schema.Struct({ id: Schema.String })))).length

    // On Pro a post goes to all 8; a repeating post to all 8 too, and a copy of each is waiting.
    const big = await createPost(api, "To eight on Pro")
    const bigDue = later(120)
    const scheduled = await schedule(api, big.id, ids, bigDue)
    expect(scheduled.publications).toHaveLength(8)
    const repeatDue = Math.ceil(later(60) / 60_000) * 60_000
    const time = new Date(repeatDue).toISOString().slice(11, 16)
    const repeating = await json(await api.post("/v1/posts", { data: { body: "Daily to eight", schedule: { channelIds: ids, at: new Date(repeatDue).toISOString(), repeat: { frequency: "daily", time, timeZone: "UTC" } } } }), Post)
    const series = async () => (await json(await api.get("/v1/series"), Schema.Array(Series))).find((s) => s.id === repeating.seriesId)!
    expect(await series()).toMatchObject({ state: "active", createdCount: 1 })
    const draft = await createPost(api, "A draft for eight")

    // Down to Starter: nothing is disconnected or cancelled, and no account can be added.
    const down = await json(await change_(api, { plan: "starter", interval: "month" }), BillingStatus)
    expect(down).toMatchObject({ plan: "starter", accountLimit: 6, accountsUsed: 8, canConnect: false, canSchedule: true })
    expect(await connected()).toBe(8)
    const added = await refusal(await api.post("/v1/channels/fake", { data: { handle: unique("ninth") } }))
    expect(added).toEqual({ message: expect.stringContaining(PLAN_LIMIT_MESSAGE), reason: "account_limit" })
    expect((await json(await api.get(`/v1/posts/${big.id}`), Post)).publications.filter((p) => p.state === "scheduled")).toHaveLength(8)
    const total = await drafts()

    // Seven is one too many in each way a post is made or scheduled, and the refusal leaves nothing behind.
    const seven = ids.slice(0, 7)

    for (const response of [
      await api.post("/v1/posts", { data: { body: "Seven now", schedule: { channelIds: seven } } }),
      await api.post("/v1/posts", { data: { body: "Seven later", schedule: { channelIds: seven, dueAt: later(300) } } }),
      await api.post(`/v1/posts/${draft.id}/schedule`, { data: { channelIds: seven, dueAt: later(300) } }),
      await api.patch(`/v1/posts/${draft.id}`, { data: { body: "A draft for eight", media: [], expectedRevision: draft.revision, schedule: { channelIds: seven, dueAt: later(300) } } }),
    ]) {
      const refused = await refusal(response)
      expect(refused).toEqual({ message: POST_LIMIT_MESSAGE, reason: "post_limit" })
    }

    const bulk = await json(await api.post("/v1/posts/bulk", { data: { posts: [{ body: "Seven in a bulk", schedule: { channelIds: seven } }, { body: "Six in a bulk", schedule: { channelIds: ids.slice(2, 8), dueAt: later(400) } }] } }), Schema.Struct({ results: Schema.Array(Schema.Struct({ index: Schema.Finite, post: Schema.optional(Post), error: Schema.optional(Schema.Struct({ code: Schema.String, message: Schema.String })) })) }))
    expect(bulk.results[0]).toMatchObject({ error: { code: "PlanRequired", message: POST_LIMIT_MESSAGE } })
    expect(bulk.results[1]?.post?.publications, "six of the eight, whichever six").toHaveLength(6)
    expect(await drafts(), "only the six-account post was made").toBe(total + 1)
    expect((await json(await api.get(`/v1/posts/${draft.id}`), Post)).publications).toHaveLength(0)

    // Six, any six of the eight, are fine: the last six here, then a draft scheduled to the first six.
    expect((await schedule(api, draft.id, ids.slice(2), later(300))).publications).toHaveLength(6)
    const second = await createPost(api, "Six more")
    expect((await schedule(api, second.id, ids.slice(0, 6), later(300))).publications).toHaveLength(6)

    // The post scheduled on Pro was not cancelled: it still sends to all 8, and its text can be edited without choosing accounts again.
    const edited = await api.patch(`/v1/posts/${big.id}`, { data: { body: "To eight on Pro, edited", media: [], expectedRevision: (await json(await api.get(`/v1/posts/${big.id}`), Post)).revision } })
    expect(edited.ok(), await edited.text()).toBe(true)

    // The repeating post's next occurrence would go to 8: it stops, with the reason, instead of posting to some of them.
    await tick(api, repeatDue + 1000)

    for (const copy of repeating.publications) expect((await untilState(api, copy.id, ["published"])).state).toBe("published")
    await tick(api, bigDue + 1000)

    // An edit replaces a post's scheduled copies, so these are its current ones.
    const current = (await json(await api.get(`/v1/posts/${big.id}`), Post)).publications
    expect(current).toHaveLength(8)

    for (const copy of current) expect((await untilState(api, copy.id, ["published"])).state).toBe("published")
    await tick(api, repeatDue + 2 * DAY_MS)
    const stopped = await series()
    expect(stopped).toMatchObject({ state: "stopped", createdCount: 1 })
    expect(stopped.stopReason).toContain("sends a post to up to 6 accounts")

    // Upgrading again lifts it at once.
    expect(await json(await change_(api, { plan: "pro", interval: "month" }), BillingStatus)).toMatchObject({ accountLimit: 30, canConnect: true })
    expect((await schedule(api, (await createPost(api, "Eight again")).id, ids, later(300))).publications).toHaveLength(8)
  })

  // ------------------------------------------------------------ trial protections
  //
  // Failure modes guarded against:
  // - the $1 hold is captured (any capture call), is left standing, or is placed again when the webhook is delivered again
  // - a card refused for a reused trial is also held (the refusal must come first, with no hold)
  // - a failed hold leaves the subscription running, leaves the card on the customer, or uses up the trial; the page does not say why
  // - disconnecting and connecting other accounts gets past the plan's account count during the trial; re-authorizing one of its accounts is refused
  // - the 21st copy of a trial day schedules, the 20th does not, or a copy due after the trial ends counts toward a trial day
  // - X numbers (a post's or a refresh) are read during the trial, Bluesky's are held back too, or X is not read once the plan runs
  // - ending the trial early leaves the trial limits on, or can be done twice, or without a plan

  const Intents = Schema.Struct({
    paymentIntents: Schema.Array(Schema.Struct({ id: Schema.String, customer: Schema.String, amount: Schema.Finite, status: Schema.String })),
    detached: Schema.Array(Schema.String),
    subscriptions: Schema.Array(Schema.Struct({ id: Schema.String, workspaceId: Schema.String, customer: Schema.String, status: Schema.String, fingerprint: Schema.String })),
    events: Schema.Array(Schema.Struct({ id: Schema.String, type: Schema.String, workspaceId: Schema.NullOr(Schema.String) })),
  })

  const holds = async (request: APIRequestContext, workspaceId: string) => {
    const state = await json(await request.get(`${FAKE()}/__stripe/state`), Intents)
    const subs = state.subscriptions.filter((s) => s.workspaceId === workspaceId)
    const customers = new Set(subs.map((s) => s.customer))
    const captures = readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Receipt)).filter((r) => r.path === "/v1/payment_intents/capture")

    return { state, subs, intents: state.paymentIntents.filter((p) => customers.has(p.customer)), captured: captures.length }
  }

  test("the trial's $1 card check is released at once, never captured, and a repeated webhook places no second one", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "hold")
    await setStripe(request, { card: unique("fp_hold") })

    try {
      await startsTrial(api, request)
      expect(await plan(api, "hold", "trial")).toMatchObject({ status: "trialing", cardCheckFailed: false })
      const first = await holds(request, workspaceId)
      expect(first.intents).toMatchObject([{ amount: 100, status: "canceled" }])
      expect(first.captured, "nothing is ever captured").toBe(0)

      // The same Checkout event delivered again: acknowledged, no second hold.
      const event = first.state.events.find((e) => e.type === "checkout.session.completed" && e.workspaceId === workspaceId)!
      const again = await json(await request.post(`${FAKE()}/__stripe/replay`, { data: { eventId: event.id } }), Handled)
      expect(again.status).toBe(200)
      const second = await holds(request, workspaceId)
      expect(second.intents).toHaveLength(1)
      expect(second.captured).toBe(0)
    } finally {
      await setStripe(request, { card: "" })
    }
  })

  test("a hold that stays up after a failed release is released on the retry and still never captured", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "stuck")
    await setStripe(request, { card: unique("fp_stuck"), refuseRelease: true })

    try {
      await startsTrial(api, request).catch(() => undefined)
    } finally {
      await setStripe(request, { refuseRelease: false })
    }

    const before = await holds(request, workspaceId)
    expect(before.intents).toMatchObject([{ status: "requires_capture" }])
    const event = before.state.events.find((e) => e.type === "checkout.session.completed" && e.workspaceId === workspaceId)!
    expect((await json(await request.post(`${FAKE()}/__stripe/replay`, { data: { eventId: event.id } }), Handled)).status).toBe(200)
    const after = await holds(request, workspaceId)
    expect(after.intents, "the retry reuses the hold").toMatchObject([{ status: "canceled" }])
    expect(after.captured).toBe(0)
    await setStripe(request, { card: "" })
  })

  test("Stripe not answering the $1 check retries the event instead of cancelling a good card's trial", async ({ playwright, request }) => {
    // Failure modes: a 5xx read as a decline (trial cancelled, card detached); the retry placing a second hold; the hold captured.
    const { api, workspaceId } = await newTenant(playwright, "outage")
    await setStripe(request, { card: unique("fp_outage"), outageHold: true })

    try {
      await startsTrial(api, request).catch(() => undefined)
    } finally {
      await setStripe(request, { outageHold: false })
    }

    const before = await holds(request, workspaceId)
    expect(before.intents, "no hold was placed").toEqual([])
    expect(before.subs.map((s) => s.status), "the trial was not cancelled").toEqual(["trialing"])
    expect(before.state.detached, "the card stays").not.toContain(`pm_${before.subs[0]!.fingerprint}`)
    const event = before.state.events.find((e) => e.type === "checkout.session.completed" && e.workspaceId === workspaceId)!
    expect((await json(await request.post(`${FAKE()}/__stripe/replay`, { data: { eventId: event.id } }), Handled)).status).toBe(200)
    expect(await plan(api, "outage", "after the retry")).toMatchObject({ status: "trialing", cardCheckFailed: false })
    const after = await holds(request, workspaceId)
    expect(after.intents).toMatchObject([{ status: "canceled" }])
    expect(after.captured).toBe(0)
    await setStripe(request, { card: "" })
  })
  test("Start plan now asks before it charges, and Confirm ends the trial", async ({ browser, request }) => {
    // Failure modes: one click charges the card; Cancel still ends the trial; Confirm leaves the trial running.
    const { context, page, request: api } = await freshUser(browser, inst.base)
    await setStripe(request, { card: unique("fp_endnow") })

    try {
      await startsTrial(api, request)
      await page.goto("/settings?section=billing")
      await page.getByRole("button", { name: "Start plan now" }).click()
      const confirm = page.getByTestId("end-trial-confirm")
      await expect(confirm).toContainText("Your card is charged today")
      expect(await plan(api, "end-now", "asked, not confirmed")).toMatchObject({ status: "trialing" })
      await confirm.getByRole("button", { name: "Cancel" }).click()
      await expect(confirm).toBeHidden()
      expect(await plan(api, "end-now", "cancelled")).toMatchObject({ status: "trialing" })
      await page.getByRole("button", { name: "Start plan now" }).click()
      await confirm.getByRole("button", { name: "Confirm" }).click()
      await expect(confirm).toBeHidden()
      await expect.poll(async () => (await plan(api, "end-now", "confirmed")).status).toBe("active")
    } finally {
      await setStripe(request, { card: "" })
      await context.close()
    }
  })
  test("a card that fails the $1 check cancels the plan, comes off the customer, keeps the trial available and says why", async ({ browser, request }) => {
    const { context, page, request: api } = await freshUser(browser, inst.base)
    const me = await json(await api.get("/v1/me"), Me)
    await setStripe(request, { card: unique("fp_fail"), failHold: true })

    try {
      await startsTrial(api, request)
    } finally {
      await setStripe(request, { failHold: false })
    }

    const status = await plan(api, "hold-failed", "after a failed hold")
    expect(status).toMatchObject({ status: "canceled", trialAvailable: true, trialRefused: false, cardCheckFailed: true, canSchedule: false, canConnect: false })
    const held = await holds(request, me.workspaceId)
    expect(held.intents, "nothing was held").toEqual([])
    expect(held.subs.map((s) => s.status)).toEqual(["canceled"])
    expect(held.state.detached).toContain(`pm_${held.subs[0]!.fingerprint}`)
    await page.goto("/settings?section=billing")
    await expect(page.getByTestId("billing-card-check")).toHaveText("Your card did not pass the $1 check, so the trial did not start. The check is released at once. Try another card.")

    // Another card starts the trial: it was not used up.
    await setStripe(request, { card: "" })
    await startsTrial(api, request)
    expect(await plan(api, "hold-failed", "another card")).toMatchObject({ status: "trialing", cardCheckFailed: false })
    expect((await holds(request, me.workspaceId)).captured).toBe(0)
    await context.close()
  })

  test("a card already used for a trial is refused before any hold is placed", async ({ playwright, request }) => {
    const first = await newTenant(playwright, "reuse-a")
    const second = await newTenant(playwright, "reuse-b")
    await setStripe(request, { card: unique("fp_reuse") })

    try {
      await startsTrial(first.api, request)
      await startsTrial(second.api, request)
      expect(await plan(second.api, "reuse-b", "same card")).toMatchObject({ trialRefused: true, cardCheckFailed: false, trialAvailable: false })
      expect((await holds(request, first.workspaceId)).intents).toHaveLength(1)
      expect((await holds(request, second.workspaceId)).intents, "no hold for the refused one").toEqual([])
    } finally {
      await setStripe(request, { card: "" })
    }
  })

  test("a trial connects up to the plan's number of different accounts, and ending it early lifts the limit", async ({ playwright, request }) => {
    const { api } = await newTenant(playwright, "cycle")
    expect((await api.post("/v1/billing/trial/end")).status(), "no plan to end").toBe(409)
    await startsTrial(api, request)
    const handles = Array.from({ length: 6 }, (_, i) => unique(`cy${i}`))
    const channels = []

    for (const handle of handles) channels.push(await connectFake(api, handle))

    // Cycling: disconnect one, connect another each time. The plan's count says there is room; the trial says no.
    for (const i of [0, 1, 2]) {
      expect((await api.delete(`/v1/channels/${channels[i]!.id}`)).ok()).toBe(true)
      expect(await refusal(await api.post("/v1/channels/fake", { data: { handle: unique("cycled") } }))).toEqual({ message: TRIAL_ACCOUNTS_MESSAGE, reason: "trial_limit" })
    }

    // The same accounts come back, whether disconnected or still connected.
    for (const i of [0, 1, 2, 3]) await connectFake(api, handles[i]!)
    expect((await plan(api, "cycle", "re-authorized")).accountsUsed).toBe(6)
    expect((await api.delete(`/v1/channels/${channels[0]!.id}`)).ok()).toBe(true)

    // Start the plan now: no longer a trial, and any account may be connected.
    const ended = await json(await api.post("/v1/billing/trial/end"), BillingStatus)
    expect(ended).toMatchObject({ status: "active", canSchedule: true })
    expect(ended.trialEnd === null || ended.trialEnd <= Date.now() + MINUTE, "Stripe's trial end is now").toBe(true)
    await connectFake(api, unique("after"))
    expect((await api.post("/v1/billing/trial/end")).status(), "not twice").toBe(409)
  })

  test("a trial day takes 20 copies, the 21st is refused, and a copy due after the trial ends is not counted", async ({ playwright, request }) => {
    const { api } = await newTenant(playwright, "daily")
    await startsTrial(api, request)
    const end = (await plan(api, "daily", "trial")).trialEnd!
    const ids = (await Promise.all(Array.from({ length: 6 }, (_, i) => connectFake(api, unique(`dy${i}`))))).map((c) => c.id)

    // A time on the trial's last UTC day, before it ends.
    const dayStart = Math.floor(end / DAY_MS) * DAY_MS
    const day = dayStart + Math.floor((end - dayStart) / 2)
    const copies = async (n: number, at: number) => schedule(api, (await createPost(api, `copies ${unique("t")}`)).id, ids.slice(0, n), at)

    for (const n of [6, 6, 6, 2]) expect((await copies(n, day)).publications).toHaveLength(n)

    // 20 are scheduled; one more is refused, and so is a post made with a time on that day, and nothing is left behind.
    const extra = await createPost(api, "the 21st")
    const refused = await api.post(`/v1/posts/${extra.id}/schedule`, { data: { channelIds: [ids[0]], dueAt: day } })
    expect(refused.status()).toBe(422)
    expect(JSON.stringify(await refused.json())).toContain("During the free trial, up to 20 posts go out a day. Pick another day, or start your plan now.")
    expect((await json(await api.get(`/v1/posts/${extra.id}`), Post)).publications).toHaveLength(0)
    const viaCreate = await api.post("/v1/posts", { data: { body: "21st by create", schedule: { channelIds: [ids[0]], dueAt: day } } })
    expect(viaCreate.status()).toBe(422)

    // Another day takes copies, and so does the moment after the trial ends on the same UTC day.
    expect((await copies(6, day - DAY_MS)).publications).toHaveLength(6)
    expect((await schedule(api, extra.id, ids, end + 1000)).publications).toHaveLength(6)

    // The plan running lifts the cap.
    await change(request, (await json(await api.get("/v1/me"), Me)).workspaceId, { status: "active" }, "subscription.updated")
    expect((await schedule(api, (await createPost(api, "after trial")).id, [ids[0]!], day)).publications).toHaveLength(1)
  })

  test("X numbers wait for the plan, Bluesky's do not, and the X read resumes when the plan runs", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "reads")
    await startsTrial(api, request)
    const xHandle = unique("tr-x")
    const x = { channelId: await connectVia(api, "x", xHandle) }
    const bsky = unique("tr-bsky")
    const bskyChannel = await api.post("/v1/channels/bluesky", { data: { identifier: bsky, appPassword: "app-password", service: FAKE() } })
    expect(bskyChannel.ok(), await bskyChannel.text()).toBe(true)
    const bskyId = (await json(bskyChannel, Channel)).id
    const reads = (handle: string, path: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Receipt)).filter((r) => r.path === path && r.handle === handle).length
    const sweep = async (time: number) => expect((await api.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(ANALYTICS_CRON)}&time=${time}`)).ok()).toBe(true)

    const publish = async (channelId: string, body: string) => {
      const post = await createPost(api, body)
      const copy = (await schedule(api, post.id, [channelId])).publications[0]!
      await untilState(api, copy.id, ["published"])

      return copy.id
    }

    const xCopy = await publish(x.channelId, `trial x ${unique("t")}`)
    const bskyCopy = await publish(bskyId, `trial bsky ${unique("t")}`)
    const farOn = Date.now() + 2 * DAY_MS

    // Everything is due. The sweep reads Bluesky's post and leaves X's.
    await sweep(farOn)
    await expect.poll(() => reads(bsky, "/xrpc/getPosts"), { timeout: 20_000 }).toBe(1)
    await pause(1500)
    expect(reads(xHandle, "/x/tweets/read"), "no X read in the trial").toBe(0)
    expect((await publication(api, xCopy)).metrics).toBeNull()
    expect((await publication(api, bskyCopy)).metrics).not.toBeNull()

    // A manual refresh is refused in plain words, and the profile check keeps working for Bluesky.
    const refresh = await api.post(`/v1/publications/${xCopy}/metrics/refresh`)
    expect(refresh.status()).toBe(422)
    expect(await refresh.text()).toContain("X numbers start when your plan starts.")
    expect(reads(xHandle, "/x/tweets/read")).toBe(0)

    // The plan starts: the next sweep reads the X post, with nothing done by the person.
    await change(request, workspaceId, { status: "active" }, "subscription.updated")
    await sweep(farOn)
    await expect.poll(() => reads(xHandle, "/x/tweets/read"), { timeout: 20_000 }).toBe(1)
    await expect.poll(async () => (await publication(api, xCopy)).metrics, { timeout: 20_000 }).not.toBeNull()
  })

  test("a series stops instead of putting a 21st copy on a full trial day, and carries on once the plan runs", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "seriescap")
    await startsTrial(api, request)
    const ids = (await Promise.all(Array.from({ length: 6 }, (_, i) => connectFake(api, unique(`sc${i}`))))).map((c) => c.id)
    const due = Math.ceil(later(60) / 60_000) * 60_000
    const time = new Date(due).toISOString().slice(11, 16)
    const daily = (body: string) => api.post("/v1/posts", { data: { body, schedule: { channelIds: [ids[0]], at: new Date(due).toISOString(), repeat: { frequency: "daily", time, timeZone: "UTC" } } } })
    const created = await daily(`Series ${unique("s")}`)
    expect(created.status(), await created.text()).toBe(200)
    const post = await json(created, Post)
    const mine = async () => (await json(await api.get("/v1/series"), Schema.Array(Series))).find((s) => s.id === post.seriesId)!

    // The next occurrence's UTC day takes 20 copies from other posts.
    const nextDay = due + DAY_MS

    for (const n of [6, 6, 6, 2]) expect((await schedule(api, (await createPost(api, `fill ${unique("f")}`)).id, ids.slice(0, n), nextDay)).publications).toHaveLength(n)

    await tick(api, due + 1000)
    expect((await untilState(api, post.publications[0]!.id, ["published"])).state).toBe("published")
    await tick(api, due + 2000)

    // Scheduling would refuse the 21st copy; the series has no one to refuse to, so it stops with the reason and adds nothing.
    const stopped = await mine()
    expect(stopped).toMatchObject({ state: "stopped", createdCount: 1, nextAt: null })
    expect(stopped.stopReason).toContain("During the free trial, up to 20 posts go out a day.")
    expect(stopped.stopReason).toContain("this series stopped")

    // A series made once the plan runs is not capped.
    await change(request, workspaceId, { status: "active" }, "subscription.updated")
    const again = await json(await daily(`Series again ${unique("s")}`), Post)
    await tick(api, due + 3000)
    await untilState(api, again.publications[0]!.id, ["published"])
    await tick(api, due + 4000)
    expect(((await json(await api.get("/v1/series"), Schema.Array(Series))).find((s) => s.id === again.seriesId)!)).toMatchObject({ state: "active", createdCount: 2 })
  })

  test("a reply that waits for likes on X is refused during the trial, time-only waits and other networks are not, and the plan lifts it", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "gate")
    await startsTrial(api, request)
    const x = await connectVia(api, "x", unique("gate-x"))
    const bsky = await api.post("/v1/channels/bluesky", { data: { identifier: unique("gate-bsky"), appPassword: "app-password", service: FAKE() } })
    expect(bsky.ok(), await bsky.text()).toBe(true)
    const bskyId = (await json(bsky, Channel)).id

    const send = (channelId: string, part: { delayMinutes?: number; minLikes?: number; minReplies?: number }, body = `gate ${unique("g")}`, dueAt = later(60)) =>
      api.post("/v1/posts", { data: { body, thread: [{ body: "reply", ...part }], schedule: { channelIds: [channelId], dueAt } } })

    for (const gate of [{ minLikes: 5 }, { minReplies: 2 }]) {
      const refused = await send(x, gate)
      expect(refused.status()).toBe(422)
      expect(await refused.text()).toContain("During the free trial, replies that wait for likes on X start when your plan starts.")
    }

    // A gate set for every later part on the account is refused the same way.
    const viaLater = await api.post("/v1/posts", { data: { body: "later gate", thread: [{ body: "reply" }], variants: [{ channelId: x, body: null, later: { minLikes: 5 } }], schedule: { channelIds: [x], dueAt: later(60) } } })
    expect(viaLater.status()).toBe(422)

    // A time-only wait on X, and a likes gate on a network PostJr reads in the trial, are scheduled.
    expect((await send(x, { delayMinutes: 30 })).status()).toBe(200)
    expect((await send(bskyId, { minLikes: 5 })).status()).toBe(200)

    // A gate on a copy due after the trial ends is read by the plan, so it is allowed.
    const end = (await plan(api, "gate", "trial")).trialEnd!
    expect((await send(x, { minLikes: 5 }, "after the trial", end + DAY_MS)).status()).toBe(200)

    // The plan starts: the gate is accepted.
    await change(request, workspaceId, { status: "active" }, "subscription.updated")
    expect((await send(x, { minLikes: 5 })).status()).toBe(200)
  })

  test("an exempt workspace is entitled whatever its subscription says", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "exempt")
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
    expect((await api.post("/v1/billing/checkout", { data: STARTER })).status(), "an exempt workspace has no plan to start").toBe(409)
  })
})

test("billing is off without a Stripe key: everything is open and the webhook route does not exist", async ({ request }) => {
  const status = await json(await request.get("/v1/billing"), BillingStatus)
  expect(status).toMatchObject({ enabled: false, canConnect: true, canSchedule: true, accountLimit: null })
  expect((await request.post("/v1/billing/checkout", { data: STARTER })).status()).toBe(409)
  expect((await request.post("/v1/billing/webhook", { data: "{}", headers: { "stripe-signature": "t=1,v1=00" } })).status()).toBe(404)
  await test.info().attach("billing-off.json", { body: JSON.stringify(status, null, 2), contentType: "application/json" })
})
