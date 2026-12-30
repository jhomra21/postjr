/**
 * The subscription machine's holes (docs/state-machines/accounts-billing.md: P-M1-1 to P-M1-5), against an instance with
 * Stripe on and the fake network's Stripe (e2e/fake/stripe.ts). Every change reaches PostJr as a signed webhook, or, for
 * the reconcile, not at all; nothing here writes the table directly.
 *
 * Failure modes guarded against:
 * - an account deleted before its Checkout's webhooks arrive leaves the subscription charging, with no row anywhere to show it (the events are dropped and recorded as handled)
 * - a second Checkout can be opened while the first is paid and its webhooks are late, so one person pays twice; or two open Checkouts become two sessions
 * - a second subscription for a workspace that has a live one is dropped silently and keeps charging, or takes the row over
 * - after the grace the API and the web app still say "you can schedule posts until <a past day>"
 * - a cancelled plan shows the pages as if it could schedule, with no word that it cannot
 * - a subscription cancelled at Stripe whose webhook never arrived stays entitled for ever; a row compared a minute ago is read again
 * - with many stale rows, one is left for another day; a read Stripe fails stops the others, or cancels a customer who still pays
 * - an old event for a refused-trial subscription brings it back to trialing (the refusal wrote event time 0)
 * - a person who chooses another plan while a Checkout is open is sent to the open one (the old plan), or the same choice opens a second session
 *
 * Receipt: results/billing-machine/receipt.json, each test's plan states, the Stripe calls it caused and the rows' history.
 */
import { mkdir, writeFile } from "node:fs/promises"
import { readFileSync } from "node:fs"
import type { ChildProcess } from "node:child_process"
import { Schema } from "effect"
import { BillingStatus, BillingUrl, Me } from "../../packages/domain/src/api.ts"
import { DAY_MS } from "../../packages/domain/src/billing.ts"
import type { ReceiptEntry } from "../fake/meta.ts"
import { type Instance, instance } from "../instance.ts"
import { localState } from "../local-state.ts"
import { maintain } from "../oauth.ts"
import { change, PRICE_ENV, releaseWebhooks, setupStripe, STARTER, startsTrial, subscribesAgain, type StripeSetup } from "../stripe.ts"
import { type APIRequestContext, expect, FAKE, freshUser, json, jsonLine, parallelIndex, passwordAccount, pause, type Playwright, Receipt, receiptsFile, SIGNED_OUT, test, signUp, newAccount } from "../support.ts"

const SECRET = "whsec_e2e_billing_machine"

const State = Schema.Struct({
  sessions: Schema.Array(Schema.Struct({ id: Schema.String, workspaceId: Schema.String, completed: Schema.Boolean })),
  subscriptions: Schema.Array(Schema.Struct({ id: Schema.String, workspaceId: Schema.String, status: Schema.String })),
})

const Call = Schema.Struct({ ...Receipt.fields, method: Schema.String })

const history: Array<ReceiptEntry> = []

test.describe.serial("the subscription machine", () => {
  test.setTimeout(300_000)
  let inst: Instance
  let worker: ChildProcess | undefined

  const endpoint = () => `${inst.base}/v1/billing/webhook`
  const setStripe = (request: APIRequestContext, setup: Omit<StripeSetup, "webhookUrl" | "secret">) => setupStripe(request, { webhookUrl: endpoint(), secret: SECRET, ...setup })

  const newTenant = async (playwright: Playwright, label: string) => {
    const api = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })
    const account = await signUp(api, inst.base, newAccount(label))
    const me = await json(await api.get("/v1/me"), Me)

    return { api, workspaceId: me.workspaceId, account }
  }

  const billing = async (api: APIRequestContext, name: string, step: string) => {
    const status = await json(await api.get("/v1/billing"), BillingStatus)
    history.push({ test: name, step, status: status.status, lapsed: status.lapsed, graceEndsAt: status.graceEndsAt, canSchedule: status.canSchedule })

    return status
  }

  const stripeState = async (request: APIRequestContext) => json(await request.get(`${FAKE()}/__stripe/state`), State)

  /** The calls PostJr made to Stripe for one subscription, from the fake's receipts. */
  const calls = (subscriptionId: string) =>
    readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Call)).filter((r) => r.handle === subscriptionId && r.path.startsWith("/v1/subscriptions")).map((r) => `${r.method} ${r.path} ${r.status}`)

  const reads = (subscriptionId: string) => calls(subscriptionId).filter((c) => c.startsWith("GET")).length
  const sql = <T>(statement: string) => localState(inst.state).sql<T>(statement)

  /** The daily run queues the comparisons, a few workspaces to a message. */
  const compared = (workspaceId: string) =>
    expect.poll(() => sql<{ at: number | null }>(`SELECT reconciled_at AS at FROM subscription WHERE workspace_id = '${workspaceId}'`)[0]!.at, { timeout: 60_000, intervals: [100] }).not.toBeNull()

  const sessionsOf = (workspaceId: string) =>
    readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Call)).filter((r) => r.handle === workspaceId && r.path === "/v1/checkout/sessions")

  test.beforeAll(async ({ playwright }) => {
    // Shares the billing spec's port slot: Playwright runs one file at a time per worker, and each stops its instance in afterAll.
    inst = instance("billing-machine", 3)
    worker = await inst.start({
      stage: `e2e-billing-machine-${parallelIndex()}`,
      env: { FAKE_PROVIDER_URL: FAKE(), E2E_STRIPE_SECRET_KEY: "sk_test_e2e", E2E_STRIPE_WEBHOOK_SECRET: SECRET, ...PRICE_ENV },
    })
    await mkdir("results/billing-machine", { recursive: true })
    const request = await playwright.request.newContext()
    await setStripe(request, { clockBehindMs: 0, hold: false, card: "" })
    await request.dispose()
  })

  test.afterAll(async () => {
    if (worker) await inst.stop(worker)
    await writeFile("results/billing-machine/receipt.json", JSON.stringify(history, null, 2))
  })

  test("P-M1-1: a Checkout paid just before the account was deleted is cancelled when its webhooks arrive", async ({ playwright, request }) => {
    const { api, workspaceId, account } = await newTenant(playwright, "gone")
    await setStripe(request, { hold: true })

    try {
      // Paid on Stripe's page; its webhooks are late, and the account is deleted meanwhile (no plan row yet, so nothing was cancelled).
      const { url } = await json(await api.post("/v1/billing/checkout", { data: STARTER }), BillingUrl)
      expect((await request.post(`${url}/complete`, { maxRedirects: 0 })).status()).toBe(303)
      const paid = (await stripeState(request)).subscriptions.find((s) => s.workspaceId === workspaceId)!
      const removed = await api.post("/api/auth/delete-user", { data: { password: (await passwordAccount(account, inst.base)).password }, headers: { origin: inst.base } })
      expect(removed.status(), await removed.text()).toBe(200)

      await releaseWebhooks(request)

      const after = (await stripeState(request)).subscriptions.find((s) => s.id === paid.id)!
      history.push({ test: "P-M1-1", step: "after late webhooks", subscription: paid.id, stripeStatus: after.status, calls: calls(paid.id) })
      expect(calls(paid.id).filter((c) => c.startsWith("DELETE")), "Stripe was told to cancel the orphan").toContain("DELETE /v1/subscriptions 200")
      expect(after.status).toBe("canceled")
    } finally {
      await setStripe(request, { hold: false })
    }
  })

  test("P-M1-2: a second Checkout is not opened while the first is open or paid and late", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "twice")
    await setStripe(request, { hold: true })

    try {
      // Two tabs, one open Checkout: the same page comes back, not a second session.
      const first = await json(await api.post("/v1/billing/checkout", { data: STARTER }), BillingUrl)
      const again = await json(await api.post("/v1/billing/checkout", { data: STARTER }), BillingUrl)
      expect(again.url, "the open Checkout is returned").toBe(first.url)
      expect(sessionsOf(workspaceId)).toHaveLength(1)

      // Paid, the webhooks late: the person is back on PostJr and offered Checkout again. It is refused, in words.
      expect((await request.post(`${first.url}/complete`, { maxRedirects: 0 })).status()).toBe(303)
      const refused = await api.post("/v1/billing/checkout", { data: STARTER })
      history.push({ test: "P-M1-2", step: "second Checkout while the first is paid", status: refused.status(), sessions: sessionsOf(workspaceId).length })
      expect(refused.status()).toBe(409)
      expect(await refused.text()).toContain("payment went through")
      expect(sessionsOf(workspaceId)).toHaveLength(1)

      await releaseWebhooks(request)
      expect(await billing(api, "P-M1-2", "webhooks arrived")).toMatchObject({ status: "trialing" })
    } finally {
      await setStripe(request, { hold: false })
    }
  })

  test("a person who picks another plan while a Checkout is open gets a Checkout for that plan, and the same pick gets the open one", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "repick")
    const open = (choice: { plan: string; interval: string }) => api.post("/v1/billing/checkout", { data: choice }).then((r) => json(r, BillingUrl))
    const starter = await open(STARTER)
    expect((await open(STARTER)).url, "the same plan is the open Checkout").toBe(starter.url)
    const pro = await open({ plan: "pro", interval: "year" })
    expect(pro.url, "another plan is a new Checkout").not.toBe(starter.url)
    expect((await open({ plan: "pro", interval: "year" })).url).toBe(pro.url)
    expect(sessionsOf(workspaceId), "one Checkout per distinct plan").toHaveLength(2)

    // Paying the new one starts Pro, with the one trial.
    expect((await request.post(`${pro.url}/complete`, { maxRedirects: 0 })).status()).toBe(303)
    expect(await billing(api, "repick", "paid pro")).toMatchObject({ status: "trialing", plan: "pro", interval: "year", accountLimit: 30 })
  })

  test("P-M1-2: a second subscription for a workspace with a live one is cancelled, and the row stays on the first", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "extra")
    await startsTrial(api, request)
    const first = (await stripeState(request)).subscriptions.find((s) => s.workspaceId === workspaceId)!

    const extra = await subscribesAgain(request, workspaceId)

    history.push({ test: "P-M1-2", step: "extra subscription", first: first.id, extra, calls: calls(extra) })
    expect(calls(extra), "Stripe was told to cancel the extra subscription").toContain("DELETE /v1/subscriptions 200")
    const state = await stripeState(request)
    expect(state.subscriptions.find((s) => s.id === extra)?.status).toBe("canceled")
    expect(state.subscriptions.find((s) => s.id === first.id)?.status, "the first is untouched").toBe("trialing")
    expect(await billing(api, "P-M1-2", "after the extra")).toMatchObject({ status: "trialing" })
  })

  test("P-M1-4: a subscription cancelled at Stripe with no webhook is read at the daily run, and a fresh row is not", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "reconcile")
    await startsTrial(api, request)
    const sub = (await stripeState(request)).subscriptions.find((s) => s.workspaceId === workspaceId)!

    // Cancelled on Stripe's side; the webhook never comes.
    await change(request, workspaceId, { status: "canceled" })
    expect(await billing(api, "P-M1-4", "cancelled, no webhook")).toMatchObject({ status: "trialing", canSchedule: true })

    // The run of today finds the row too new to compare.
    const before = reads(sub.id)
    await maintain(api, Date.now())
    await pause(3000)
    expect(reads(sub.id), "a row with an event from today is not read").toBe(before)
    expect((await billing(api, "P-M1-4", "daily run, same day")).status).toBe("trialing")

    // Two days on, the row is old: it is read and follows Stripe.
    await maintain(api, Date.now() + 2 * DAY_MS)
    await compared(workspaceId)
    history.push({ test: "P-M1-4", step: "daily run, two days on", reads: reads(sub.id) - before })
    expect(reads(sub.id) - before, "the stale row is read once").toBe(1)
    expect(await billing(api, "P-M1-4", "reconciled")).toMatchObject({ status: "canceled", canSchedule: false })
  })

  test("P-M1-4: one daily run compares every stale subscription, and a read Stripe fails holds up no other and cancels nobody", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "last-in-line")
    await startsTrial(api, request)
    await change(request, workspaceId, { status: "canceled" })

    // 60 rows compared longer ago than this one. Stripe knows none of the first 57 (so they end), and fails to answer for the other 3.
    sql(`INSERT INTO workspace (id, name, created_at) SELECT 'many-' || value, 'Many', 0 FROM json_each('${JSON.stringify(Array.from({ length: 60 }, (_, i) => i + 1))}')`)
    sql(`INSERT INTO subscription (workspace_id, stripe_customer_id, stripe_subscription_id, status, trial_used, event_created, updated_at)
         SELECT id, 'cus_' || id, CASE WHEN CAST(substr(id, 6) AS INTEGER) > 57 THEN 'sub_unreadable_' ELSE 'sub_' END || id, 'active', 1, 0, 0 FROM workspace WHERE id LIKE 'many-%'`)

    try {
      await maintain(api, Date.now() + 2 * DAY_MS)
      await compared(workspaceId)
      expect(await billing(api, "P-M1-4 many", "the 61st row")).toMatchObject({ status: "canceled", canSchedule: false })
      const states = () => sql<{ status: string; n: number }>("SELECT status, COUNT(*) AS n FROM subscription WHERE workspace_id LIKE 'many-%' GROUP BY status ORDER BY status")
      await expect.poll(states, { timeout: 60_000 }).toEqual([{ status: "active", n: 3 }, { status: "canceled", n: 57 }])

      for (const n of [58, 59, 60]) await expect.poll(() => calls(`sub_unreadable_many-${n}`), { timeout: 60_000 }).toContain("GET /v1/subscriptions/read 500")
      expect(states(), "a failed read changes nothing").toEqual([{ status: "active", n: 3 }, { status: "canceled", n: 57 }])
      expect(sql("SELECT 1 FROM subscription WHERE workspace_id LIKE 'many-%' AND status = 'active' AND reconciled_at IS NOT NULL"), "and leaves the row stale, for a retry or tomorrow").toEqual([])
      history.push({ test: "P-M1-4 many", step: "one daily run", states: states() })
    } finally {
      sql("DELETE FROM subscription WHERE workspace_id LIKE 'many-%'")
      sql("DELETE FROM workspace WHERE id LIKE 'many-%'")
    }
  })

  test("P-M1-3: after the grace the plan is lapsed, in the API and in the web app's words", async ({ browser, request }) => {
    const { context, page, request: api } = await freshUser(browser, inst.base)
    // The subscription's whole life is 8 days old on Stripe's clock, so its failure is older than the 7-day grace.
    await setStripe(request, { clockBehindMs: 8 * DAY_MS })

    try {
      await startsTrial(api, request)
      const me = await json(await api.get("/v1/me"), Me)
      await change(request, me.workspaceId, { status: "active" }, "subscription.updated")
      expect(await billing(api, "P-M1-3", "active")).toMatchObject({ lapsed: false })
      await change(request, me.workspaceId, {}, "invoice.payment_failed")
      const lapsed = await billing(api, "P-M1-3", "grace over")
      expect(lapsed).toMatchObject({ status: "past_due", lapsed: true, canSchedule: false })

      await page.goto("/agenda")
      const banner = page.getByRole("status").filter({ hasText: "Your last payment failed" })
      await expect(banner).toContainText("scheduling and connecting are paused")
      await expect(banner).not.toContainText("You can schedule posts until")
      await page.goto("/settings?section=billing")
      await expect(page.getByTestId("billing-status")).toHaveText("Payment failed · scheduling and connecting are paused until you update your card")
      await page.screenshot({ path: "results/billing-machine/billing-lapsed.png", animations: "disabled" })
    } finally {
      await setStripe(request, { clockBehindMs: 0 })
      await context.close()
    }
  })

  test("a cancelled plan shows the same banner as a lapsed one, on every page", async ({ browser, request }) => {
    const { context, page, request: api } = await freshUser(browser, inst.base)

    try {
      await startsTrial(api, request)
      const me = await json(await api.get("/v1/me"), Me)
      await change(request, me.workspaceId, { status: "canceled" }, "subscription.deleted")
      expect(await billing(api, "web access", "cancelled")).toMatchObject({ status: "canceled", canSchedule: false })

      await page.goto("/agenda")
      await expect(page.getByRole("status").filter({ hasText: "Your plan has ended" })).toContainText("scheduling and connecting are paused")
      await page.screenshot({ path: "results/billing-machine/billing-cancelled.png", animations: "disabled" })
    } finally {
      await context.close()
    }
  })

  /** One event as Stripe would send it, straight to this instance's webhook. */
  const sendRaw = async (request: APIRequestContext, type: string, object: ReceiptEntry) => {
    const response = await request.post(`${FAKE()}/__stripe/send`, { data: { type, object, webhookUrl: endpoint(), sign: "valid" } })
    expect(response.ok(), await response.text()).toBe(true)

    return json(response, Schema.Struct({ status: Schema.Finite }))
  }

  const deletes = (subscriptionId: string) => calls(subscriptionId).filter((c) => c.startsWith("DELETE"))

  test("P-M1-1: two subscriptions for one workspace arriving together leave one, and the other is cancelled", async ({ playwright, request }) => {
    const rounds = await Promise.all(["race-a", "race-b", "race-c", "race-d"].map((label) => newTenant(playwright, label)))
    const ids = (workspaceId: string) => ["a", "b"].map((side) => `sub_race_${workspaceId}_${side}`)

    const answers = await Promise.all(
      rounds.flatMap(({ workspaceId }) =>
        ids(workspaceId).map((id) => sendRaw(request, "customer.subscription.created", { id, object: "subscription", customer: `cus_${id}`, status: "active", metadata: { workspace_id: workspaceId }, current_period_end: Math.floor(Date.now() / 1000) + 86_400 })),
      ),
    )

    expect(answers.map((a) => a.status)).toEqual(answers.map(() => 200))

    for (const { api, workspaceId } of rounds) {
      const cancelled = ids(workspaceId).filter((id) => deletes(id).length > 0)
      history.push({ test: "P-M1-1 race", step: "both admitted at once", workspaceId, cancelled })
      expect(cancelled, "exactly one of the two is cancelled at Stripe").toHaveLength(1)
      expect(await billing(api, "P-M1-1 race", "after the pair")).toMatchObject({ status: "active" })
    }
  })

  test("P-M1-2: two Checkout clicks at once open one session", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "clicks")
    const [first, second] = await Promise.all([api.post("/v1/billing/checkout", { data: STARTER }), api.post("/v1/billing/checkout", { data: STARTER })])
    const urls = [(await json(first, BillingUrl)).url, (await json(second, BillingUrl)).url]
    const sessions = (await stripeState(request)).sessions.filter((s) => s.workspaceId === workspaceId)
    history.push({ test: "P-M1-2 clicks", step: "two clicks at once", urls, sessions: sessions.length })
    expect(sessions, "Stripe holds one session").toHaveLength(1)
    expect(urls[0]).toBe(urls[1])
  })

  test("P-M1-1: a subscription that reaches a workspace deleted while the webhook was mid-way is cancelled", async ({ playwright, request }) => {
    const { api, workspaceId, account } = await newTenant(playwright, "midway")
    await setStripe(request, { hold: true })

    try {
      // Paid on Stripe, its webhooks held back for good: the fake has the subscription, PostJr has no row.
      const { url } = await json(await api.post("/v1/billing/checkout", { data: STARTER }), BillingUrl)
      expect((await request.post(`${url}/complete`, { maxRedirects: 0 })).status()).toBe(303)
      const paid = (await stripeState(request)).subscriptions.find((s) => s.workspaceId === workspaceId)!

      // The Checkout's event is handled up to its read of the subscription, where the fake holds it.
      await setStripe(request, { gateReads: true })
      const handling = sendRaw(request, "checkout.session.completed", { id: "cs_midway", object: "checkout.session", mode: "subscription", client_reference_id: workspaceId, customer: "cus_midway", subscription: paid.id })
      await expect.poll(() => calls(paid.id).filter((c) => c.startsWith("GET")).length).toBe(1)

      const removed = await api.post("/api/auth/delete-user", { data: { password: (await passwordAccount(account, inst.base)).password }, headers: { origin: inst.base } })
      expect(removed.status(), await removed.text()).toBe(200)
      await setStripe(request, { gateReads: false })
      expect((await handling).status).toBe(200)

      const after = (await stripeState(request)).subscriptions.find((s) => s.id === paid.id)!
      history.push({ test: "P-M1-1 midway", step: "webhook finished after the deletion", subscription: paid.id, stripeStatus: after.status, calls: calls(paid.id) })
      expect(deletes(paid.id), "Stripe was told to cancel it").toContain("DELETE /v1/subscriptions 200")
      expect(after.status).toBe("canceled")
    } finally {
      await setStripe(request, { gateReads: false, hold: false })
      await releaseWebhooks(request)
    }
  })

  test("P-M1-4: a cancellation made in the second of a reconcile still applies", async ({ playwright, request }) => {
    const { api, workspaceId } = await newTenant(playwright, "same-second")
    await startsTrial(api, request)
    await change(request, workspaceId, { status: "active" })

    await maintain(api, Date.now() + 2 * DAY_MS)
    await compared(workspaceId)
    expect(await billing(api, "P-M1-4 second", "reconciled")).toMatchObject({ status: "active" })
    const [row] = sql<{ at: number }>(`SELECT reconciled_at AS at FROM subscription WHERE workspace_id = '${workspaceId}'`)

    // Stripe's clock is set back to the comparison's second, so the event below shares it.
    await setStripe(request, { clockBehindMs: Date.now() - row!.at })

    try {
      await change(request, workspaceId, { status: "canceled" }, "subscription.deleted")
      expect(await billing(api, "P-M1-4 second", "cancelled in the same second")).toMatchObject({ status: "canceled", canSchedule: false })
    } finally {
      await setStripe(request, { clockBehindMs: 0 })
    }
  })

  test("P-M1-5: the subscription's created event arriving after the refusal cannot bring it back", async ({ playwright, request }) => {
    const first = await newTenant(playwright, "fp-a")
    const second = await newTenant(playwright, "fp-b")
    await setStripe(request, { card: "fp_machine_card" })

    try {
      await startsTrial(first.api, request)

      // Stripe keeps no order: the Checkout's event reaches PostJr first (the row is made as refused), the subscription's created event, made 2s earlier, after it.
      await setStripe(request, { hold: true })
      const { url } = await json(await second.api.post("/v1/billing/checkout", { data: STARTER }), BillingUrl)
      expect((await request.post(`${url}/complete`, { maxRedirects: 0 })).status()).toBe(303)
      await releaseWebhooks(request, true)
      expect(await billing(second.api, "P-M1-5", "refused, created event late")).toMatchObject({ status: "canceled", trialRefused: true, canSchedule: false })
    } finally {
      await setStripe(request, { card: "", hold: false })
    }
  })
})
