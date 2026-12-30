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
 * - a drop across a clock change lands an hour late, in Month (elapsed time since midnight) or in Week (elapsed time from the first row)
 * - posts at the same time share one spot in Week, so all but the last are hidden and unreachable, and a dense hour has no way out
 * - the week header drifts from its columns (tracks sized by content, a scrollbar gutter only the body has) or clips Sunday
 * - a filtered block still draws and counts the copies the filter left out
 * - the month or week is lost on reload and Back, or a refused move leaves a line over other months and pushes the grid down
 * - a published card has no fill, so the week's hour lines run through it
 */
import { Conflict, Post } from "../../packages/domain/src/api.ts"
import { expect, type Locator, test, type Page } from "../support.ts"
import { connectFake, createPost, fake, fakePosts, json, publication, schedule, tick, unique, untilState } from "../support.ts"
import { DAY, dateKey, dayStart, local } from "../dates.ts"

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
  // The line is drawn only inside the hours the grid shows, which may start after midnight.
  const hourLabels = await page.locator("[data-testid=calendar-week]").getByText(/^\d{2}:00$/).allTextContents()
  const firstHour = Math.min(...hourLabels.map((label) => Number(label.slice(0, 2))))

  if (new Date().getHours() >= firstHour) await expect(page.getByTestId("now-line")).toBeVisible()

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
  const height = await cell.evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }))
  expect(height.scrollHeight, `month cell overflow: ${JSON.stringify(height)}`).toBeLessThanOrEqual(height.clientHeight)
  await page.screenshot({ path: test.info().outputPath("calendar-more.png") })

  await more.click()
  await expect(page).toHaveURL(/\/calendar\/week\?at=/)
  const column = page.locator(`[data-testid=calendar-column][data-date="${dateKey(due)}"]`)
  // Hourly posts are closer than a card is tall, so some share a card: every post is a card or counted in a "+N more" on one.
  const cards = await column.getByTestId("calendar-post").count()
  const extra = (await column.getByTestId("calendar-lane-more").allTextContents()).reduce((sum, text) => sum + Number(/\d+/.exec(text)![0]), 0)
  expect(cards + extra).toBe(total)
  await page.screenshot({ path: test.info().outputPath("calendar-more-week.png") })
})

test("a published card is opaque in its day's own ground, so no hour line runs through it, in Week and Month", async ({ page, request }) => {
  const handle = unique("ground")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Already out ${handle}`)
  const due = Date.now() + 60_000
  const { publications } = await schedule(request, post.id, [channel.id], due)
  await tick(request, due)
  await untilState(request, publications[0]!.id, ["published"])

  // The card's background, beside the cell it sits in: the same opaque colour, never transparent.
  const grounds = async (cell: Locator) => {
    const card = cell.locator(`[data-testid=calendar-post][data-post="${post.id}"]`)
    await expect(card).toHaveAttribute("data-state", "published")
    const [cardBg, cellBg] = await Promise.all([card.evaluate((el) => getComputedStyle(el).backgroundColor), cell.evaluate((el) => getComputedStyle(el).backgroundColor)])

    return { cardBg, cellBg }
  }

  const transparent = /^(transparent|rgba\(0, 0, 0, 0\))$|\/ 0\)$/

  await page.goto("/calendar/week")
  await onlyAccount(page, handle)

  if (due >= weekStart(Date.now()) + 7 * DAY) await page.getByRole("button", { name: "Next" }).click()
  const week = await grounds(page.locator(`[data-testid=calendar-column][data-date="${dateKey(due)}"]`))
  expect(week.cardBg, JSON.stringify(week)).not.toMatch(transparent)
  expect(week.cardBg, JSON.stringify(week)).toBe(week.cellBg)
  await page.mouse.click(1, 1)
  await page.locator(`[data-testid=calendar-column][data-date="${dateKey(due)}"]`).screenshot({ path: test.info().outputPath("calendar-published-week.png") })

  await page.goto("/calendar")
  await expect(page.getByTestId("calendar-month")).toBeVisible()

  if ((await day(page, due).count()) === 0) await page.getByRole("button", { name: "Next" }).click()
  const month = await grounds(day(page, due))
  expect(month.cardBg, JSON.stringify(month)).not.toMatch(transparent)
  expect(month.cardBg, JSON.stringify(month)).toBe(month.cellBg)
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
  await onlyAccount(page, handle)
  await expect(block(page, post.id)).toBeVisible()

  if ((await day(page, target).count()) === 0) await page.getByRole("button", { name: "Next" }).click()
  const rescheduled = page.waitForResponse((r) => new URL(r.url()).pathname === `/v1/posts/${post.id}/schedule` && r.request().method() === "POST")
  await drag(page, block(page, post.id), day(page, target))
  expect((await rescheduled).status()).toBe(200)
  await expect(day(page, target).filter({ has: block(page, post.id) })).toHaveCount(1)
  await expect(block(page, post.id)).not.toHaveAttribute("data-pending", "")
  await page.screenshot({ path: test.info().outputPath("calendar-dragged.png") })

  const moved = await json(await request.get(`/v1/posts/${post.id}`), Post)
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
  // The reason shows in a toast, which holds no space in the page: the grid stays where it is.
  const notice = page.getByRole("status").filter({ hasText: "Could not move the post" })
  const gridTop = (await page.getByTestId("calendar-month").boundingBox())!.y

  // 409 from the API: the block goes back where it was, with the message.
  await page.route(`**/v1/posts/${post.id}/schedule`, (route) =>
    route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify(new Conflict({ message: "Someone else moved this post." })) }),
  )
  await drag(page, block(page, post.id), day(page, target))
  await expect(notice).toContainText("Someone else moved this post.")
  expect((await page.getByTestId("calendar-month").boundingBox())!.y).toBe(gridTop)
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
  // Toasts cover the grid's last row, where the target sits at a month's end, and one under the pointer never leaves.
  await page.mouse.move(1, 1)
  await expect(page.locator("[data-slot=toast]")).toHaveCount(0)
  const refused = page.waitForResponse((r) => new URL(r.url()).pathname === `/v1/posts/${post.id}/schedule`)
  await drag(page, block(page, post.id), day(page, target))
  expect((await refused).status()).toBe(422)
  await expect(notice).toContainText("needs reconnecting")
  await expect(day(page, due).filter({ has: block(page, post.id) })).toHaveCount(1)
  await page.screenshot({ path: test.info().outputPath("calendar-refused.png") })

  // A day already past takes no drop: no request, and the block stays.
  let requests = 0
  page.on("request", (r) => void (r.url().includes("/schedule") && requests++))
  await page.getByRole("button", { name: "Today" }).click()

  if ((await day(page, dayStart(-1)).count()) === 0) await page.getByRole("button", { name: "Previous" }).click()
  await drag(page, block(page, post.id), day(page, dayStart(-1)))
  await expect(day(page, due).filter({ has: block(page, post.id) })).toHaveCount(1)
  expect(requests).toBe(0)
  const unchanged = await json(await request.get(`/v1/posts/${post.id}`), Post)
  expect(unchanged.publications).toEqual([expect.objectContaining({ state: "scheduled", dueAt: due })])
})

/** Week view of the week holding `ms`, so a test does not depend on today. */
const weekOf = (ms: number) => `/calendar/week?at=${dateKey(ms)}`

test.describe("across a clock change (America/New_York, 14 March 2027)", () => {
  test.use({ timezoneId: "America/New_York" })

  test("a drop keeps the block's clock time in Month and in Week, though the day is 23 hours long", async ({ page, request }) => {
    const handle = unique("dst")
    const channel = await connectFake(request, handle)
    const month = await createPost(request, `Month across the change ${handle}`)
    const week = await createPost(request, `Week across the change ${handle}`)
    // Written with their offsets: the clocks go forward at 02:00 on the 14th, so Sunday's 10:00 is EDT and the others EST.
    const saturday = Date.parse("2027-03-13T10:00:00-05:00")
    const friday = Date.parse("2027-03-12T10:00:00-05:00")
    const kept = Date.parse("2027-03-14T10:00:00-04:00")
    await schedule(request, month.id, [channel.id], saturday)
    await schedule(request, week.id, [channel.id], friday)
    const scheduledAt = async (postId: string) => (await json(await request.get(`/v1/posts/${postId}`), Post)).publications.find((p) => p.state === "scheduled")!.dueAt

    // Month: Saturday to Sunday. Adding the block's 10 hours since midnight to Sunday's midnight would give 11:00.
    await page.goto("/calendar?at=2027-03-01")
    await onlyAccount(page, handle)
    await drag(page, block(page, month.id), page.locator("[data-testid=calendar-day][data-date='2027-03-14']"))
    await expect.poll(() => scheduledAt(month.id)).toBe(kept)
    await expect(block(page, month.id)).toContainText("10:00")

    // Week: Friday to the 10:00 line of Sunday's column, in another post so each cell holds one.
    await page.goto(weekOf(friday))
    await expect(block(page, week.id)).toBeVisible()
    const column = (await page.locator("[data-testid=calendar-column][data-date='2027-03-14']").boundingBox())!
    await block(page, week.id).hover()
    await page.mouse.down()
    // The grid starts an hour above the earliest post, so the 10:00 line is found by its label; a few pixels past it still snaps to 10:00.
    const label = (await page.getByTestId("calendar-week").getByText("10:00", { exact: true }).first().boundingBox())!
    await page.mouse.move(column.x + column.width / 2, label.y + label.height / 2 + 4, { steps: 5 })
    await page.mouse.up()
    await expect.poll(() => scheduledAt(week.id)).toBe(kept)
    await expect(block(page, week.id)).toContainText("10:00")
  })
})

test("posts at the same time sit two across in Week only where each card has 120px, and the rest are listed in full under +N more", async ({ page, request }) => {
  const handle = unique("lanes")
  const channel = await connectFake(request, handle)
  const due = local(`${dateKey(dayStart(40))}T10:00`)
  const posts = await Promise.all(Array.from({ length: 5 }, (_, i) => createPost(request, `Same time ${i} ${handle}`)))
  await Promise.all(posts.map((post) => schedule(request, post.id, [channel.id], due)))

  // A column here is about 300px, so two cards of at least 120px fit across it.
  await page.setViewportSize({ width: 2400, height: 1000 })
  await page.goto(weekOf(due))
  await onlyAccount(page, handle)
  const column = page.locator(`[data-testid=calendar-column][data-date="${dateKey(due)}"]`)
  const shown = column.getByTestId("calendar-post")
  await expect(shown).toHaveCount(2)
  await expect(column.getByTestId("calendar-lane-more")).toHaveText(/^\+3 more at \d\d:\d\d$/)

  // Two cards share the column's width, side by side at the same top.
  const [first, second] = [(await shown.nth(0).boundingBox())!, (await shown.nth(1).boundingBox())!]
  expect(Math.abs(first.y - second.y)).toBeLessThan(1)
  expect(Math.abs(first.x - second.x)).toBeGreaterThan(first.width / 2)
  // Every card says its state in its header line, a Scheduled one too.
  await expect(shown.first().getByTestId("state-chip")).toHaveText("Scheduled")
  await page.screenshot({ path: test.info().outputPath("calendar-lanes.png") })

  // At 1440 a column is about 160px: one card at the column's width, and the other four behind the link.
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(shown).toHaveCount(1)
  await expect(column.getByTestId("calendar-lane-more")).toHaveText(/^\+4 more at \d\d:\d\d$/)
  await page.screenshot({ path: test.info().outputPath("calendar-lanes-narrow.png") })

  await column.getByTestId("calendar-lane-more").click()
  const list = page.getByTestId("calendar-lane-list")
  await expect(list.getByRole("listitem")).toHaveCount(4)
  // A popover beside its chip, not a bar across the page.
  expect((await list.boundingBox())!.width).toBeLessThanOrEqual(360)

  await expect(list.getByRole("link", { name: new RegExp(`^Same time \\d ${handle}$`) })).toHaveCount(4)
  await expect(list.getByText(handle, { exact: true })).toHaveCount(4)
  await expect(list.getByTestId("state-chip").first()).toHaveText("Scheduled")
})

test("at 1024 wide each Week header sits over its column, and Sunday is not cut off", async ({ page, request }) => {
  const handle = unique("align")
  const channel = await connectFake(request, handle)
  const due = local(`${dateKey(dayStart(45))}T09:00`)
  const posts = await Promise.all(Array.from({ length: 3 }, (_, i) => createPost(request, `Header ${i} ${handle}`)))
  await Promise.all(posts.map((post) => schedule(request, post.id, [channel.id], due)))

  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto(weekOf(due))
  await onlyAccount(page, handle)
  await expect(page.getByTestId("calendar-post").first()).toBeVisible()
  const headers = await page.getByTestId("calendar-week-day").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left))
  const columns = await page.getByTestId("calendar-column").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left))
  expect(headers).toHaveLength(7)

  for (const [i, left] of headers.entries()) expect(Math.abs(left - columns[i]!)).toBeLessThan(1)
  const sunday = (await page.getByTestId("calendar-week-day").last().boundingBox())!
  expect(sunday.x + sunday.width).toBeLessThanOrEqual(1024)
  await page.screenshot({ path: test.info().outputPath("calendar-week-1024.png") })
})

test("a filtered block draws and counts only the copies the filter lets through", async ({ page, request }) => {
  const [a, b] = [unique("only-a"), unique("only-b")]
  const [chA, chB] = await Promise.all([connectFake(request, a), connectFake(request, b)])
  const due = local(`${dateKey(dayStart(50))}T09:00`)
  const post = await createPost(request, `Two copies ${a}`)
  await schedule(request, post.id, [chA.id, chB.id], due)

  await page.goto(weekOf(due))
  await onlyAccount(page, a)
  await expect(block(page, post.id)).toBeVisible()
  await expect(page.locator("header li").getByText(/1 post this week/)).toBeVisible()
  // The block's accounts are one stack whose label names each account it draws.
  const accounts = block(page, post.id).locator("xpath=../..").getByRole("group")
  await expect(accounts).toHaveCount(1)
  await expect(accounts).toHaveAttribute("aria-label", new RegExp(a))
  await expect(accounts).not.toHaveAttribute("aria-label", new RegExp(b))
})

test("the month or week is in the address: it survives a reload, Back returns to the month before, and +N more keeps the day", async ({ page }) => {
  const heading = page.getByRole("heading", { level: 1 })

  const month = (offset: number) => {
    const d = new Date()

    return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(new Date(d.getFullYear(), d.getMonth() + offset, 1))
  }

  await page.goto("/calendar")
  await page.getByRole("button", { name: "Next" }).click()
  await expect(heading).toHaveText(month(1))
  await expect(page).toHaveURL(/\/calendar\?at=\d{4}-\d{2}-01$/)
  await page.reload()
  await expect(heading).toHaveText(month(1))
  await page.getByRole("button", { name: "Next" }).click()
  await expect(heading).toHaveText(month(2))
  await page.goBack()
  await expect(heading).toHaveText(month(1))
  await page.getByRole("link", { name: "Week", exact: true }).click()
  await expect(page).toHaveURL(/\/calendar\/week\?at=\d{4}-\d{2}-01$/)
  // Late in a month the 1st can share this week, where Today only scrolls; the week after it never does.
  await page.getByRole("button", { name: "Next" }).click()
  await expect(page).toHaveURL(/\/calendar\/week\?at=\d{4}-\d{2}-08$/)
  await page.getByRole("button", { name: "Today" }).click()
  await expect(page).toHaveURL(/\/calendar\/week$/)
})

test("a post at midnight or 23:59 stays inside the grid, which stretches to the day's edges for them", async ({ page, request }) => {
  const handle = unique("edges")
  const channel = await connectFake(request, handle)
  const day = dayStart(55)
  const posts = await Promise.all(["00:00", "23:59"].map((time) => createPost(request, `At ${time} ${handle}`)))
  await schedule(request, posts[0]!.id, [channel.id], local(`${dateKey(day)}T00:00`))
  await schedule(request, posts[1]!.id, [channel.id], local(`${dateKey(day)}T23:59`))

  await page.goto(weekOf(day))
  await onlyAccount(page, handle)
  const column = page.locator(`[data-testid=calendar-column][data-date="${dateKey(day)}"]`)
  // The 23:59 card is below the frame, so the column names it in its one link until the grid is scrolled down to it.
  await expect(column.getByTestId("calendar-post")).toHaveCount(1)
  await expect(column.getByTestId("calendar-lane-more")).toHaveCount(1)
  const scroller = page.locator("[data-testid=calendar-week] > div.min-h-0")
  await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  // The row of earlier posts appears above the scroller and shortens it, so the end of the grid needs one more scroll.
  await expect(page.getByTestId("calendar-earlier")).toBeVisible()
  await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await expect(column.getByTestId("calendar-post")).toHaveCount(2)
  const grid = (await column.boundingBox())!
  // The hours follow the posts, so these two draw the whole day: 24 rows.
  expect(grid.height % 24).toBe(0)

  for (const post of posts) {
    const box = (await block(page, post.id).boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(grid.y)
    expect(box.y + box.height).toBeLessThanOrEqual(grid.y + grid.height + 1)
  }
})
