/**
 * The composer's schedule time. The shared client checks a save against the
 * contract before sending it, so the composer catches a missing time itself.
 *
 * Failure modes guarded against:
 * - a cleared date sends nothing and shows the contract's wording ("Expected a finite number") instead of a plain request to choose a time
 * - a cleared date publishes now
 * - a quick time fills the field in UTC instead of the browser's zone, "Next Monday" lands on today or on another weekday, or a chip leaves the choice on Post now
 */
import { Post } from "../../packages/domain/src/api.ts"
import { addAccounts, json, scheduleAt, connectFake, expect, fakePosts, ownerState, test, unique } from "../support.ts"

test("scheduling with the date cleared asks for a time and sends nothing", async ({ page, request }) => {
  const handle = unique("when")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Needs a time")
  await addAccounts(page, handle)
  await scheduleAt(page, "")
  // The draft autosaves as it is written; only the Schedule click is under test.
  await expect(page.getByTestId("save-state")).toHaveText("Saved")
  const writes: Array<string> = []
  page.on("request", (r) => { if (["POST", "PATCH"].includes(r.method()) && new URL(r.url()).pathname.startsWith("/v1/posts")) writes.push(r.url()) })
  await page.getByRole("button", { name: "Schedule", exact: true }).click()
  await expect(page.getByRole("alert")).toHaveText("Choose a date and time to publish.")
  expect(writes).toEqual([])
  expect(await fakePosts(request, handle)).toHaveLength(0)
})

test("quick times fill the schedule in the browser's zone", async ({ browser, baseURL, request }) => {
  const handle = unique("quick")
  await connectFake(request, handle)
  // A zone far from the machine's, so a UTC slip would show.
  const context = await browser.newContext({ baseURL, storageState: ownerState(), timezoneId: "Pacific/Auckland" })
  const page = await context.newPage()
  await page.goto("/compose")
  await addAccounts(page, handle)
  const field = page.getByLabel("Publish at")
  /** The field's local time, read by the browser's own clock. */
  const picked = () => field.inputValue()

  const local = (ms: number) => page.evaluate((ms) => {
    const d = new Date(ms)

    return { day: d.getDay(), hour: d.getHours(), minute: d.getMinutes(), date: d.toDateString() }
  }, ms)

  await page.getByRole("button", { name: "Choose when to post" }).click()
  await page.getByRole("button", { name: "Tomorrow 9:00" }).click()
  await expect(page.getByRole("radio", { name: "Schedule…" })).toBeChecked()
  expect(await picked()).toMatch(/T09:00$/)
  const tomorrow = await page.evaluate(() => new Date(Date.now() + 86_400_000).toDateString())
  expect((await local(await page.evaluate((at) => new Date(at).getTime(), await picked()))).date).toBe(tomorrow)
  await expect(page.getByRole("button", { name: "Schedule", exact: true })).toHaveText(/09:00$/)

  await page.getByRole("button", { name: "Next Monday 9:00" }).click()
  const monday = await local(await page.evaluate((at) => new Date(at).getTime(), await picked()))
  expect(monday).toMatchObject({ day: 1, hour: 9, minute: 0 })
  expect(monday.date).not.toBe(await page.evaluate(() => new Date().toDateString()))

  await page.getByRole("button", { name: "In 1 hour" }).click()
  const inAnHour = await page.evaluate((at) => new Date(at).getTime() - Date.now(), await picked())
  expect(inAnHour).toBeGreaterThan(59 * 60_000)
  expect(inAnHour).toBeLessThanOrEqual(60 * 60_000)
  await page.screenshot({ path: test.info().outputPath("quick-times.png") })
  await context.close()
})

test("Save draft keeps the chosen time, so a reopened draft still says Schedule and publishes nothing now", async ({ page, request }) => {
  const handle = unique("kept")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Planned for later")
  await addAccounts(page, handle)
  await scheduleAt(page, "2030-06-01T09:30")
  await page.getByRole("button", { name: "Save draft", exact: true }).click()
  await expect(page.locator("[data-slot=toast-title]")).toHaveText("Draft saved")
  const id = new URL(page.url()).pathname.split("/").pop()!
  const planned = await page.evaluate(() => new Date("2030-06-01T09:30").getTime())
  expect((await json(await request.get(`/v1/posts/${id}`), Post)).plannedAt).toBe(planned)

  await page.reload()
  await expect(page.getByRole("button", { name: "Schedule", exact: true })).toHaveText(/09:30$/)
  await expect(page.getByRole("button", { name: "Publish", exact: true })).toHaveCount(0)

  // Choosing Post now clears it, so the draft does not come back planned.
  await page.getByRole("button", { name: "Choose when to post" }).click()
  await page.getByRole("radio", { name: "Post now" }).check()
  await page.keyboard.press("Escape")
  await expect(page.getByTestId("save-state")).toHaveText("Saved")
  expect((await json(await request.get(`/v1/posts/${id}`), Post)).plannedAt).toBeNull()
  expect(await fakePosts(request, handle)).toHaveLength(0)
})
