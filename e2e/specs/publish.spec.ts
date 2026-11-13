import { Schema } from "effect"
import { Publication } from "../../packages/domain/src/api.ts"
import { postNow, addAccounts, scheduleAt, expect, test, ownerState } from "../support.ts"
import { attachReceipts, connectFake, fakePosts, json, later, MINUTE, tick, unique, untilState } from "../support.ts"

test("a post scheduled in the browser publishes after the tab is closed", async ({ browser, request, baseURL }) => {
  const handle = unique("ui")
  await connectFake(request, handle)
  // A tick claims every due copy on the stack, oldest first, 25 at a time, and queues them behind one another. Other tests leave
  // dozens scheduled in 2030, so a copy due then waits behind them under load. An hour ahead is before all of them and
  // after nothing but copies the alarm publishes anyway, so the tick claims this copy alone.
  const due = Math.floor(later(60) / MINUTE) * MINUTE
  const berlin = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" }).format(due).replace(" ", "T")
  const context = await browser.newContext({ baseURL, storageState: ownerState(), timezoneId: "Europe/Berlin" })
  const page = await context.newPage()
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Scheduled from the browser https://example.com #postjr")
  await addAccounts(page, handle)
  await expect(page.getByTestId("counter")).toHaveText("446 left")
  await scheduleAt(page, berlin)
  await page.screenshot({ path: test.info().outputPath("compose.png"), fullPage: true })
  await page.getByRole("button", { name: "Schedule" }).click()
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  // The Agenda row names the account in its accounts track; its state chip is the row's `publication`.
  const item = page.getByTestId("agenda-row").filter({ hasText: handle }).getByTestId("publication")
  await expect(item).toHaveAttribute("data-state", "scheduled")
  await page.screenshot({ path: test.info().outputPath("queue.png"), fullPage: true })
  await context.close()

  const list = await json(await request.get("/v1/publications?state=scheduled"), Schema.Array(Publication))
  const scheduled = list.find((p) => p.handle === handle)!
  expect(scheduled.dueAt).toBe(due)
  await tick(request, scheduled.dueAt)
  const done = await untilState(request, scheduled.id, ["published"])
  expect(done.externalUrl).toContain("/p/")
  expect(await fakePosts(request, handle)).toHaveLength(1)
  await attachReceipts(handle)
})

test("schedule times follow the browser's zone across daylight saving changes", async ({ browser, request, baseURL }) => {
  const handle = unique("dst")
  await connectFake(request, handle)
  const context = await browser.newContext({ baseURL, storageState: ownerState(), timezoneId: "America/New_York" })
  const page = await context.newPage()

  for (const [local, utc] of [
    ["2030-03-09T12:00", Date.UTC(2030, 2, 9, 17, 0)], // before DST starts: UTC-5
    ["2030-03-11T12:00", Date.UTC(2030, 2, 11, 16, 0)], // after DST starts: UTC-4
  ] as const) {
    await page.goto("/compose")
    await page.getByLabel("Text", { exact: true }).fill(`DST check ${local}`)
    await addAccounts(page, handle)
    await scheduleAt(page, local)
    await page.getByRole("button", { name: "Schedule" }).click()
    await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
    const list = await json(await request.get("/v1/publications?state=scheduled"), Schema.Array(Publication))
    expect(list.find((p) => p.handle === handle && p.text === `DST check ${local}`)?.dueAt).toBe(utc)
  }

  await context.close()
})

test("customizing one channel's text leaves the others on the shared text", async ({ page, request }) => {
  const a = unique("shared")
  const b = unique("custom")
  await connectFake(request, a)
  const custom = await connectFake(request, b)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Shared text")
  await addAccounts(page, a, b)
  await page.getByRole("button", { name: "Customize per account" }).click()
  await page.getByRole("menuitem", { name: new RegExp(b) }).click()
  const card = page.getByTestId(`variant-${custom.id}`)
  await card.getByLabel(`Text for ${b}`).fill("Only for the second channel")
  await page.screenshot({ path: test.info().outputPath("customized.png"), fullPage: true })
  await postNow(page)
  await page.getByRole("button", { name: "Publish" }).click()
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  await expect.poll(async () => (await fakePosts(request, b)).map((p) => p.text)).toEqual(["Only for the second channel"])
  await expect.poll(async () => (await fakePosts(request, a)).map((p) => p.text)).toEqual(["Shared text"])
})
