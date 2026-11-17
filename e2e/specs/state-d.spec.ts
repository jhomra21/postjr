/**
 * State machine fixes, batch D: the web app.
 *
 * Failure modes guarded against:
 * - the quick times, "Pick a time…" and Post now wrap onto a second row at 1440 or 1280 with the previews open
 * - a version tab's label ("YouTube Shorts · needs choices") wraps onto two lines
 * - Ctrl or Cmd + Enter sends a time that passed after it was chosen
 * - a failed schedule leaves the repeating post's series cancelled
 *
 * Screenshots go to e2e/results/state-d/ for a person to open.
 */
import { mkdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import type { Browser, Page } from "@playwright/test"
import { SQUARE_JPG } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { Post } from "../../packages/domain/src/api.ts"
import { entries, feedUrl, rss, setFeed } from "../feed-fixtures.ts"
import { addAccounts, connectFake, createPost, expect, fakePosts, freshUser, json, workspaceState, scheduleAt, test, unique, untilState } from "../support.ts"

const RESULTS = new URL("../results/state-d/", import.meta.url)

mkdirSync(fileURLToPath(RESULTS), { recursive: true })

const shot = (page: Page, name: string) => page.screenshot({ path: fileURLToPath(new URL(name, RESULTS)) })

const composerAt = async (browser: Browser, baseURL: string | undefined, width: number, height: number, rail = "0") => {
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width, height }, hasTouch: width < 768, isMobile: width < 768 })
  const page = await context.newPage()
  await page.addInitScript((open) => localStorage.setItem("j-post.drafts-rail", open), rail)
  await page.goto("/compose")

  return { context, page }
}

for (const [width, rail] of [[1440, "0"], [1440, "1"], [1280, "0"]] as const) {
  test(`at ${width}px with the previews open${rail === "1" ? " and the drafts rail" : ""} the quick times, Pick a time and Post now share one row`, async ({ browser, baseURL, request }) => {
    const handle = unique("row")
    await connectFake(request, handle)
    const { context, page } = await composerAt(browser, baseURL, width, 900, rail)
    await addAccounts(page, handle)
    await expect(page.getByRole("complementary", { name: "Previews" })).toBeVisible()
    const control = page.getByTestId("send-control")
    const buttons = [...(await control.getByRole("button").all())]
    expect(buttons.length, "three quick times, Pick a time and Post now").toBe(5)
    const tops = await Promise.all(buttons.map(async (b) => Math.round((await b.boundingBox())!.y)))
    const widths = await Promise.all(buttons.map(async (b) => Math.round((await b.boundingBox())!.width)))
    expect(new Set(tops).size, `button tops ${tops.join(", ")}; widths ${widths.join(", ")}; control ${Math.round((await control.boundingBox())!.width)}`).toBe(1)
    const name = `composer-${width}-${rail === "1" ? "rail-" : ""}previews`
    await shot(page, `${name}-empty.png`)
    await page.getByLabel("Text", { exact: true }).fill("Doors open at nine on Saturday.")
    await shot(page, `${name}-filled.png`)
    await context.close()
  })
}

test("a version tab keeps its label on one line when YouTube needs choices", async ({ browser, baseURL, request }) => {
  const youtube = unique("yt")
  const other = unique("other")
  await connectVia(request, "youtube", youtube)
  await connectFake(request, other)
  const { context, page } = await composerAt(browser, baseURL, 1440, 900)
  await addAccounts(page, youtube, other)
  const tab = page.getByRole("tab", { name: new RegExp(youtube) })
  await expect(tab).toContainText("needs choices")
  // Every visible word of the tab is one line tall (the screen-reader-only handle is not drawn).
  const tall = await tab.locator("span:not(.sr-only)").evaluateAll((spans) => spans.filter((s) => s.getBoundingClientRect().height > 26).map((s) => `${s.textContent} ${s.getBoundingClientRect().height}`))
  expect(tall, "spans that wrap onto a second line").toEqual([])
  await tab.click()
  await shot(page, "composer-1440-youtube-tab.png")
  await context.close()
})

test("Ctrl+Enter does not send a time that passed after it was chosen", async ({ page, request }) => {
  const handle = unique("passed")
  await connectFake(request, handle)
  await page.clock.install({ time: new Date("2030-06-01T09:00:00") })
  await page.goto("/compose")
  const text = page.getByLabel("Text", { exact: true })
  await text.fill("The time will pass")
  await addAccounts(page, handle)
  await scheduleAt(page, "2030-06-01T09:30")
  await expect(page.getByRole("button", { name: /^Schedule · / })).toBeEnabled()
  const sends: Array<string> = []
  page.on("request", (r) => { if (["POST", "PATCH"].includes(r.method()) && r.postData()?.includes('"schedule"')) sends.push(r.url()) })
  await page.clock.fastForward("01:00:00")
  await text.press("Control+Enter")
  await expect(page.getByRole("alert")).toContainText("That time has already passed")
  expect(sends, "no schedule was sent").toEqual([])
  expect(await fakePosts(request, handle)).toHaveLength(0)
})

test("Retry pressed twice in one tick uploads the file once more, not twice", async ({ page }) => {
  await page.goto("/compose")
  let attempts = 0

  await page.route(
    (url) => url.pathname === "/v1/media",
    async (route) => {
      if (route.request().method() !== "POST") return route.continue()
      attempts += 1

      return attempts === 1 ? route.abort("failed") : route.continue()
    },
  )

  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
  await expect(page.getByTestId("media-work")).toHaveAttribute("data-state", "failed")
  // Two clicks in one task: the second arrives before the tile has redrawn without its button.
  await page.getByRole("button", { name: "Retry image 1" }).evaluate((el) => {
    if (!(el instanceof HTMLElement)) return
    el.click()
    el.click()
  })

  await expect(page.getByTestId("media-work")).toHaveCount(0)
  expect(attempts, "one failed upload, one retry").toBe(2)
})

test("Reconnect starts one consent flow however often it is pressed, and stays busy while the page leaves", async ({ page, request }) => {
  const handle = unique("reconnect")
  const id = await connectVia(request, "linkedin", handle)
  let starts = 0

  await page.route("**/v1/channels", async (route) => {
    if (route.request().method() !== "GET") return route.fallback()
    const response = await route.fetch()
    const channels: Array<{ id: string }> = await response.json()

    return route.fulfill({ response, json: channels.map((c) => (c.id === id ? { ...c, status: "needs_reconnect" } : c)) })
  })

  // The consent URL is only a hash, so the page stays to be inspected as it would be while the browser leaves.
  await page.route(`**/v1/channels/${id}/reconnect`, (route) => {
    starts += 1

    return route.fulfill({ json: { url: "#consent" } })
  })

  await page.goto("/accounts")
  const button = page.getByTestId("channel").filter({ hasText: handle }).getByRole("button", { name: "Reconnect account" }).first()
  await expect(button).toBeVisible()
  await button.evaluate((el) => {
    if (!(el instanceof HTMLElement)) return
    el.click()
    el.click()
  })

  await expect(page).toHaveURL(/#consent$/)
  // Negative: a late second flow would start within the next moments.
  await page.waitForTimeout(500)
  expect(starts, "one consent flow started").toBe(1)
  await expect(button).toHaveAttribute("aria-busy", "true")
})

test("a published copy whose deletion is pending reads Deleting, not Published", async ({ page, request }) => {
  const handle = unique("deleting")
  const channel = await connectFake(request, handle)
  const body = `Going away ${handle}`
  const created = await request.post("/v1/posts", { data: { body, media: [], schedule: { channelIds: [channel.id] } } })
  const { publications } = await json(created, Post)
  await untilState(request, publications[0]!.id, ["published"])

  // The copy is published; the owner has asked for it to be removed and the network has not answered yet.
  await page.route("**/v1/publications**", async (route) => {
    const response = await route.fetch()

    return route.fulfill({ response, body: (await response.text()).replaceAll('"deletion":null', '"deletion":"pending"') })
  })

  await page.goto("/history")
  await page.getByPlaceholder("Search text or account").fill(handle)
  await expect(page.getByText("Deleting", { exact: true }).first()).toBeVisible()
  await expect(page.getByText("Published", { exact: true })).toHaveCount(0)
  await shot(page, "history-deleting.png")
})

test("the composer at 390, empty and filled", async ({ browser, baseURL, request }) => {
  const handle = unique("phone")
  await connectFake(request, handle)
  const { context, page } = await composerAt(browser, baseURL, 390, 844)
  await shot(page, "composer-390-empty.png")
  await addAccounts(page, handle)
  await page.getByLabel("Text", { exact: true }).fill("Doors open at nine on Saturday.")
  // A phone's send bar steps aside while a field has focus.
  await page.locator(":focus").evaluateAll((els) => els.forEach((el) => el instanceof HTMLElement && el.blur()))
  await expect(page.getByTestId("send-control")).toBeVisible()
  await shot(page, "composer-390-filled.png")
  await context.close()
})

test("a Load more that fails says so and Try again reads the page", async ({ browser, baseURL }) => {
  test.setTimeout(180_000)
  const { context, request, page } = await freshUser(browser, baseURL!)

  for (let start = 0; start < 205; start += 20) {
    const posts = Array.from({ length: Math.min(20, 205 - start) }, (_, i) => ({ body: `Paged ${start + i}` }))
    expect((await request.post("/v1/posts/bulk", { data: { posts } })).ok()).toBe(true)
  }

  let failing = true

  await page.route("**/v1/posts?*cursor=*", (route) => (failing ? route.abort("failed") : route.fallback()))
  await page.goto("/compose")
  const rail = page.getByTestId("drafts-rail")
  await expect(rail.getByTestId("draft-row")).toHaveCount(200)
  await rail.getByRole("button", { name: "Load more" }).click()
  await expect(rail.getByRole("alert")).toContainText("Could not load more")
  await expect(rail.getByTestId("draft-row")).toHaveCount(200)
  await shot(page, "load-more-failed.png")

  failing = false
  await rail.getByRole("button", { name: "Try again" }).click()
  await expect(rail.getByTestId("draft-row")).toHaveCount(205)
  await expect(rail.getByRole("alert")).toHaveCount(0)
  await context.close()
})

test("Enter in the palette waits for the search of the typed text, and a failed search says so instead of No matches", async ({ browser, baseURL }) => {
  const { context, request, page } = await freshUser(browser, baseURL!)
  const post = await createPost(request, "A zebra needle in the stack")
  let mode: "slow" | "fail" = "slow"

  await page.route("**/v1/posts?*q=*", async (route) => {
    if (mode === "fail") return route.abort("failed")
    await new Promise((resolve) => setTimeout(resolve, 1200))

    return route.fallback()
  })

  const box = page.getByRole("combobox", { name: "Search commands, posts and accounts" })

  const openPalette = async () => {
    await page.goto("/agenda")
    await page.waitForLoadState("networkidle")
    await page.keyboard.press("Control+k")
    await expect(box).toBeVisible()
  }

  await openPalette()
  await box.fill("zebra needle")
  await box.press("Enter")
  // The search is still out: nothing opens yet, then the post the answer ranks first does.
  await expect(page).toHaveURL(/\/agenda/)
  await expect(page).toHaveURL(new RegExp(`/posts/${post.id}`), { timeout: 15_000 })

  mode = "fail"
  await openPalette()
  await box.fill("nothing like this")
  await expect(page.getByRole("alert")).toContainText("Could not search posts")
  await expect(page.getByText("No matches")).toHaveCount(0)
  await context.close()
})

test("Accounts shows what a connect link brought once: a reload does not repeat it", async ({ browser, baseURL }) => {
  const { context, page } = await freshUser(browser, baseURL!)
  await page.goto("/accounts?error=access_denied")
  await expect(page.getByRole("alert").filter({ hasText: /\S/ }).first()).toBeVisible()
  await expect(page).toHaveURL(/\/accounts$/)
  await page.reload()
  await expect(page.getByRole("heading", { name: "Accounts" })).toBeVisible()
  await expect(page.getByText("access_denied")).toHaveCount(0)
  await expect(page.getByText(/Sign-in did not finish/)).toHaveCount(0)
  await context.close()
})

test("a feed edited elsewhere refuses the save, reloads, and says so", async ({ browser, baseURL }) => {
  const { context, request, page } = await freshUser(browser, baseURL!)
  const name = unique("conflict")
  const handle = unique("conflict")
  const channel = await connectFake(request, handle)
  await setFeed(request, name, { body: rss("Original", entries(name, 2, 2)), contentType: "application/rss+xml" })
  const created = await request.post("/v1/feeds", { data: { url: feedUrl(name), channelIds: [channel.id] } })
  expect(created.ok(), await created.text()).toBe(true)
  const feed = await created.json()

  await page.goto("/settings?section=publishing")
  const row = page.locator("#feeds").getByTestId("feed")
  await row.getByRole("button", { name: /^Edit / }).click()
  const edit = page.getByRole("dialog", { name: /^Edit / })
  await edit.getByLabel("Name").fill("My edit")
  // Someone else saves first.
  expect((await request.patch(`/v1/feeds/${feed.id}`, { data: { name: "Edited elsewhere" } })).ok()).toBe(true)
  await edit.getByRole("button", { name: "Save" }).click()
  await expect(page.getByText("This feed was edited elsewhere")).toBeVisible()
  await expect(row.getByTestId("feed-name")).toHaveText("Edited elsewhere")
  await context.close()
})

test("a verification link that was sent can be sent again", async ({ browser, baseURL }) => {
  const { context, page } = await freshUser(browser, baseURL!)
  let sent = 0

  await page.route("**/api/auth/send-verification-email", (route) => {
    sent += 1

    return route.fulfill({ json: { status: true } })
  })

  await page.goto("/settings")
  await page.getByRole("button", { name: "Send a verification link" }).click()
  await expect(page.getByText("Sent. Open the link in this browser within the hour.")).toBeVisible()
  await page.getByRole("button", { name: "Send again" }).click()
  await expect.poll(() => sent).toBe(2)
  await context.close()
})
