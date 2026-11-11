/**
 * The composer's schedule time. The shared client checks a save against the
 * contract before sending it, so the composer catches a missing time itself.
 *
 * Failure modes guarded against:
 * - a cleared date sends nothing and shows the contract's wording ("Expected a finite number") instead of a plain request to choose a time
 * - a cleared date publishes now
 * - the field offers times already gone, or a past time is only refused by the server after the click
 * - the button names the hour but not the day, so a time next week looks like one today
 * - a time inside a clock change's skipped hour is shown as typed while the post goes out an hour later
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

test("the schedule field starts at now, flags a past time inline and holds Schedule, and the button says the date", async ({ page, request }) => {
  const handle = unique("past")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Too late")
  await addAccounts(page, handle)
  await page.getByRole("button", { name: "Choose when to post" }).click()
  await page.getByRole("radio", { name: "Schedule…" }).check()
  const field = page.getByLabel("Publish at")
  const min = await field.getAttribute("min")
  expect(min).not.toBeNull()
  expect(await page.evaluate((min) => Math.abs(Date.now() - new Date(min!).getTime()), min)).toBeLessThan(2 * 60_000)
  await field.fill("2020-01-02T08:00")
  await expect(field).toHaveAttribute("aria-invalid", "true")
  await expect(page.locator("#publish-at-note")).toHaveText("That time has already passed.")
  await expect(page.getByRole("button", { name: "Schedule", exact: true })).toBeDisabled()
  await field.fill("2030-06-01T09:30")
  await expect(page.locator("#publish-at-note")).toBeEmpty()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("button", { name: "Schedule", exact: true })).toHaveText(/Sat Jun 1\s*09:30/)
  await expect(page.getByRole("button", { name: "Schedule", exact: true })).toBeEnabled()
  await page.getByRole("button", { name: "Choose when to post" }).click()
  await page.getByRole("button", { name: "Tomorrow 9:00" }).click()
  await expect(page.getByRole("button", { name: "Schedule", exact: true })).toHaveText(/^\s*Schedule · Tomorrow\s*09:00$/)
})

test("a time inside a clock change's gap says when it will really post", async ({ browser, baseURL, request }) => {
  const handle = unique("gap")
  await connectFake(request, handle)
  // On 10 March 2030 clocks in New York skip 02:00 to 03:00.
  const context = await browser.newContext({ baseURL, storageState: ownerState(), timezoneId: "America/New_York" })
  const page = await context.newPage()
  await page.goto("/compose")
  await addAccounts(page, handle)
  await scheduleAt(page, "2030-03-10T02:30")
  await page.getByRole("button", { name: "Choose when to post" }).click()
  await expect(page.locator("#publish-at-note")).toHaveText("There is no 02:30 that day; this posts at 03:30.")
  await expect(page.getByRole("button", { name: "Schedule", exact: true })).toHaveText(/Sun Mar 10\s*03:30/)
  await page.getByLabel("Publish at").fill("2030-03-10T04:30")
  await expect(page.locator("#publish-at-note")).toBeEmpty()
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
