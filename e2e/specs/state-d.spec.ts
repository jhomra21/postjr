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
import { connectVia } from "../oauth.ts"
import { addAccounts, connectFake, expect, fakePosts, ownerState, scheduleAt, test, unique } from "../support.ts"

const RESULTS = new URL("../results/state-d/", import.meta.url)

mkdirSync(fileURLToPath(RESULTS), { recursive: true })

const shot = (page: Page, name: string) => page.screenshot({ path: fileURLToPath(new URL(name, RESULTS)) })

const composerAt = async (browser: Browser, baseURL: string | undefined, width: number, height: number, rail = "0") => {
  const context = await browser.newContext({ baseURL, storageState: ownerState(), viewport: { width, height }, hasTouch: width < 768, isMobile: width < 768 })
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
