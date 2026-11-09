/**
 * The calendar: posts on their day in Month and Week, and drag to reschedule.
 *
 * Failure modes guarded against:
 * - a scheduled post lands on the wrong day, or in the wrong week, or the week starts on Sunday
 * - the now line is missing from the current week
 * - a drop changes the time of day, or moves the post without going through the API
 * - the fake network does not publish at the new time, or publishes at the old one
 * - a refused move (409 or 422) leaves the post drawn where it was dropped, or hides the API's reason
 * - a drop on a day already past publishes the post at once
 * - a Month cell with more posts than fit cuts them off without a word, or scrolls inside the cell
 */
import { expect, type Locator, test, type Page } from "../support.ts"
import { connectFake, createPost, fake, fakePosts, publication, schedule, tick, unique, untilState } from "../support.ts"

const DAY = 86_400_000
const pad = (n: number) => String(n).padStart(2, "0")

const dateKey = (ms: number) => {
  const d = new Date(ms)

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Local midnight of the day `days` after today. */
const dayStart = (days: number) => {
  const d = new Date()

  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime()
}

/** The Monday of the week holding `ms`, local midnight. */
const weekStart = (ms: number) => {
  const d = new Date(ms)

  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime()
}

/**
 * A pointer drag from one element to the middle of another; Chromium turns it
 * into the HTML drag events the calendar listens for. The source is hovered
 * first, which waits for it to stop moving: a live update landing between a
 * position read and the press would otherwise press beside it.
 */
const drag = async (page: Page, source: Locator, target: Locator) => {
  await source.hover()
  await page.mouse.down()
  const to = (await target.boundingBox())!
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 })
  await page.mouse.up()
}

/** Limits the calendar to one account through the Filter popover, then closes it. */
const onlyAccount = async (page: Page, handle: string) => {
  await page.getByRole("button", { name: /^Filter/ }).click()
  await page.getByRole("checkbox", { name: handle }).check()
  await page.keyboard.press("Escape")
}

const block = (page: Page, postId: string) => page.locator(`[data-testid=calendar-post][data-post="${postId}"]`)
const day = (page: Page, ms: number) => page.locator(`[data-testid=calendar-day][data-date="${dateKey(ms)}"]`)

test.afterEach(async ({ request }) => fake(request, "ok"))

test("a scheduled post sits on its day in Month and Week, and the week starts on Monday", async ({ page, request }) => {
  const handle = unique("cal")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `On the calendar ${handle}`)
  const due = dayStart(2) + 10 * 3_600_000 + 30 * 60_000
  await schedule(request, post.id, [channel.id], due)

  await page.goto("/calendar")
  await onlyAccount(page, handle)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(new Date()))
  const monthDays = page.locator("[data-testid=calendar-month] [data-testid=calendar-day]")
  expect(new Date((await monthDays.first().getAttribute("data-date"))!).getUTCDay()).toBe(1)
  const inMonth = day(page, due).filter({ has: block(page, post.id) })
  // The due day may fall in next month's first days, which the grid still shows unless the month ends on a Sunday.
  await expect(page.getByTestId("calendar-month")).toBeVisible()

  if ((await day(page, due).count()) === 0) await page.getByRole("button", { name: "Next" }).click()
  await expect(inMonth).toHaveCount(1)
  await expect(block(page, post.id)).toContainText("10:30")
  await expect(block(page, post.id)).toHaveAttribute("data-state", "scheduled")
  await page.screenshot({ path: test.info().outputPath("calendar-month.png") })

  await page.goto("/calendar/week")
  const columns = page.locator("[data-testid=calendar-week] [data-testid=calendar-column]")
  await expect(columns).toHaveCount(7)
  expect(await columns.first().getAttribute("data-date")).toBe(dateKey(weekStart(Date.now())))
  await expect(page.getByTestId("now-line")).toBeVisible()

  if (due >= weekStart(Date.now()) + 7 * DAY) await page.getByRole("button", { name: "Next" }).click()
  await expect(page.locator(`[data-testid=calendar-column][data-date="${dateKey(due)}"]`).filter({ has: block(page, post.id) })).toHaveCount(1)
  await page.screenshot({ path: test.info().outputPath("calendar-week.png") })

  // Only this account's posts stay when it is chosen in the filter; clearing the filter brings the rest back.
  await onlyAccount(page, handle)
  await expect(block(page, post.id)).toBeVisible()
  await expect(page.getByTestId("filter-count")).toHaveText("1")
  await page.getByRole("button", { name: /^Filter/ }).click()
  await page.getByRole("button", { name: "Clear filter" }).click()
  await expect(page.getByTestId("filter-count")).toHaveCount(0)
})

test("a Month cell shows the posts that fit, counts the rest, and the count opens that day's week", async ({ page, request }) => {
  const handle = unique("many")
  const channel = await connectFake(request, handle)
  // Far from the days the other tests here use, which share this worker's calendar.
  const due = dayStart(10)
  const total = 7
  const posts = await Promise.all(Array.from({ length: total }, (_, i) => createPost(request, `Busy day ${i} ${handle}`)))
  await Promise.all(posts.map((post, i) => schedule(request, post.id, [channel.id], due + (8 + i) * 3_600_000)))

  // A row holds one or two posts here, never all seven.
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto("/calendar")
  await expect(page.getByTestId("calendar-month")).toBeVisible()

  if ((await day(page, due).count()) === 0) await page.getByRole("button", { name: "Next" }).click()
  const cell = day(page, due)
  const shown = cell.getByTestId("calendar-post")
  const more = cell.getByTestId("calendar-more")
  await expect(more).toBeVisible()
  const visible = await shown.count()
  expect(visible).toBeGreaterThan(0)
  expect(visible).toBeLessThan(total)
  await expect(more).toHaveText(`+${total - visible} more`)
  // Nothing is cut off or scrolls: every post drawn fits its cell.
  expect(await cell.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true)
  await page.screenshot({ path: test.info().outputPath("calendar-more.png") })

  await more.click()
  await expect(page).toHaveURL(/\/calendar\/week$/)
  const column = page.locator(`[data-testid=calendar-column][data-date="${dateKey(due)}"]`)
  await expect(column.getByTestId("calendar-post")).toHaveCount(total)
  await page.screenshot({ path: test.info().outputPath("calendar-more-week.png") })
})

test("dragging a post to another day reschedules it through the API, and the fake network publishes at the new time", async ({ page, request }) => {
  const handle = unique("drag")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Moved by hand ${handle}`)
  const due = dayStart(1) + 9 * 3_600_000
  const { publications } = await schedule(request, post.id, [channel.id], due)
  const target = dayStart(4)
  const expected = target + 9 * 3_600_000

  await page.goto("/calendar")
  // Only this account's posts: other specs share the calendar, and a day with more posts than fit hides some behind "+N more".
  await onlyAccount(page, handle)
  await expect(block(page, post.id)).toBeVisible()

  if ((await day(page, target).count()) === 0) await page.getByRole("button", { name: "Next" }).click()
  const rescheduled = page.waitForResponse((r) => new URL(r.url()).pathname === `/v1/posts/${post.id}/schedule` && r.request().method() === "POST")
  await drag(page, block(page, post.id), day(page, target))
  expect((await rescheduled).status()).toBe(200)
  await expect(day(page, target).filter({ has: block(page, post.id) })).toHaveCount(1)
  await expect(block(page, post.id)).not.toHaveAttribute("data-pending", "")
  await page.screenshot({ path: test.info().outputPath("calendar-dragged.png") })

  const moved = (await (await request.get(`/v1/posts/${post.id}`)).json()) as { publications: Array<{ id: string; state: string; dueAt: number }> }
  const byState = (a: Array<unknown>, b: Array<unknown>) => String(a[0]).localeCompare(String(b[0]))
  expect(moved.publications.map((p) => [p.state, p.dueAt]).sort(byState)).toEqual([["cancelled", due], ["scheduled", expected]])
  expect((await publication(request, publications[0]!.id)).state).toBe("cancelled")
  const current = moved.publications.find((p) => p.state === "scheduled")!
  await tick(request, due + 60_000)
  expect((await publication(request, current.id)).state).toBe("scheduled")
  expect(await fakePosts(request, handle)).toHaveLength(0)
  await tick(request, expected)
  await untilState(request, current.id, ["published"])
  expect(await fakePosts(request, handle)).toHaveLength(1)
  await test.info().attach("reschedule.json", { body: JSON.stringify({ before: due, after: expected, publications: moved.publications }, null, 2), contentType: "application/json" })
})

test("a refused move snaps back and shows the API's reason; a day already past is never a target", async ({ page, request }) => {
  const handle = unique("snap")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Stays put ${handle}`)
  // Tomorrow and the day after: in the same week's row unless a month ends between them, when Next shows both.
  const due = dayStart(1) + 11 * 3_600_000
  await schedule(request, post.id, [channel.id], due)
  const target = dayStart(2)

  await page.goto("/calendar")
  await onlyAccount(page, handle)
  await expect(block(page, post.id)).toBeVisible()

  if ((await day(page, target).count()) === 0) await page.getByRole("button", { name: "Next" }).click()
  const alert = page.getByRole("alert")

  // 409 from the API: the block goes back where it was, with the message.
  await page.route(`**/v1/posts/${post.id}/schedule`, (route) =>
    route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ _tag: "Conflict", message: "Someone else moved this post." }) }),
  )
  await drag(page, block(page, post.id), day(page, target))
  await expect(alert).toHaveText("Someone else moved this post.")
  await expect(day(page, due).filter({ has: block(page, post.id) })).toHaveCount(1)
  await expect(day(page, target).filter({ has: block(page, post.id) })).toHaveCount(0)
  await page.unroute(`**/v1/posts/${post.id}/schedule`)

  // 422 from the real API: the account needs reconnecting, so it cannot take a new time.
  const other = await createPost(request, `Breaks the account ${handle}`)
  await fake(request, "unauthorized")
  const broken = await schedule(request, other.id, [channel.id])
  await untilState(request, broken.publications[0]!.id, ["failed"])
  await fake(request, "ok")
  await expect(page.getByTestId("reconnect-notice")).toBeVisible()
  const refused = page.waitForResponse((r) => new URL(r.url()).pathname === `/v1/posts/${post.id}/schedule`)
  await drag(page, block(page, post.id), day(page, target))
  expect((await refused).status()).toBe(422)
  await expect(alert).toContainText("needs reconnecting")
  await expect(day(page, due).filter({ has: block(page, post.id) })).toHaveCount(1)
  await page.screenshot({ path: test.info().outputPath("calendar-refused.png") })

  // A day already past is refused before any request.
  let requests = 0
  page.on("request", (r) => void (r.url().includes("/schedule") && requests++))
  await page.getByRole("button", { name: "Today" }).click()

  if ((await day(page, dayStart(-1)).count()) === 0) await page.getByRole("button", { name: "Previous" }).click()
  await drag(page, block(page, post.id), day(page, dayStart(-1)))
  await expect(alert).toContainText("already passed")
  expect(requests).toBe(0)
  const unchanged = (await (await request.get(`/v1/posts/${post.id}`)).json()) as { publications: Array<{ state: string; dueAt: number }> }
  expect(unchanged.publications).toEqual([expect.objectContaining({ state: "scheduled", dueAt: due })])
})
