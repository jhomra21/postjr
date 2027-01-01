/**
 * Abuse limits (docs/research/abuse-limits-plan.md), against two instances of their own whose limits are lowered with
 * FAKE_LIMITS so each is reached in a few calls: "abuse" has Stripe on (plans and trials) and Turnstile's test keys,
 * "abuse-rate" has the per-minute limits at 20 and 5. The main stack keeps every limit out of reach.
 * Every refusal is read as a client sees it: status, `_tag`, a plain message, and Retry-After equal to `retryAfter`.
 *
 * Failure modes guarded against:
 * - a limit that is not enforced: one more call than the number goes through, or only the first of two parallel calls is counted
 * - a refusal that writes anyway (a post, an upload, a key, a copy) or leaves half a batch behind
 * - a limit counted on the wrong thing: another workspace's work, a post's own copies when it is rescheduled, a retry of a post that already exists, a copy outside the 24 hours around the time
 * - a limit that blocks too much: a sign-up limit that blocks sign-in, one workspace's flood that blocks another, a refused X total that blocks a Bluesky account
 * - a 429 with no Retry-After header, a header that disagrees with `retryAfter`, or a message that gives no wait
 * - a bulk of posts past the limit that fails whole instead of saying which posts were made
 * - MCP or the CLI that hide the refusal or its wait
 * - a no-plan workspace that gets the paid numbers, a trial that gets the paid X total, an active plan that keeps the trial's
 * - a sign-up with no Turnstile token, or a refused one, that creates an account; a token that is spent twice
 * - a page that shows a raw error instead of the plain words, in the composer (per account) or on the sign-up form
 * - the composer's refusal or the sign-up form's message overlaps or overflows at 390px
 * - a schedule naming one account leaves the post's waiting or published copy for another out of the waiting limit, the trial's day or a
 *   network's total; or an edit that swaps one account for another counts the copy it cancels and is refused
 * - a save that adds nothing to a number already passed is refused: a longer thread or a move within the day on a full trial day, or an
 *   unchanged account rechecked because another account was added. And the other way: a copy that does add to the number gets through
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Schema } from "effect"
import { mkdir, writeFile } from "node:fs/promises"
import { Health, Invalid, Me, type PatchPostInput, Post } from "../../packages/domain/src/api.ts"
import { LANDSCAPE_PNG, LOCATION_GIF, LOCATION_JPG, LOCATION_PNG, SQUARE_JPG } from "../fixtures.ts"
import { type Instance, instance } from "../instance.ts"
import { localState } from "../local-state.ts"
import { connectVia } from "../oauth.ts"
import { change, setupStripe, startsTrial } from "../stripe.ts"
import { addAccounts, type APIRequestContext, type APIResponse, type Browser, clientId, connectFake, CreatedKey, expect, FAKE, json, jsonLine, later, OWNER, parallelIndex, passwordAccount, type Playwright, runCli, scheduleAt, SIGNED_OUT, test, unique } from "../support.ts"

const DAY = 86_400_000

const SECRET = "whsec_e2e_abuse"

/** Cloudflare's published Turnstile test keys: the site key always passes, and its secret always verifies (the fake network's siteverify, via siteVerifyURLOverride). */
const TURNSTILE = { secret: "1x0000000000000000000000000000000AA", siteKey: "1x00000000000000000000AA", token: "XXXX.DUMMY.TOKEN.XXXX" }

const LIMITS = { fake: 2, postsPerDay: 6, postsPerDayNoPlan: 2, postsWaiting: 5, uploadsPerDay: 3, uploadBytesPerDay: 200_000, uploadBytesPerDayNoPlan: 50_000, apiKeys: 2, signUpsPerHour: 2, mailsPerHour: 2, xPerDay: 4, xPerDayTrial: 2 }

const RATE_LIMITS = { requestsPerMinute: 20, writesPerMinute: 5 }

const SHOTS = "results/abuse-limits"

const Refused = Schema.TaggedStruct("TooManyRequests", { message: Schema.String, retryAfter: Schema.Finite })

/** What each refusal looked like to its caller, kept as the receipt of this run. */
const seen: Array<{ test: string; step: string; status: number; retryAfterHeader: string | null; body: unknown }> = []

/** A new address for each sign-up, so the sign-up limit never decides a test about something else. */
let addresses = 0

const address = () => `10.${parallelIndex()}.${(addresses >> 8) & 255}.${addresses++ & 255}`

/** Checks a 429 the way a client reads it and records it: the tag, a message with a wait in words, and Retry-After equal to `retryAfter`. */
const expectRefused = async (response: APIResponse, step: string) => {
  const text = await response.text()
  expect(response.status(), text).toBe(429)
  const body = jsonLine(Refused)(text)
  const header = response.headers()["retry-after"] ?? null
  seen.push({ test: test.info().title, step, status: 429, retryAfterHeader: header, body })
  expect(body.retryAfter).toBeGreaterThan(0)
  expect(header, "Retry-After names the same wait as retryAfter").toBe(String(body.retryAfter))
  expect(body.message).toMatch(/try again in (a minute|\d+ (minute|hour)s?)/i)

  return body
}

test.describe.serial("abuse limits on instances with lowered numbers", () => {
  test.setTimeout(600_000)
  let abuse: Instance
  let rate: Instance
  let workers: Array<Awaited<ReturnType<Instance["start"]>>> = []

  /** A new user with a workspace of their own on `inst`; sign-up carries Turnstile's test token where the instance asks for it. */
  const signUp = async (playwright: Playwright, inst: Instance, label: string, ip = address()) => {
    const api = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": ip } })
    const account = { ...OWNER, email: `${unique(label)}@example.com` }
    const headers = { origin: inst.base, ...(inst === abuse && { "x-captcha-response": TURNSTILE.token }) }
    const response = await api.post("/api/auth/sign-up/email", { data: await passwordAccount(account, inst.base), headers })
    expect(response.ok(), await response.text()).toBe(true)
    const me = await json(await api.get("/v1/me"), Me)

    return { api, workspaceId: me.workspaceId, account, ip }
  }

  /** A user whose workspace is on its 7-day trial. */
  const trialUser = async (playwright: Playwright, request: APIRequestContext, label: string) => {
    const user = await signUp(playwright, abuse, label)
    await startsTrial(user.api, request)

    return user
  }

  const draftIn = (api: APIRequestContext, body: string, id?: string) => api.post("/v1/posts", { data: { body, ...(id && { id }) } })

  const scheduleIn = (api: APIRequestContext, postId: string, channelIds: Array<string>, dueAt: number) => api.post(`/v1/posts/${postId}/schedule`, { data: { channelIds, dueAt } })

  test.beforeAll(async ({ playwright }) => {
    abuse = instance("abuse", 9)
    rate = instance("abuse-rate", 8)

    workers = [
      await abuse.start({
        stage: `e2e-abuse-${parallelIndex()}`,
        env: { FAKE_PROVIDER_URL: FAKE(), E2E_LIMITS: JSON.stringify(LIMITS), E2E_STRIPE_SECRET_KEY: "sk_test_e2e", E2E_STRIPE_WEBHOOK_SECRET: SECRET, E2E_STRIPE_PRICE_ID: "price_fake_29", E2E_TURNSTILE_SECRET_KEY: TURNSTILE.secret, E2E_TURNSTILE_SITE_KEY: TURNSTILE.siteKey },
      }),
      await rate.start({ stage: `e2e-abuse-rate-${parallelIndex()}`, env: { FAKE_PROVIDER_URL: FAKE(), E2E_LIMITS: JSON.stringify(RATE_LIMITS) } }),
    ]

    const request = await playwright.request.newContext()
    await setupStripe(request, { webhookUrl: `${abuse.base}/v1/billing/webhook`, secret: SECRET, clockBehindMs: 0 })
    await request.dispose()
    await mkdir(SHOTS, { recursive: true })
  })

  test.afterAll(async () => {
    await writeFile(`${SHOTS}/receipt.json`, JSON.stringify({ limits: { abuse: LIMITS, rate: RATE_LIMITS }, refusals: seen }, null, 2))

    for (const [i, worker] of workers.entries()) await [abuse, rate][i]!.stop(worker)
  })

  test("an account takes its number of posts in any 24 hours; the refusal names the account and writes nothing", async ({ playwright, request }) => {
    const { api } = await trialUser(playwright, request, "cap")
    const [a, b] = [await connectFake(api, unique("capa")), await connectFake(api, unique("capb"))]
    const due = later(300)
    const [p1, p2, p3, p4] = await Promise.all([1, 2, 3, 4].map(async (n) => json(await draftIn(api, `Cap ${n}`), Post)))

    // Two fit; the same account a third time within 24 hours is refused in words naming it, and nothing is scheduled.
    expect((await scheduleIn(api, p1!.id, [a.id], due)).ok()).toBe(true)
    expect((await scheduleIn(api, p2!.id, [a.id], due + 60_000)).ok()).toBe(true)
    const refused = await scheduleIn(api, p3!.id, [a.id], due + 23 * 60 * 60_000)
    expect(refused.status()).toBe(422)
    const body = jsonLine(Invalid)(await refused.text())
    seen.push({ test: test.info().title, step: "third post for one account", status: 422, retryAfterHeader: null, body })
    expect(body.problems?.[a.id]).toEqual(["This Test network account already has 2 posts in the 24 hours around this time. Choose another time or account."])
    expect((await json(await api.get(`/v1/posts/${p3!.id}`), Post)).publications).toHaveLength(0)

    // Another account is not affected, nor is the same account just past the 24 hours of both posts.
    expect((await scheduleIn(api, p3!.id, [b.id], due + 23 * 60 * 60_000)).ok()).toBe(true)
    expect((await scheduleIn(api, p4!.id, [a.id], due + DAY + 60_000)).ok(), "exactly 24 hours after the later post").toBe(true)

    // Scheduling a post again does not count its own copies against it.
    expect((await scheduleIn(api, p1!.id, [a.id], due)).ok()).toBe(true)
  })

  test("a workspace makes its day's posts, then a 429 with its wait; a retry of one that exists, another workspace, MCP and the CLI", async ({ playwright, request }) => {
    const { api } = await trialUser(playwright, request, "day")
    const first = clientId()
    expect((await draftIn(api, "Day 1", first)).ok()).toBe(true)

    for (let n = 2; n <= LIMITS.postsPerDay; n++) expect((await draftIn(api, `Day ${n}`)).ok()).toBe(true)

    const refused = await expectRefused(await draftIn(api, "Day 7"), "7th post")
    expect(refused.message).toContain("6 posts in the last 24 hours")

    // The same id again is the first post, not a seventh.
    const retry = await draftIn(api, "Day 1", first)
    expect(retry.status(), await retry.text()).toBe(200)
    expect((await json(retry, Post)).id).toBe(first)

    // Another workspace is not affected.
    const other = await signUp(playwright, abuse, "day-other")
    expect((await draftIn(other.api, "Another workspace")).ok()).toBe(true)

    // MCP and the CLI carry the same refusal, with the wait.
    const key = await json(await api.post("/v1/api-keys", { data: { name: "abuse limits" } }), CreatedKey)
    const client = new Client({ name: "e2e", version: "1" })
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", abuse.base), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))
    const ToolResult = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })
    const viaMcp = Schema.decodeUnknownSync(ToolResult)(await client.callTool({ name: "create_post", arguments: { body: "From MCP" } }))
    await client.close()
    expect(viaMcp.isError).toBe(true)
    const mcpBody = jsonLine(Refused)(viaMcp.content[0]!.text)
    expect(mcpBody.retryAfter).toBeGreaterThan(0)
    expect(mcpBody.message).toContain("6 posts in the last 24 hours")

    const cli = await runCli(["posts", "create", "From the CLI"], { JPOST_URL: abuse.base, JPOST_API_KEY: key.key, JPOST_CONFIG: `${SHOTS}/absent.json` })

    expect(cli.code).not.toBe(0)
    const cliBody = JSON.parse(cli.stderr)
    seen.push({ test: test.info().title, step: "CLI", status: 429, retryAfterHeader: null, body: cliBody })
    expect(cliBody).toMatchObject({ kind: "api", status: 429, retryAfter: expect.any(Number) })
    expect(cliBody.message).toContain("6 posts in the last 24 hours")
  })

  test("a bulk past the day's number makes what fits and says which posts were refused, with the wait", async ({ playwright, request }) => {
    const { api } = await trialUser(playwright, request, "bulk")

    for (let n = 1; n <= 4; n++) expect((await draftIn(api, `Before the bulk ${n}`)).ok()).toBe(true)

    const response = await api.post("/v1/posts/bulk", { data: { posts: Array.from({ length: 20 }, (_, i) => ({ body: `Bulk ${i}` })) } })
    expect(response.status(), await response.text()).toBe(200)
    const { results } = await response.json()
    expect(results.filter((r: { post?: unknown }) => r.post)).toHaveLength(2)
    const errors = results.filter((r: { error?: unknown }) => r.error)
    expect(errors).toHaveLength(18)
    expect(errors[0].error).toMatchObject({ code: "TooManyRequests", retryAfter: expect.any(Number) })
    seen.push({ test: test.info().title, step: "bulk of 20", status: 200, retryAfterHeader: null, body: errors[0].error })
    await expectRefused(await draftIn(api, "After the bulk"), "post after the bulk")
  })

  test("a workspace with no plan has the smaller numbers for posts and uploads", async ({ playwright, request }) => {
    const { api } = await signUp(playwright, abuse, "noplan")

    for (let n = 1; n <= LIMITS.postsPerDayNoPlan; n++) expect((await draftIn(api, `No plan ${n}`)).ok()).toBe(true)

    const posts = await expectRefused(await draftIn(api, "No plan 3"), "3rd post without a plan")
    expect(posts.message).toContain("Without a plan you can make 2 posts a day")
    expect(posts.message).toContain("7-day free trial")

    const image = { data: LANDSCAPE_PNG, headers: { "content-type": "image/png" } }
    const uploads = await expectRefused(await api.post("/v1/media", image), "168 KB without a plan")
    expect(uploads.message).toContain("Without a plan you can upload 50 KB a day")

    // The same file on a trial is inside the paid number.
    const { api: trial } = await trialUser(playwright, request, "paid")
    expect((await trial.post("/v1/media", image)).status()).toBe(200)
  })

  test("uploads stop at the day's count and bytes, before the body is read, and a refusal stores nothing", async ({ playwright, request }) => {
    const counted = await trialUser(playwright, request, "files")
    // The same bytes are stored once, so each upload here is a different file.
    const files = [[LOCATION_PNG, "image/png"], [LOCATION_JPG, "image/jpeg"], [LOCATION_GIF, "image/gif"], [SQUARE_JPG, "image/jpeg"]] as const
    const upload = (api: APIRequestContext, [data, type]: (typeof files)[number]) => api.post("/v1/media", { data, headers: { "content-type": type } })

    for (const file of files.slice(0, LIMITS.uploadsPerDay)) expect((await upload(counted.api, file)).status()).toBe(200)

    const count = await expectRefused(await upload(counted.api, files[3]), "4th upload")
    expect(count.message).toContain("uploaded 3 files in the last 24 hours")

    const sized = await trialUser(playwright, request, "bytes")
    const png = { data: LANDSCAPE_PNG, headers: { "content-type": "image/png" } }
    expect((await sized.api.post("/v1/media", png)).status()).toBe(200)
    const bytes = await expectRefused(await sized.api.post("/v1/media", png), "second 168 KB file")
    expect(bytes.message).toContain("uploaded 200 KB in the last 24 hours")

    // A body over the cap is refused on its size alone, without being read as an image; the refused ones were stored as nothing.
    expect((await expectRefused(await sized.api.post("/v1/media", { data: Buffer.alloc(300_000), headers: { "content-type": "image/png" } }), "300 KB body")).message).toContain("200 KB")
    expect((await upload(sized.api, files[0])).status(), "room is left for what fits").toBe(200)
  })

  test("a workspace may wait on 5 posts; the 6th is refused naming the limit, and rescheduling one is not a 6th", async ({ playwright, request }) => {
    const { api } = await trialUser(playwright, request, "waiting")
    const account = await connectFake(api, unique("wait"))
    const posts = await Promise.all([1, 2, 3, 4, 5, 6].map(async (n) => json(await draftIn(api, `Waiting ${n}`), Post)))
    const due = later(300)
    // More than 24 hours apart, so the account's own number is not what stops them.
    const at = (i: number) => due + i * 50 * 60 * 60_000

    for (const [i, post] of posts.slice(0, 5).entries()) expect((await scheduleIn(api, post.id, [account.id], at(i))).ok()).toBe(true)

    const refused = await scheduleIn(api, posts[5]!.id, [account.id], at(5))
    expect(refused.status()).toBe(422)
    const text = await refused.text()
    seen.push({ test: test.info().title, step: "6th waiting post", status: 422, retryAfterHeader: null, body: JSON.parse(text) })
    expect(text).toContain("5 posts waiting to go out")
    expect((await json(await api.get(`/v1/posts/${posts[5]!.id}`), Post)).publications).toHaveLength(0)

    expect((await scheduleIn(api, posts[0]!.id, [account.id], at(0) + 60_000)).ok()).toBe(true)
  })

  test("a workspace past its waiting posts may still edit and move them, but not add one or fill an account's day", async ({ playwright, request }) => {
    const { api } = await trialUser(playwright, request, "over")
    const [account, other, x] = [await connectFake(api, unique("over")), await connectFake(api, unique("over-other")), await connectVia(api, "x", unique("overx"))]
    const [post, draft, onX] = [await json(await draftIn(api, "Over the number"), Post), await json(await draftIn(api, "One more"), Post), await json(await draftIn(api, "On X"), Post)]
    const due = later(300)
    const step = 50 * 60 * 60_000
    expect((await scheduleIn(api, post.id, [account.id], due)).ok()).toBe(true)
    expect((await scheduleIn(api, onX.id, [x], due)).ok()).toBe(true)
    // Schedules made at the same moment can pass the number together, and so can a number that was lowered.
    localState(abuse.state).clonePosts({ template: post.id, count: 7, prefix: "Over", due: { first: due + step, step } })

    const patch = async (id: string, data: Omit<typeof PatchPostInput.Encoded, "expectedRevision">) =>
      api.post(`/v1/posts/${id}/patch`, { data: { expectedRevision: (await json(await api.get(`/v1/posts/${id}`), Post)).revision, ...data } })

    const edited = await patch(post.id, { body: "New words" })
    expect(edited.status(), await edited.text()).toBe(200)
    expect((await json(edited, Post)).publications).toMatchObject([{ state: "scheduled", dueAt: due, text: "New words" }])
    const moved = await scheduleIn(api, post.id, [account.id], due + 60_000)
    expect(moved.status(), await moved.text()).toBe(200)
    expect((await json(moved, Post)).publications).toMatchObject([{ state: "scheduled", dueAt: due + 60_000 }])

    for (const [what, response] of [
      ["one more post", await scheduleIn(api, draft.id, [account.id], due + 20 * step)],
      ["one more account by a schedule", await scheduleIn(api, post.id, [other.id], due + 60_000)],
      ["one more account by an edit", await patch(post.id, { schedule: { channelIds: [account.id, other.id], dueAt: due + 60_000 } })],
    ] as const) {
      const text = await response.text()
      expect(response.status(), `${what}: ${text}`).toBe(422)
      expect(text).toMatch(/has \d+ posts waiting to go out/)
    }

    // An edit that sends more than the copy did counts against the day.
    const longer = await patch(onX.id, { thread: [{ body: "Two" }, { body: "Three" }] })
    expect(longer.status()).toBe(422)
    expect(await longer.text()).toContain("can send 2 to X accounts in a day")
    expect((await patch(onX.id, { thread: [{ body: "Two" }] })).status()).toBe(200)

    // Two others go out at the time it would move to, which is all the account takes in a day.
    localState(abuse.state).clonePosts({ template: post.id, count: 2, prefix: "Full day", due: { first: due + 30 * step, step: 60_000 } })
    const full = await scheduleIn(api, post.id, [account.id], due + 30 * step)
    expect(full.status()).toBe(422)
    expect(await full.text()).toContain("already has 2 posts in the 24 hours around this time")
    expect((await json(await api.get(`/v1/posts/${post.id}`), Post)).publications).toMatchObject([{ channelId: account.id, dueAt: due + 60_000, text: "New words" }])
  })

  /** Noon two days from now, UTC: inside the trial, with room on the day either side of it. */
  const trialNoon = () => (Math.floor(Date.now() / DAY) + 2) * DAY + DAY / 2

  /** A refused save's answer holds `words`. */
  const expectWords = async (response: APIResponse, words: string, step: string) => {
    const text = await response.text()
    expect.soft(response.status(), `${step}: ${text}`).toBe(422)
    expect.soft(text, step).toContain(words)
    seen.push({ test: test.info().title, step, status: response.status(), retryAfterHeader: null, body: JSON.parse(text) })
  }

  test("a schedule naming one account still counts the copies the post keeps for others", async ({ playwright, request }) => {
    const due = trialNoon()

    // The waiting limit: the post's copy for `a` stays when a schedule names only `b`.
    const waiting = await trialUser(playwright, request, "keptwait")
    const [a, b] = [await connectFake(waiting.api, unique("keptwa")), await connectFake(waiting.api, unique("keptwb"))]
    const [post, swapped] = [await json(await draftIn(waiting.api, "Kept waiting"), Post), await json(await draftIn(waiting.api, "Swapped"), Post)]
    expect((await scheduleIn(waiting.api, post.id, [a.id], due)).ok()).toBe(true)
    expect((await scheduleIn(waiting.api, swapped.id, [a.id], due + 3 * DAY)).ok()).toBe(true)
    localState(abuse.state).clonePosts({ template: post.id, count: 2, prefix: "Kept", due: { first: due + 6 * DAY, step: 3 * DAY } })
    const repeating = await json(await draftIn(waiting.api, "Repeating"), Post)
    const repeat = { frequency: "daily", time: "12:00", timeZone: "UTC" }
    const started = await json(await waiting.api.post(`/v1/posts/${repeating.id}/schedule`, { data: { channelIds: [a.id], dueAt: due + 12 * DAY, repeat } }), Post)
    await expectWords(await scheduleIn(waiting.api, post.id, [b.id], due), "5 posts waiting to go out", "a second account for a waiting post")

    // An edit that swaps the account cancels the old copy, so it adds nothing to what waits.
    const { revision } = await json(await waiting.api.get(`/v1/posts/${swapped.id}`), Post)
    const swap = await waiting.api.post(`/v1/posts/${swapped.id}/patch`, { data: { expectedRevision: revision, schedule: { channelIds: [b.id], dueAt: due + 3 * DAY } } })
    expect.soft(swap.status(), await swap.text()).toBe(200)

    // So does a schedule that ends the post's own series, which cancels the copy it does not name.
    const ended = await waiting.api.post(`/v1/posts/${repeating.id}/schedule`, { data: { channelIds: [b.id], dueAt: due + 12 * DAY, endSeries: started.seriesId } })
    expect.soft(ended.status(), await ended.text()).toBe(200)

    // The trial's day: a published copy for `a` and 19 others are 20, so one for `b` is the 21st.
    const day = await trialUser(playwright, request, "keptday")
    const [c, d] = [await connectFake(day.api, unique("keptda")), await connectFake(day.api, unique("keptdb"))]
    const sent = await json(await draftIn(day.api, "Kept on the day"), Post)
    expect((await scheduleIn(day.api, sent.id, [c.id], due)).ok()).toBe(true)
    localState(abuse.state).sql(`UPDATE publication SET state = 'published' WHERE post_id = '${sent.id}'`)
    localState(abuse.state).clonePosts({ template: sent.id, count: 19, prefix: "Day", due: { first: due + 60_000, step: 60_000 } })
    await expectWords(await scheduleIn(day.api, sent.id, [d.id], due), "up to 20 posts go out a day", "the 21st copy of a trial day")

    // A schedule that ends the post's own series also cancels a copy that was claimed but not started, so the day stays at 20.
    const claimed = await trialUser(playwright, request, "keptclaim")
    const [e, f] = [await connectFake(claimed.api, unique("keptca")), await connectFake(claimed.api, unique("keptcb"))]
    const [daily, others] = [await json(await draftIn(claimed.api, "Daily"), Post), await json(await draftIn(claimed.api, "Others"), Post)]
    const series = await json(await claimed.api.post(`/v1/posts/${daily.id}/schedule`, { data: { channelIds: [e.id], dueAt: due, repeat } }), Post)
    expect((await scheduleIn(claimed.api, others.id, [e.id], due + 60_000)).ok()).toBe(true)
    localState(abuse.state).sql(`UPDATE publication SET state = 'published' WHERE post_id = '${others.id}'`)
    localState(abuse.state).clonePosts({ template: others.id, count: 18, prefix: "Other", due: { first: due + 120_000, step: 60_000 } })
    localState(abuse.state).sql(`UPDATE publication SET state = 'claimed', claim_token = 'lost', lease_until = ${Date.now() + DAY} WHERE post_id = '${daily.id}'`)
    const replacing = await claimed.api.post(`/v1/posts/${daily.id}/schedule`, { data: { channelIds: [f.id], dueAt: due, endSeries: series.seriesId } })
    expect.soft(replacing.status(), await replacing.text()).toBe(200)

    // X's total: the post's copy for `x1` stays when a schedule names only `x2`.
    const onX = await trialUser(playwright, request, "keptx")
    const [x1, x2] = [await connectVia(onX.api, "x", unique("keptxa")), await connectVia(onX.api, "x", unique("keptxb"))]
    const [kept, other] = [await json(await draftIn(onX.api, "Kept on X"), Post), await json(await draftIn(onX.api, "Other on X"), Post)]
    expect((await scheduleIn(onX.api, kept.id, [x1], due)).ok()).toBe(true)
    expect((await scheduleIn(onX.api, other.id, [x1], due + 60_000)).ok()).toBe(true)
    await expectWords(await scheduleIn(onX.api, kept.id, [x2], due), "can send 2 to X accounts in a day", "a third X copy")
  })

  test("a number already passed refuses only what adds to it", async ({ playwright, request }) => {
    const due = trialNoon()

    const patchIn = async (api: APIRequestContext, id: string, data: Omit<typeof PatchPostInput.Encoded, "expectedRevision">) =>
      api.post(`/v1/posts/${id}/patch`, { data: { expectedRevision: (await json(await api.get(`/v1/posts/${id}`), Post)).revision, ...data } })

    // 22 copies on one trial day, past its 20.
    const day = await trialUser(playwright, request, "fullday")
    // An X account, because the test network sends no threads.
    const [a, b, c] = [await connectVia(day.api, "x", unique("fulla")), await connectFake(day.api, unique("fullb")), await connectFake(day.api, unique("fullc"))]
    const [post, filler] = [await json(await draftIn(day.api, "On a full day"), Post), await json(await draftIn(day.api, "Filler"), Post)]
    expect((await scheduleIn(day.api, post.id, [a], due)).ok()).toBe(true)
    expect((await scheduleIn(day.api, filler.id, [c.id], due + 60_000)).ok()).toBe(true)
    localState(abuse.state).clonePosts({ template: filler.id, count: 20, prefix: "Full", state: "published", due: { first: due + 120_000, step: 60_000 } })

    const reply = await patchIn(day.api, post.id, { thread: [{ body: "Two" }] })
    expect.soft(reply.status(), await reply.text()).toBe(200)
    const moved = await scheduleIn(day.api, post.id, [a], due + 60_000)
    expect.soft(moved.status(), await moved.text()).toBe(200)
    await expectWords(await scheduleIn(day.api, post.id, [b.id], due), "up to 20 posts go out a day", "one more copy on a full day")

    // Three X copies and three for one account, past the trial's 2 of each.
    const over = await trialUser(playwright, request, "overx")
    const [x1, x2] = [await connectVia(over.api, "x", unique("overxa")), await connectVia(over.api, "x", unique("overxb"))]
    const [full, added] = [await connectFake(over.api, unique("overfa")), await connectFake(over.api, unique("overfb"))]
    const [onBoth, onX, onFull] = [await json(await draftIn(over.api, "On both"), Post), await json(await draftIn(over.api, "Only X"), Post), await json(await draftIn(over.api, "Only the full one"), Post)]
    expect((await scheduleIn(over.api, onBoth.id, [x1, full.id], due)).ok()).toBe(true)

    for (const [template, account] of [[onX, x1], [onFull, full.id]] as const) {
      expect((await scheduleIn(over.api, template.id, [account], due + 60_000)).ok()).toBe(true)
      localState(abuse.state).clonePosts({ template: template.id, count: 1, prefix: template.body, state: "published", due: { first: due + 120_000, step: 60_000 } })
    }

    // Both were published, so neither waits.
    localState(abuse.state).sql(`UPDATE publication SET state = 'published' WHERE post_id IN ('${onX.id}', '${onFull.id}')`)

    const joined = await patchIn(over.api, onBoth.id, { schedule: { channelIds: [x1, full.id, added.id], dueAt: due } })
    expect.soft(joined.status(), await joined.text()).toBe(200)
    await expectWords(await scheduleIn(over.api, onBoth.id, [x1, x2], due), "can send 2 to X accounts in a day", "a second X account past the total")
    await expectWords(await scheduleIn(over.api, onBoth.id, [full.id], due + 60_000), "already has 2 posts in the 24 hours", "a move of a full account's copy")
  })

  test("a workspace holds 2 API keys; two keys made at once cannot pass the number, and revoking one makes room", async ({ playwright }) => {
    const { api } = await signUp(playwright, abuse, "keys")
    const made = await Promise.all([1, 2, 3, 4, 5].map((n) => api.post("/v1/api-keys", { data: { name: `parallel ${n}` } })))
    expect(made.map((r) => r.status()).sort((x, y) => x - y)).toEqual([200, 200, 422, 422, 422])
    const refused = made.find((r) => r.status() === 422)!
    const body = jsonLine(Invalid)(await refused.text())
    seen.push({ test: test.info().title, step: "3rd key", status: 422, retryAfterHeader: null, body })
    expect(body.message).toBe("A workspace has up to 2 API keys. Revoke one first.")

    const kept = await json(made.find((r) => r.status() === 200)!, CreatedKey)
    expect((await api.delete(`/v1/api-keys/${kept.id}`)).ok()).toBe(true)
    expect((await api.post("/v1/api-keys", { data: { name: "after revoking" } })).status()).toBe(200)
  })

  test("X has a total for the workspace: 2 a day on the trial, 4 once the plan is active, refused in words naming the account", async ({ playwright, request }) => {
    const { api, workspaceId } = await trialUser(playwright, request, "xtotal")
    const [x1, x2] = [await connectVia(api, "x", unique("xone")), await connectVia(api, "x", unique("xtwo"))]
    const other = await connectFake(api, unique("xfake"))
    const [p1, p2, p3, p4] = await Promise.all([1, 2, 3, 4].map(async (n) => json(await draftIn(api, `X total ${n}`), Post)))
    const due = later(300)

    // Two copies of one post are two of the trial's 2.
    expect((await scheduleIn(api, p1!.id, [x1, x2], due)).ok()).toBe(true)
    const trial = await scheduleIn(api, p2!.id, [x1], due + 60_000)
    expect(trial.status()).toBe(422)
    const body = jsonLine(Invalid)(await trial.text())
    seen.push({ test: test.info().title, step: "X on the trial", status: 422, retryAfterHeader: null, body })
    expect(body.problems?.[x1]?.[0]).toContain("during the free trial it can send 2 to X accounts in a day")

    // The plan's own number is 4.
    await change(request, workspaceId, { status: "active" }, "subscription.updated")
    const both = await scheduleIn(api, p3!.id, [x1, x2], due + 120_000)
    expect(both.ok(), await both.text()).toBe(true)
    const paid = await scheduleIn(api, p4!.id, [x2], due + 180_000)
    expect(paid.status()).toBe(422)
    const paidBody = jsonLine(Invalid)(await paid.text())
    seen.push({ test: test.info().title, step: "X on the plan", status: 422, retryAfterHeader: null, body: paidBody })
    expect(paidBody.problems?.[x2]?.[0]).toContain("it can send 4 to X accounts in a day")
    expect(paidBody.problems?.[x2]?.[0]).not.toContain("free trial")
    expect((await scheduleIn(api, p2!.id, [other.id], due + 60_000)).ok(), "another network is not counted in X's total").toBe(true)
  })

  test("sign-up is 2 an hour from one address, and sign-in, other addresses and the web form's words are not affected", async ({ playwright }) => {
    const ip = address()
    const first = await signUp(playwright, abuse, "su-a", ip)
    await signUp(playwright, abuse, "su-b", ip)
    const account = { ...OWNER, email: `${unique("su-c")}@example.com` }
    const anonymous = await playwright.request.newContext({ baseURL: abuse.base, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": ip } })
    const refused = await anonymous.post("/api/auth/sign-up/email", { data: await passwordAccount(account, abuse.base), headers: { origin: abuse.base, "x-captcha-response": TURNSTILE.token } })
    expect(refused.status()).toBe(429)
    seen.push({ test: test.info().title, step: "3rd sign-up from one address", status: 429, retryAfterHeader: refused.headers()["retry-after"] ?? null, body: await refused.json() })
    expect(Number(refused.headers()["retry-after"])).toBeGreaterThan(0)

    // Nothing was created: the refused address cannot sign in, and a person who has an account still can, from the same address.
    const missing = await anonymous.post("/api/auth/sign-in/email", { data: await passwordAccount(account, abuse.base), headers: { origin: abuse.base } })
    expect(missing.status()).toBe(401)
    const back = await anonymous.post("/api/auth/sign-in/email", { data: await passwordAccount(first.account, abuse.base), headers: { origin: abuse.base } })
    expect(back.status(), await back.text()).toBe(200)

    // Another address signs up at once.
    await signUp(playwright, abuse, "su-d")

    // Mail: 2 an hour from one address, whoever it is for.
    const reset = (email: string) => anonymous.post("/api/auth/request-password-reset", { data: { email, redirectTo: `${abuse.base}/` }, headers: { origin: abuse.base } })
    expect((await reset(first.account.email)).status()).toBe(200)
    expect((await reset(first.account.email)).status()).toBe(200)
    const mail = await reset(first.account.email)
    expect(mail.status()).toBe(429)
    expect(Number(mail.headers()["retry-after"])).toBeGreaterThan(0)
    await anonymous.dispose()
    await first.api.dispose()
  })

  test("sign-up needs Turnstile's token: none or a refused one creates nothing, and a good one is accepted", async ({ playwright }) => {
    const health = await json(await (await playwright.request.newContext({ baseURL: abuse.base })).get("/v1/health"), Health)
    expect(health.captchaSiteKey).toBe(TURNSTILE.siteKey)
    const off = await json(await (await playwright.request.newContext({ baseURL: rate.base })).get("/v1/health"), Health)
    expect(off.captchaSiteKey, "no keys, no check").toBeNull()

    const anonymous = await playwright.request.newContext({ baseURL: abuse.base, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": address() } })
    const account = { ...OWNER, email: `${unique("captcha")}@example.com` }
    const data = await passwordAccount(account, abuse.base)
    const none = await anonymous.post("/api/auth/sign-up/email", { data, headers: { origin: abuse.base } })
    expect(none.status()).toBe(400)
    const bad = await anonymous.post("/api/auth/sign-up/email", { data, headers: { origin: abuse.base, "x-captcha-response": "invalid" } })
    expect(bad.status()).toBe(403)
    expect((await anonymous.post("/api/auth/sign-in/email", { data, headers: { origin: abuse.base } })).status(), "neither made the account").toBe(401)

    // Refused tries count toward the sign-up limit too, so the good one comes from another address.
    expect((await anonymous.post("/api/auth/sign-up/email", { data, headers: { origin: abuse.base, "x-captcha-response": TURNSTILE.token, "cf-connecting-ip": address() } })).status()).toBe(200)

    // Sign-in is not asked for a token.
    expect((await anonymous.post("/api/auth/sign-in/email", { data, headers: { origin: abuse.base } })).status()).toBe(200)
    await anonymous.dispose()
  })

  test("a workspace gets 20 requests and 5 writes a minute; a 429 says 60 seconds, and another workspace is not affected", async ({ playwright }) => {
    const reader = await signUp(playwright, rate, "reads")
    const statuses: Array<number> = []

    for (let i = 0; i < 25; i++) statuses.push((await reader.api.get("/v1/me")).status())

    // The sign-up's own /v1/me counted as one.
    expect(statuses.slice(0, 19).every((s) => s === 200), `first 19 reads: ${statuses.join(",")}`).toBe(true)
    expect(statuses.slice(19)).toContain(429)
    await expectRefused(await reader.api.get("/v1/me"), "21st request in a minute")

    const writer = await signUp(playwright, rate, "writes")
    const writes: Array<number> = []

    for (let i = 0; i < 6; i++) writes.push((await draftIn(writer.api, `Write ${i}`)).status())

    expect(writes.slice(0, 4).every((s) => s === 200), `first writes: ${writes.join(",")}`).toBe(true)
    const refused = await expectRefused(await draftIn(writer.api, "Write 7"), "write past the writes' number")
    expect(refused.retryAfter).toBe(60)
    expect(refused.message).toBe("Too many requests from this workspace. Try again in a minute.")

    const other = await signUp(playwright, rate, "bystander")
    expect((await other.api.get("/v1/me")).status()).toBe(200)
  })

  test("the composer names the account that is full, in the page's own words, at 1440 and 390 without overflow", async ({ browser, request }) => {
    const user = await uiUser(browser, abuse, request, "composer")
    const { page } = user
    const handle = unique("fullacct")
    const channel = await connectFake(user.context.request, handle)
    const at = "2030-06-01T09:30"
    const due = await page.evaluate((local) => new Date(local).getTime(), at)

    for (let n = 1; n <= 2; n++) {
      const post = await json(await draftIn(user.context.request, `Already there ${n}`), Post)
      expect((await scheduleIn(user.context.request, post.id, [channel.id], due + n * 60_000)).ok()).toBe(true)
    }

    await page.goto("/compose")
    await page.getByLabel("Text", { exact: true }).fill("One post too many for this account")
    await addAccounts(page, handle)
    await scheduleAt(page, at)
    await page.getByRole("button", { name: /^Schedule · / }).click()
    const refusal = page.getByText(/This Test network account already has 2 posts in the 24 hours around this time\. Choose another time or account\./)
    await expect(refusal).toBeVisible()
    await expect(refusal.locator("xpath=ancestor::li")).toContainText(handle)
    await expect(page).toHaveURL(/\/compose/)
    // The refused schedule saves the draft once more; the shots wait for that.
    await expect(page.getByText(/Saving/)).toHaveCount(0)

    for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
      await page.setViewportSize(size)
      await expect(refusal).toBeVisible()
      await page.screenshot({ path: `${SHOTS}/composer-refused-${label}.png`, animations: "disabled" })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `composer fits ${label}px`).toBe(true)
    }

    await user.context.close()
  })

  test("the sign-up form says in plain words when this network has signed up too many, at 1440 and 390 without overflow", async ({ browser, playwright }) => {
    const ip = address()
    await signUp(playwright, abuse, "form-a", ip)
    await signUp(playwright, abuse, "form-b", ip)
    const context = await browser.newContext({ baseURL: abuse.base, storageState: SIGNED_OUT, viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "cf-connecting-ip": ip } })
    const page = await context.newPage()

    // Cloudflare's script is not loaded from the internet: this one answers the widget's call with the test token, as Turnstile does with its test key.
    await page.route("https://challenges.cloudflare.com/**", (route) =>
      route.fulfill({ contentType: "text/javascript", body: `window.turnstile = { render: (_el, o) => { o.callback(${JSON.stringify(TURNSTILE.token)}); return "widget" }, remove() {}, reset() {} }` }),
    )

    await page.goto("/")
    await page.getByRole("button", { name: "No account yet? Create one" }).click()
    await page.getByLabel("Name").fill("Too Many")
    await page.getByLabel("Email").fill(`${unique("form-c")}@example.com`)
    await page.getByLabel("Password").fill(OWNER.password)
    await page.getByRole("button", { name: "Create an account" }).click()
    const message = page.getByRole("alert")
    await expect(message).toHaveText("Too many tries from this network. Wait an hour, then try again.")

    for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
      await page.setViewportSize(size)
      await expect(message).toBeVisible()
      await page.screenshot({ path: `${SHOTS}/sign-up-refused-${label}.png`, animations: "disabled" })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `sign-up fits ${label}px`).toBe(true)
    }

    await context.close()
  })

  /** A browser context signed in as a new user of `inst` on a trial. */
  const uiUser = async (browser: Browser, inst: Instance, request: APIRequestContext, label: string) => {
    const context = await browser.newContext({ baseURL: inst.base, storageState: SIGNED_OUT, viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "cf-connecting-ip": address() } })
    await context.addInitScript(() => localStorage.setItem("j-post.drafts-rail", "1"))
    const account = { ...OWNER, email: `${unique(label)}@example.com` }
    const response = await context.request.post("/api/auth/sign-up/email", { data: await passwordAccount(account, inst.base), headers: { origin: inst.base, "x-captcha-response": TURNSTILE.token } })
    expect(response.ok(), await response.text()).toBe(true)
    await startsTrial(context.request, request)

    return { context, page: await context.newPage() }
  }
})
