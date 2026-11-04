import { expect, test } from "@playwright/test"
import { attachReceipts, connectFake, fakePosts, tick, unique, untilState } from "../support.ts"

test("a post scheduled in the browser publishes after the tab is closed", async ({ browser, request, baseURL }) => {
  const handle = unique("ui")
  await connectFake(request, handle)
  const context = await browser.newContext({ baseURL, storageState: "results/owner.json", timezoneId: "Europe/Berlin" })
  const page = await context.newPage()
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Scheduled from the browser https://example.com #jpost")
  await page.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await expect(page.getByTestId("counter")).toHaveText("53/500")
  await page.getByRole("radio", { name: "Schedule" }).check()
  await page.getByLabel("Publish at").fill("2030-06-01T09:30")
  await page.screenshot({ path: test.info().outputPath("compose.png"), fullPage: true })
  await page.getByRole("button", { name: "Schedule" }).click()
  await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible()
  const item = page.getByTestId("publication").filter({ hasText: handle })
  await expect(item).toHaveAttribute("data-state", "scheduled")
  await page.screenshot({ path: test.info().outputPath("queue.png"), fullPage: true })
  await context.close()

  const list = (await (await request.get("/v1/publications?state=scheduled")).json()) as Array<{ id: string; handle: string; dueAt: number }>
  const scheduled = list.find((p) => p.handle === handle)!
  // 09:30 in Berlin in June is 07:30 UTC.
  expect(scheduled.dueAt).toBe(Date.UTC(2030, 5, 1, 7, 30))
  await tick(request, scheduled.dueAt)
  const done = await untilState(request, scheduled.id, ["published"])
  expect(done.externalUrl).toContain("/p/")
  expect(await fakePosts(request, handle)).toHaveLength(1)
  await attachReceipts(handle)
})

test("schedule times follow the browser's zone across daylight saving changes", async ({ browser, request, baseURL }) => {
  const handle = unique("dst")
  await connectFake(request, handle)
  const context = await browser.newContext({ baseURL, storageState: "results/owner.json", timezoneId: "America/New_York" })
  const page = await context.newPage()
  for (const [local, utc] of [
    ["2030-03-09T12:00", Date.UTC(2030, 2, 9, 17, 0)], // before DST starts: UTC-5
    ["2030-03-11T12:00", Date.UTC(2030, 2, 11, 16, 0)], // after DST starts: UTC-4
  ] as const) {
    await page.goto("/compose")
    await page.getByLabel("Text", { exact: true }).fill(`DST check ${local}`)
    await page.getByRole("checkbox", { name: new RegExp(handle) }).check()
    await page.getByRole("radio", { name: "Schedule" }).check()
    await page.getByLabel("Publish at").fill(local)
    await page.getByRole("button", { name: "Schedule" }).click()
    await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible()
    const list = (await (await request.get("/v1/publications?state=scheduled")).json()) as Array<{ handle: string; text: string; dueAt: number }>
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
  await page.getByRole("checkbox", { name: new RegExp(a) }).check()
  await page.getByRole("checkbox", { name: new RegExp(b) }).check()
  const card = page.getByTestId(`variant-${custom.id}`)
  await card.getByRole("button", { name: "Customize" }).click()
  await card.getByLabel(`Text for ${b}`).fill("Only for the second channel")
  await page.screenshot({ path: test.info().outputPath("customized.png"), fullPage: true })
  await page.getByRole("button", { name: "Publish" }).click()
  await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible()
  await expect.poll(async () => (await fakePosts(request, b)).map((p) => p.text)).toEqual(["Only for the second channel"])
  await expect.poll(async () => (await fakePosts(request, a)).map((p) => p.text)).toEqual(["Shared text"])
})
