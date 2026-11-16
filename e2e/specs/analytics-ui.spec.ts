/**
 * Analytics in the web app: the numbers on History rows, the Analytics page, followers on Accounts, and Refresh numbers. Through
 * PostJr's real Bluesky and X adapters and the fake network, which answers the numbers the test gives a post (POST /__metrics).
 * Every post of the main workspace is read once through the API (the same call the row's menu makes), so the page shows what D1 holds.
 * Screenshots at 1440 and 390 go to e2e/results/analytics-ui/.
 *
 * Failure modes guarded against:
 * - a number the network does not report (views on Bluesky, saves on Bluesky) or has not read yet is drawn as "0", or a row of a
 *   copy that was never read (or of a network PostJr does not read) draws an empty numbers line
 * - a number has no word beside it, or Reddit-style "score" is called "likes"
 * - the numbers sit on the state's line on a phone, or under the time instead of after it on a wide row
 * - the totals disagree with GET /v1/analytics, sum an account's numbers twice, or count a number as 0 when no account reports it
 * - the period control changes the numbers but not the address, or the address alone (a reload or a pasted link) does not set the period
 * - the old post (20 days back) is counted in the 7 day period, or left out of the 30 day one
 * - the empty states are one message for three causes (no account, no post, no read yet), or draw a heading or totals over nothing
 * - "Numbers arrive an hour after a post goes out" is hard-coded text, not the schedule
 * - followers show for an account with no points, show a change for a single point, or name 7 days when the series is 5 days long
 * - Refresh numbers is offered on a network PostJr does not read, shows no pending state, leaves the row on the old numbers, or
 *   answers a 429 with the server's "try again later" instead of a wait in words, or a 502 with no reason
 * - the sidebar or the command palette has no way to Analytics, or the sidebar's icons move off their centre line
 */
import { Schema } from "effect"
import { execFileSync } from "node:child_process"
import { mkdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import type { Browser, BrowserContext } from "@playwright/test"
import { Analytics, Channel } from "../../packages/domain/src/api.ts"
import { connectVia } from "../oauth.ts"
import { connectFake, createPost, expect, FAKE, fakeFor, fakePostsOf, freshUser, json, schedule, stateDir, test, unique, untilState, type APIRequestContext, type Page } from "../support.ts"

const DAY = 24 * 60 * 60 * 1000
const OUT = fileURLToPath(new URL("../results/analytics-ui/", import.meta.url))
const Sent = Schema.Struct({ id: Schema.String, handle: Schema.String, text: Schema.String })

const sql = (statement: string) =>
  execFileSync("bun", ["--no-env-file", "local-state.ts", "sql", statement], { cwd: `${import.meta.dirname}/..`, encoding: "utf8", env: { ...process.env, E2E_STATE_DIR: stateDir() } })

const connectBluesky = async (request: APIRequestContext) => {
  const handle = unique("ui-bsky")
  const response = await request.post("/v1/channels/bluesky", { data: { identifier: handle, appPassword: "app-password", service: FAKE() } })
  expect(response.ok(), await response.text()).toBe(true)

  return { handle, channelId: (await json(response, Channel)).id }
}

type Account = Awaited<ReturnType<typeof connectBluesky>>

/** Publishes `body` now to one account; answers the copy's id and the id the network gave the post. */
const publishNow = async (request: APIRequestContext, account: Account, body: string) => {
  const post = await createPost(request, body)
  const [copy] = (await schedule(request, post.id, [account.channelId])).publications
  await untilState(request, copy!.id, ["published"])
  const sent = (await fakePostsOf(request, account.handle, Sent)).find((p) => p.text.includes(body))!

  return { id: copy!.id, networkId: sent.id }
}

const give = async (request: APIRequestContext, id: string, counts: Record<string, number>) => expect((await request.post(`${FAKE()}/__metrics`, { data: { id, ...counts } })).ok()).toBe(true)

const refresh = async (request: APIRequestContext, id: string) => {
  const response = await request.post(`/v1/publications/${id}/metrics/refresh`)
  expect(response.ok(), await response.text()).toBe(true)
}

const day = (ago: number) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10)

const analyticsFor = async (request: APIRequestContext, days: number) => {
  const now = Date.now()
  const response = await request.get(`/v1/analytics?from=${now - days * DAY}&to=${now + 60_000}`)
  expect(response.ok(), await response.text()).toBe(true)

  return Schema.decodeUnknownSync(Analytics)(await response.json())
}

const block = (page: Page, text: string) => page.getByTestId("post-block").filter({ hasText: text })
const shot = (page: Page, name: string, fullPage = true) => page.screenshot({ path: `${OUT}${name}.png`, fullPage })

interface Seed {
  readonly context: BrowserContext
  readonly request: APIRequestContext
  readonly page: Page
  readonly tag: string
  readonly bsky: Account
  readonly x: Account
  readonly fake: string
  readonly copies: Record<"old" | "one" | "two" | "three" | "x" | "x2" | "fake", string>
}

let seed: Seed

test.describe.configure({ mode: "serial" })

test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(180_000)
  mkdirSync(OUT, { recursive: true })
  const { context, request, page } = await freshUser(browser, baseURL!)
  const tag = unique("an")
  const bsky = await connectBluesky(request)
  const xHandle = unique("ui-x")
  const x = { handle: xHandle, channelId: await connectVia(request, "x", xHandle) }
  const fake = unique("ui-fake")
  const fakeChannel = await connectFake(request, fake)

  const old = await publishNow(request, bsky, `Old ${tag}`)
  const one = await publishNow(request, bsky, `One ${tag}`)
  const two = await publishNow(request, bsky, `Two ${tag}`)
  const three = await publishNow(request, bsky, `Three ${tag}`)
  const onX = await publishNow(request, x, `PX ${tag}`)
  const onX2 = await publishNow(request, x, `PX2 ${tag}`)
  const [copy] = (await schedule(request, (await createPost(request, `Fake ${tag}`)).id, [fakeChannel.id])).publications
  await untilState(request, copy!.id, ["published"])

  await give(request, old.networkId, { likes: 50, replies: 4 })
  await give(request, one.networkId, { likes: 5, replies: 2, reposts: 1 })
  await give(request, two.networkId, { likes: 9, replies: 2 })
  await give(request, three.networkId, { likes: 7 })
  await give(request, onX.networkId, { views: 100, likes: 4, saves: 2 })
  await give(request, onX2.networkId, { likes: 1 })

  // Three is left unread, and so is the second X post: the rows' menus read them.
  for (const read of [old, one, two, onX]) await refresh(request, read.id)
  sql(`UPDATE publication SET published_at = published_at - ${20 * DAY} WHERE id = '${old.id}'`)

  // Followers: one count a day from the profile check; two earlier days come from the same table.
  expect((await request.post(`${FAKE()}/__followers`, { data: { handle: x.handle, followers: 120 } })).ok()).toBe(true)
  expect((await request.post(`/v1/channels/${x.channelId}/check`)).ok()).toBe(true)
  sql(`INSERT INTO channel_daily (channel_id, day, followers) VALUES ('${x.channelId}', '${day(5)}', 100), ('${x.channelId}', '${day(20)}', 80)`)

  seed = { context, request, page, tag, bsky, x, fake, copies: { old: old.id, one: one.id, two: two.id, three: three.id, x: onX.id, x2: onX2.id, fake: copy!.id } }
})

test.afterAll(async () => {
  await fakeFor(seed.request, seed.x.handle, { readback: "ok" })
  await seed.context.close()
})

/** A phone at 390 signed in as the seeded user. */
const phone = async (browser: Browser, baseURL: string, as: BrowserContext = seed.context) => {
  const context = await browser.newContext({ baseURL, storageState: await as.storageState(), viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce", extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.201" } })

  return { context, page: await context.newPage() }
}

test("History rows show a post's numbers with a word beside each, only those the network reports, and nothing for a copy never read", async ({ browser, baseURL }) => {
  const { page, tag } = seed
  await page.goto("/history")
  await page.getByRole("searchbox", { name: "Search history" }).fill(tag)
  await expect(page.getByTestId("post-block")).toHaveCount(7)

  const one = block(page, `One ${tag}`).getByTestId("numbers")
  await expect(one).toContainText("5 likes")
  await expect(one).toContainText("2 replies")
  await expect(one).toContainText("1 repost")
  // Bluesky reports no views and no saves: they are absent, not 0.
  await expect(one).not.toContainText(/views|saves/)
  await expect(one).toHaveAttribute("title", /^Read /)

  const onX = block(page, `PX ${tag}`).getByTestId("numbers")
  await expect(onX).toContainText("100 views")
  await expect(onX).toContainText("4 likes")
  await expect(onX).toContainText("2 saves")

  // Never read, or a network PostJr does not read: no numbers line at all, so no "0 likes" either.
  for (const text of [`Three ${tag}`, `PX2 ${tag}`, `Fake ${tag}`]) await expect(block(page, text).getByTestId("numbers")).toHaveCount(0)

  // Wide: after the time on the footer's one line. Phone: never on the state's line.
  const part = (name: string) => block(page, `One ${tag}`).locator(`[data-part=${name}]`)
  const [meta, numbers] = [(await part("meta").boundingBox())!, (await part("numbers").boundingBox())!]
  expect(numbers.x, "the numbers follow the time").toBeGreaterThanOrEqual(meta.x + meta.width - 1)
  expect(Math.abs(numbers.y - meta.y), "the numbers share the time's line").toBeLessThanOrEqual(6)
  await shot(page, "history-numbers-1440", false)

  const small = await phone(browser, baseURL!)
  await small.page.goto("/history")
  await small.page.getByRole("searchbox", { name: "Search history" }).fill(`One ${tag}`)
  const row = small.page.getByTestId("post-block")
  await expect(row.getByTestId("numbers")).toBeVisible()
  const box = async (name: string) => (await row.locator(`[data-part=${name}]`).boundingBox())!
  const [state, accounts, nums] = [await box("state"), await box("accounts"), await box("numbers")]
  expect(nums.y, "the numbers are not on the state's line").toBeGreaterThanOrEqual(state.y + state.height - 1)
  expect(nums.y, "the numbers are with the accounts or under them").toBeGreaterThanOrEqual(accounts.y - 1)
  expect(await small.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "the page scrolls sideways").toBe(true)
  await shot(small.page, "history-numbers-390", false)
  await small.context.close()
})

test("the Analytics page's totals match GET /v1/analytics, and the period is in the address", async ({ browser, baseURL }) => {
  const { page, request, x, tag } = seed
  const month = await analyticsFor(request, 30)
  const week = await analyticsFor(request, 7)
  const total = (a: typeof month, field: "posts" | "views" | "likes" | "replies") => a.accounts.reduce((n, account) => n + (account[field] ?? 0), 0)

  const shows = async (a: typeof month) => {
    for (const field of ["posts", "views", "likes", "replies"] as const) {
      await expect(page.getByTestId(`total-${field}`).locator("p").first()).toHaveText(total(a, field).toLocaleString("en-US"))
    }
  }

  await page.goto("/analytics")
  await expect(page.getByRole("heading", { name: "Analytics", level: 1 })).toBeVisible()
  await expect(page.getByRole("link", { name: "30 days" })).toHaveAttribute("aria-current", "page")
  await shows(month)
  // The numbers are the ones the rows show: 50 + 5 + 9 likes on Bluesky and 4 on X.
  expect(total(month, "likes")).toBe(68)
  // Replies are reported by Bluesky and X; views only by X, saves are not totalled.
  await expect(page.getByTestId("total-views")).toBeVisible()
  // The test network reports nothing, and its post still counts.
  expect(total(month, "posts")).toBe(7)
  await expect(page.getByTestId("analytics-account")).toHaveCount(3)

  // The note names the networks with no numbers, once, and none that has them.
  const note = page.getByTestId("analytics-note")
  await expect(note).toContainText("No numbers yet for")

  for (const name of ["LinkedIn", "TikTok", "Pinterest", "Discord", "Slack", "Telegram"]) await expect(note).toContainText(name)
  await expect(note).not.toContainText(/Bluesky|Mastodon|Threads|YouTube|Reddit|Instagram|\bX\b/)

  // Top posts: Most liked leads with the 50-like post; Most viewed lists the one X post with views.
  const top = page.getByTestId("top-post")
  await expect(top.first()).toContainText(`Old ${tag}`)
  await expect(top.first().getByTestId("numbers")).toContainText("50 likes")
  await expect(top.first().getByRole("link", { name: new RegExp(`Old ${tag}`) })).toHaveAttribute("href", /^\/posts\//)
  await page.getByRole("tab", { name: "Most viewed" }).click()
  await expect(top).toHaveCount(1)
  await expect(top.first()).toContainText(`PX ${tag}`)
  await expect(top.first().getByTestId("numbers")).toContainText("100 views")
  await page.getByRole("tab", { name: "Most liked" }).click()

  // Followers: X's three points over 30 days. Bluesky and the test network keep no sparkline unless they have points.
  const xRow = page.getByTestId("analytics-account").filter({ hasText: x.handle })
  await expect(xRow.getByTestId("analytics-followers")).toHaveText("120 followers · +40 in 20 days")
  await expect(xRow.getByRole("img", { name: /followers, last 30 days/ })).toBeVisible()
  await shot(page, "analytics-1440")

  // The period switch changes the address and the numbers: the old post is outside 7 days.
  await page.getByRole("link", { name: "7 days" }).click()
  await expect(page).toHaveURL(/\/analytics\?days=7$/)
  await expect(page.getByRole("link", { name: "7 days" })).toHaveAttribute("aria-current", "page")
  await expect(page.getByRole("link", { name: "30 days" })).not.toHaveAttribute("aria-current", "page")
  await shows(week)
  expect(total(month, "posts") - total(week, "posts")).toBe(1)
  await expect(page.getByTestId("top-post").first()).not.toContainText(`Old ${tag}`)
  await expect(xRow.getByTestId("analytics-followers")).toHaveText("120 followers · +20 in 5 days")

  // The address alone sets the period, and anything else is the default.
  await page.goto("/analytics?days=90")
  await expect(page.getByRole("link", { name: "90 days" })).toHaveAttribute("aria-current", "page")
  await shows(await analyticsFor(request, 90))
  await page.goto("/analytics?days=5")
  await expect(page.getByRole("link", { name: "30 days" })).toHaveAttribute("aria-current", "page")

  const small = await phone(browser, baseURL!)
  await small.page.goto("/analytics")
  await expect(small.page.getByTestId("analytics-totals")).toBeVisible()
  await expect(small.page.getByTestId("analytics-accounts")).toBeVisible()
  expect(await small.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "the page scrolls sideways").toBe(true)
  await shot(small.page, "analytics-390")
  await small.context.close()
})

test("Accounts rows say the followers and the change over the last 7 days, only for an account with points", async ({ browser, baseURL }) => {
  const { page, x, fake } = seed
  await page.goto("/accounts")
  const row = (handle: string) => page.getByTestId("channel").filter({ hasText: handle })
  await expect(row(x.handle).getByTestId("account-followers")).toHaveText("120 followers · +20 in 5 days")
  await expect(row(fake).getByTestId("account-followers")).toHaveCount(0)
  await shot(page, "accounts-followers-1440", false)

  const small = await phone(browser, baseURL!)
  await small.page.goto("/accounts")
  await expect(small.page.getByTestId("channel").filter({ hasText: x.handle }).getByTestId("account-followers")).toBeVisible()
  expect(await small.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "the page scrolls sideways").toBe(true)
  await shot(small.page, "accounts-followers-390", false)
  await small.context.close()
})

test("Refresh numbers reads the post, says when to try again in words, says a refused read's reason, and is not offered where PostJr reads nothing", async () => {
  const { page, request, x, tag } = seed
  await page.goto("/history")
  await page.getByRole("searchbox", { name: "Search history" }).fill(tag)
  const menu = (text: string) => block(page, text).getByRole("button", { name: /^Actions for/ })
  const item = (text: string) => page.getByRole("menu", { name: `Actions for ${text}` }).getByRole("menuitem", { name: "Refresh numbers" })

  // The test network is not read: no entry.
  await menu(`Fake ${tag}`).click()
  await expect(page.getByRole("menuitem", { name: "Duplicate" })).toBeVisible()
  await expect(item(`Fake ${tag}`)).toHaveCount(0)
  await page.keyboard.press("Escape")

  // A post never read: the row takes its numbers, and a second read inside the hour is refused in words.
  const three = block(page, `Three ${tag}`)
  await expect(three.getByTestId("numbers")).toHaveCount(0)
  await menu(`Three ${tag}`).click()
  await item(`Three ${tag}`).click()
  await expect(three.getByTestId("numbers")).toContainText("7 likes")
  await menu(`Three ${tag}`).click()
  await item(`Three ${tag}`).click()
  const toast = page.getByText("Numbers were read recently")
  await expect(toast).toBeVisible()
  await expect(page.getByText(/^Try again in (\d+ minutes|1 hour)\.$/)).toBeVisible()
  await expect(page.getByText("Try again later")).toHaveCount(0)
  await shot(page, "refresh-too-soon-1440", false)

  // The network does not answer: the row keeps its state and the toast gives the plain reason.
  await fakeFor(request, x.handle, { readback: "down" })
  await menu(`PX2 ${tag}`).click()
  await item(`PX2 ${tag}`).click()
  await expect(page.getByText("Could not refresh numbers")).toBeVisible()
  await expect(block(page, `PX2 ${tag}`).getByTestId("numbers")).toHaveCount(0)
  await expect(block(page, `PX2 ${tag}`).getByTestId("post-summary")).toContainText("Published")
  await fakeFor(request, x.handle, { readback: "ok" })
})

test("the sidebar and the command palette lead to Analytics", async ({ browser, baseURL }) => {
  const { page } = seed
  await page.goto("/history")
  await page.getByRole("navigation").getByRole("link", { name: "Analytics" }).click()
  await expect(page).toHaveURL(/\/analytics$/)
  await expect(page.getByRole("heading", { name: "Analytics", level: 1 })).toBeVisible()

  await page.goto("/history")
  await expect(page.getByRole("button", { name: "Search" })).toBeVisible()
  await page.keyboard.press("Control+k")
  const input = page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox", { name: /Search commands/ })
  await input.fill("Analytics")
  await expect(page.getByRole("option", { name: /^Analytics/ })).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/analytics$/)

  // A phone's menu sheet lists it too and closes on the way.
  const small = await phone(browser, baseURL!)
  await small.page.goto("/history")
  await small.page.getByRole("button", { name: "Menu" }).click()
  await small.page.getByRole("dialog").getByRole("link", { name: "Analytics" }).click()
  await expect(small.page).toHaveURL(/\/analytics$/)
  await small.context.close()
})

test("the empty states say which cause: no account, no post, nothing read yet", async ({ browser, baseURL }) => {
  const { context, request, page } = await freshUser(browser, baseURL!)

  // No account on a network PostJr reads: the way to one, with the networks named from the schedule's list; no totals, no heading over nothing.
  await page.goto("/analytics")
  await expect(page.getByTestId("analytics-empty")).toContainText(/Numbers appear here once an account on Bluesky.*is connected/)
  await expect(page.getByTestId("analytics-empty").getByRole("link", { name: "Connect an account" })).toHaveAttribute("href", "/accounts")

  for (const id of ["analytics-totals", "analytics-accounts", "analytics-top"]) await expect(page.getByTestId(id)).toHaveCount(0)
  await expect(page.getByRole("heading", { name: /Most liked|Most viewed|Accounts/ })).toHaveCount(0)
  await shot(page, "analytics-empty-accounts-1440", false)

  // An account and no post in the period.
  const bsky = await connectBluesky(request)
  await page.reload()
  await expect(page.getByTestId("analytics-empty")).toHaveText("No posts went out in the last 30 days.")
  await expect(page.getByTestId("analytics-totals")).toHaveCount(0)
  await expect(page.getByTestId("analytics-account")).toContainText(bsky.handle)

  // A post out and not read: the wait comes from the read schedule (Bluesky: an hour).
  await publishNow(request, bsky, `Waiting ${unique("w")}`)
  await page.reload()
  await expect(page.getByTestId("analytics-empty")).toHaveText("Numbers arrive an hour after a post goes out.")
  await expect(page.getByTestId("total-posts")).toContainText("1")
  await expect(page.getByTestId("total-likes")).toHaveCount(0)
  await expect(page.getByTestId("analytics-account")).toContainText("1 post")
  await shot(page, "analytics-empty-unread-1440", false)

  // A phone.
  const small = await phone(browser, baseURL!, context)
  await small.page.goto("/analytics")
  await expect(small.page.getByTestId("analytics-empty")).toBeVisible()
  expect(await small.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "the page scrolls sideways").toBe(true)
  await shot(small.page, "analytics-empty-unread-390", false)
  await small.context.close()
  await context.close()
})
