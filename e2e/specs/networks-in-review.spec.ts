/**
 * Networks the network itself has not approved yet (NETWORKS_IN_REVIEW, with REVIEW_WORKSPACES as the owner's way in).
 * A second instance starts with nothing listed, a user connects X, then it restarts on the same database with
 * `x,tiktok` listed and one other workspace named as a review workspace.
 *
 * Failure modes guarded against:
 * - the list is empty on the main stack's defaults, or leaks into another network (LinkedIn stays connectable)
 * - a listed network is still drawn as a Connect button (Accounts list or Add account sheet), or has no "Awaiting approval" row
 * - starting a connect or a reconnect for a listed network answers a consent URL, or a refusal that does not say why
 * - the review workspace is refused or shown "Awaiting approval", or the list is read from /health, which is the same for everyone
 * - a channel connected before the listing stops publishing, or drops out of Accounts
 * - "Awaiting approval" overflows at 390px, or is drawn as a pill
 */
import { mkdir } from "node:fs/promises"
import type { ChildProcess } from "node:child_process"
import { Schema } from "effect"
import { Me } from "../../packages/domain/src/api.ts"
import { type Instance, instance } from "../instance.ts"
import { connectVia } from "../oauth.ts"
import { createPost, expect, FAKE, freshUser, json, parallelIndex, schedule, test, untilState } from "../support.ts"

const Refusal = Schema.Struct({ message: Schema.String })

const SHOTS = "results/networks-in-review"

test.describe.serial("networks in review", () => {
  let inst: Instance
  let worker: ChildProcess | undefined

  const start = (env: Record<string, string>, keep: boolean) => inst.start({ stage: `e2e-in-review-${parallelIndex()}`, env: { FAKE_PROVIDER_URL: FAKE(), ...env }, keep })

  test.beforeAll(async () => {
    inst = instance("in-review", 4)
    worker = await start({}, false)
    await mkdir(SHOTS, { recursive: true })
  })

  test.afterAll(async () => {
    if (worker) await inst.stop(worker)
  })

  test("a channel connected before the listing, and a review workspace, keep working while everyone else sees the listed networks as Awaiting approval", async ({ browser }) => {
    const owner = await freshUser(browser, inst.base)
    const reviewer = await freshUser(browser, inst.base, { width: 390, height: 844 })
    const xChannel = await connectVia(owner.request, "x", "in-review-x")
    const reviewerWorkspace = (await json(await reviewer.request.get("/v1/me"), Me)).workspaceId
    expect((await json(await owner.request.get("/v1/me"), Me)).inReview, "nothing is listed by default").toEqual([])

    await inst.stop(worker!)
    worker = await start({ E2E_NETWORKS_IN_REVIEW: "x,tiktok", E2E_REVIEW_WORKSPACES: reviewerWorkspace }, true)

    expect((await json(await owner.request.get("/v1/me"), Me)).inReview).toEqual(["x", "tiktok"])
    expect((await json(await reviewer.request.get("/v1/me"), Me)).inReview).toEqual([])

    // Not the review workspace: no consent URL for a listed network, for a new account or a reconnect; LinkedIn is not listed.
    for (const network of ["tiktok", "x"]) {
      const refused = await owner.request.post(`/v1/channels/oauth/${network}/connect`)
      expect(refused.status()).toBe(400)
      expect((await json(refused, Refusal)).message).toMatch(/awaiting approval.*once \w+ approves PostJr's app/)
    }

    const reconnect = await owner.request.post(`/v1/channels/${xChannel}/reconnect`)
    expect(reconnect.status()).toBe(400)
    expect((await json(reconnect, Refusal)).message).toMatch(/awaiting approval.*approves PostJr's app/)
    expect((await owner.request.post("/v1/channels/oauth/linkedin/connect")).ok()).toBe(true)

    // The review workspace connects as before.
    for (const network of ["tiktok", "x"]) expect((await reviewer.request.post(`/v1/channels/oauth/${network}/connect`)).ok(), network).toBe(true)

    await owner.page.goto("/accounts")
    const list = owner.page.getByRole("region", { name: "Add an account" })
    await expect(list.getByTestId("awaiting-approval")).toHaveText([/TikTok\s*Awaiting approval/, /X\s*Awaiting approval/])
    await expect(list.getByRole("button", { name: /Connect (TikTok|X)$/ })).toHaveCount(0)
    await expect(list.getByRole("button", { name: "Connect LinkedIn" })).toBeVisible()
    // The account connected before the listing is still in Accounts.
    await expect(owner.page.getByText("in-review-x").first()).toBeVisible()
    await owner.page.screenshot({ path: `${SHOTS}/accounts-owner.png`, fullPage: true })

    await reviewer.page.goto("/accounts")
    await reviewer.page.getByRole("button", { name: "Add account" }).first().click()
    const sheet = reviewer.page.getByRole("dialog", { name: "Add account" })
    await expect(sheet.getByRole("button", { name: "TikTok" })).toBeVisible()
    await expect(sheet.getByRole("button", { name: "X", exact: true })).toBeVisible()
    await expect(sheet.getByTestId("awaiting-approval")).toHaveCount(0)
    expect(await reviewer.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await reviewer.page.screenshot({ path: `${SHOTS}/accounts-reviewer-390.png`, fullPage: true })

    // A channel connected before the listing still publishes.
    const post = await createPost(owner.request, "Published after X went into review")
    const id = (await schedule(owner.request, post.id, [xChannel])).publications[0]!.id
    const done = await untilState(owner.request, id, ["published"], 60_000)
    await test.info().attach("receipt.json", { body: JSON.stringify({ publicationId: id, state: done.state }, null, 2), contentType: "application/json" })

    await owner.context.close()
    await reviewer.context.close()
  })
})
