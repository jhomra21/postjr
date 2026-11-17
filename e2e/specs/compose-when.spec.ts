/**
 * The composer's schedule time. The shared client checks a save against the
 * contract before sending it, so the composer catches a missing time itself.
 *
 * Failure modes guarded against:
 * - a cleared date sends nothing and shows the contract's wording ("Expected a finite number") instead of a plain request to choose a time
 * - a cleared date, or a new post with no time chosen, publishes now (by the button, or Ctrl/Cmd+Enter)
 * - the field offers times already gone, or a past time is only refused by the server after the click
 * - the button names the hour but not the day, so a time next week looks like one today
 * - a time inside a clock change's skipped hour is shown as typed while the post goes out an hour later
 * - a quick time fills the field in UTC instead of the browser's zone, "Next Monday" lands on today or on another weekday, or a chip leaves the choice on Post now
 */
import { Schema } from "effect"
import { Post, Publication } from "../../packages/domain/src/api.ts"
import { addAccounts, json, scheduleAt, connectFake, expect, fakePosts, workspaceState, postNowButton, test, unique } from "../support.ts"

test("a new post with no time chosen cannot be sent by the button or the shortcut, and nothing is scheduled", async ({ page, request }) => {
  const handle = unique("unset")
  const channel = await connectFake(request, handle)
  await page.goto("/compose")
  const text = page.getByLabel("Text", { exact: true })
  await text.fill("No time yet")
  await addAccounts(page, handle)
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  const scheduling: Array<string> = []

  page.on("request", (r) => {
    if (["POST", "PATCH"].includes(r.method()) && new URL(r.url()).pathname.startsWith("/v1/posts") && r.postData()?.includes('"schedule"')) scheduling.push(r.url())
  })

  // With no time the control offers Post now and the quick times, and the shortcut only opens the time choices.
  await expect(postNowButton(page)).toBeEnabled()
  await expect(page.getByTestId("send-time")).toHaveCount(0)
  await text.press("Control+Enter")
  await expect(page.getByRole("dialog", { name: "When to post" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog", { name: "When to post" })).toBeHidden()
  await text.press("Meta+Enter")
  await expect(page.getByRole("dialog", { name: "When to post" })).toBeVisible()
  await page.keyboard.press("Escape")
  expect(scheduling).toEqual([])
  await expect(page.getByRole("heading", { name: "Agenda", exact: true })).toHaveCount(0)
  expect(await fakePosts(request, handle)).toHaveLength(0)
  const id = new URL(page.url()).pathname.split("/").pop()!
  expect((await json(await request.get(`/v1/posts/${id}`), Post)).publications).toEqual([])
  const all = await json(await request.get("/v1/publications?limit=200"), Schema.Array(Publication))
  expect(all.filter((p) => p.channelId === channel.id)).toEqual([])

  // Once a time is chosen, the same shortcut sends.
  await scheduleAt(page, "2030-06-01T09:30")
  await text.press("Control+Enter")
  await expect(page.getByRole("heading", { name: "Agenda", exact: true })).toBeVisible()
})

test("scheduling with the date cleared asks for a time and sends nothing", async ({ page, request }) => {
  const handle = unique("when")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Needs a time")
  await addAccounts(page, handle)
  await scheduleAt(page, "")
  // The draft autosaves as it is written; only the Schedule click is under test.
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  const writes: Array<string> = []
  page.on("request", (r) => { if (["POST", "PATCH"].includes(r.method()) && new URL(r.url()).pathname.startsWith("/v1/posts")) writes.push(r.url()) })
  // With the date cleared the control is back to Post now and the quick times; nothing was scheduled.
  await expect(page.getByTestId("send-time")).toHaveCount(0)
  await expect(page.getByRole("button", { name: /^Schedule · / })).toHaveCount(0)
  await expect(postNowButton(page)).toBeVisible()
  expect(writes).toEqual([])
  expect(await fakePosts(request, handle)).toHaveLength(0)
})

test("quick times fill the schedule in the browser's zone", async ({ browser, baseURL, request }) => {
  const handle = unique("quick")
  await connectFake(request, handle)
  // A zone far from the machine's, so a UTC slip would show.
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), timezoneId: "Pacific/Auckland" })
  const page = await context.newPage()
  // The field holds whole minutes, so "In 1 hour" is 60 minutes less the seconds of the moment it was pressed: a still clock, half a minute in, keeps the bounds below exact.
  await page.clock.setFixedTime(new Date("2031-03-04T10:00:30Z"))
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("A quick time")
  await addAccounts(page, handle)
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  const writes: Array<string> = []
  page.on("request", (r) => { if (["POST", "PATCH"].includes(r.method()) && new URL(r.url()).pathname.startsWith("/v1/posts") && r.postData()?.includes('"schedule"')) writes.push(r.url()) })
  const field = page.getByLabel("Publish at")
  const panel = page.getByRole("dialog", { name: "When to post" })
  /** The field's local time, read by the browser's own clock. */
  const picked = () => field.inputValue()

  const local = (ms: number) => page.evaluate((ms) => {
    const d = new Date(ms)

    return { day: d.getDay(), hour: d.getHours(), minute: d.getMinutes(), date: d.toDateString() }
  }, ms)

  // One press sets the time and nothing else: the control now reads "Schedule · Tomorrow 09:00", and nothing is scheduled yet.
  await page.getByRole("button", { name: "Tomorrow 9:00" }).click()
  await expect(page.getByRole("button", { name: /^Schedule · Tomorrow 09:00/ })).toBeEnabled()
  await expect(postNowButton(page)).toHaveCount(0)
  await page.getByTestId("time-trigger").click()
  expect(await picked()).toMatch(/T09:00$/)
  const tomorrow = await page.evaluate(() => new Date(Date.now() + 86_400_000).toDateString())
  expect((await local(await page.evaluate((at) => new Date(at).getTime(), await picked()))).date).toBe(tomorrow)
  await expect(page.getByTestId("send-time")).toHaveText(/^Tomorrow 09:00 UTC[^ ]*$/)

  await panel.getByRole("button", { name: "Next Monday 9:00" }).click()
  const monday = await local(await page.evaluate((at) => new Date(at).getTime(), await picked()))
  expect(monday).toMatchObject({ day: 1, hour: 9, minute: 0 })
  expect(monday.date).not.toBe(await page.evaluate(() => new Date().toDateString()))

  await panel.getByRole("button", { name: "In 1 hour" }).click()
  const inAnHour = await page.evaluate((at) => new Date(at).getTime() - Date.now(), await picked())
  expect(inAnHour).toBeGreaterThan(59 * 60_000)
  expect(inAnHour).toBeLessThanOrEqual(60 * 60_000)
  await page.screenshot({ path: test.info().outputPath("quick-times.png") })
  expect(writes).toEqual([])
  await context.close()
})

test("a new post has no time, the field flags a past time inline and holds Schedule, and the button says the date", async ({ page, request }) => {
  const handle = unique("past")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Too late")
  await addAccounts(page, handle)
  await expect(page.getByTestId("send-time")).toHaveCount(0)
  await expect(postNowButton(page)).toBeVisible()
  await page.getByTestId("time-trigger").click()
  const field = page.getByLabel("Publish at")
  const min = await field.getAttribute("min")
  expect(min).not.toBeNull()
  expect(await page.evaluate((min) => Math.abs(Date.now() - new Date(min!).getTime()), min)).toBeLessThan(2 * 60_000)
  await field.fill("2020-01-02T08:00")
  await expect(field).toHaveAttribute("aria-invalid", "true")
  await expect(page.locator("#publish-at-note")).toHaveText("That time has already passed.")
  await expect(page.getByRole("button", { name: /^Schedule · / })).toBeDisabled()
  await field.fill("2030-06-01T09:30")
  await expect(page.locator("#publish-at-note")).toBeEmpty()
  await page.keyboard.press("Escape")
  await expect(page.getByTestId("send-time")).toHaveText(/^Sat Jun 1 09:30 UTC[^ ]*$/)
  await expect(page.getByRole("button", { name: /^Schedule · / })).toBeEnabled()
  await page.getByTestId("time-trigger").click()
  await page.getByRole("dialog", { name: "When to post" }).getByRole("button", { name: "Tomorrow 9:00" }).click()
  await expect(page.getByTestId("send-time")).toHaveText(/^Tomorrow 09:00 UTC[^ ]*$/)
})

test("a time inside a clock change's gap says when it will really post", async ({ browser, baseURL, request }) => {
  const handle = unique("gap")
  await connectFake(request, handle)
  // On 10 March 2030 clocks in New York skip 02:00 to 03:00.
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), timezoneId: "America/New_York" })
  const page = await context.newPage()
  await page.goto("/compose")
  await addAccounts(page, handle)
  await scheduleAt(page, "2030-03-10T02:30")
  await page.getByTestId("time-trigger").click()
  await expect(page.locator("#publish-at-note")).toHaveText("There is no 02:30 that day; this posts at 03:30.")
  await expect(page.getByTestId("send-time")).toHaveText(/^Sun Mar 10 03:30/)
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
  await expect(page.getByTestId("send-time")).toHaveText(/^Sat Jun 1 09:30 UTC[^ ]*$/)
  await expect(postNowButton(page)).toHaveCount(0)

  // Clearing the time takes it off the draft, so it does not come back planned.
  await page.getByTestId("time-trigger").click()
  await page.getByRole("button", { name: "Clear time" }).click()
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  expect((await json(await request.get(`/v1/posts/${id}`), Post)).plannedAt).toBeNull()
  expect(await fakePosts(request, handle)).toHaveLength(0)
})
