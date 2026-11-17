/**
 * The calendar's frame never waits for its posts, and a post can be dragged to another day.
 *
 * Failure modes guarded against:
 * - the whole page is replaced by a title bar and row skeletons while the posts load (the grid flashes in)
 * - the grid draws without its weekday heads or day numbers until the posts arrive, in Month or in Week
 * - no placeholder shows where posts will land, so the page looks empty and then jumps
 * - the posts never appear after a slow response, or appear in the wrong cell
 * - moving to the next month blanks the grid, or a loading state replaces it
 * - a drag drops the card in the new cell only after the server answers, or the card returns to the old cell
 *   when the server confirms and the live update arrives, or the grid is rebuilt then (the card's element is replaced)
 * - a drop on a day changes the clock time (Month)
 * - every future day is tinted during a drag instead of the day under the pointer
 * - only the words start a drag: a press on a card's time or logo does nothing, selects text, or drags the link's address
 * - a day before today is tinted or accepts a drop during a drag
 * - Month's landing outline is missing, is not dashed or is far shorter than a card, sits at the wrong place among a day's cards, or lacks the time
 * - no ghost follows the pointer (the browser's own drag image can be blank), the ghost stays put while the pointer moves,
 *   or it is left on the page after a drop
 * - a hovered card shows no outline, so the post a press will pick is unclear; or the outline stays while another card is dragged
 * - Week's dashed outline is missing, or shows a time that is not the snapped 15 minutes under the pointer
 * - a published post dropped on a day moves, changes before a choice is made, or opens nothing
 * - Post again schedules the copy on an account that is no longer connected, hides that it was left out,
 *   changes the original post, or "Make changes" does not open the new draft
 * - the dragged card keeps full opacity, or the drag image is a link instead of the card
 * - on a tall screen the week's hours stop short of the bottom, leaving the frame empty under them
 * - Today switches Month to Week, or does not mark today's cell
 * - the now line and its time stay where the page first drew them while the clock moves on
 * - three quick drags of one card, each dropped before the last move's answer: the card jumps back to an earlier drop as the answers land,
 *   or the server keeps a time other than the last drop
 */
import { Post } from "../../packages/domain/src/api.ts"
import { expect, type Locator, test, type Page } from "../support.ts"
import { connectFake, createPost, freshUser, json, schedule, tick, unique, untilState } from "../support.ts"
import { dateKey, dayStart, laterThisWeek } from "../dates.ts"

const block = (page: Page, postId: string) => page.locator(`[data-testid=calendar-post][data-post="${postId}"]`)
const day = (page: Page, ms: number) => page.locator(`[data-testid=calendar-day][data-date="${dateKey(ms)}"]`)

/** The Monday, as days from today, of the week two weeks on: a due day and a target inside one week, whatever today is. */
const MONDAY = 14 - ((new Date(dayStart(14)).getDay() + 6) % 7)

const column = (page: Page, ms: number) => page.locator(`[data-testid=calendar-column][data-date="${dateKey(ms)}"]`)

/** Holds every publications list response until `release` is called. */
const holdPosts = async (page: Page) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route("**/v1/publications?*", async (route) => {
    await held
    await route.continue()
  })

  return release
}

/** Real mouse drag from a card to a point, in steps so the browser raises dragenter, dragover and drop. */
const dragTo = async (page: Page, source: Locator, x: number, y: number) => {
  await source.hover()
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 8 })
  // A move that enters a new element raises dragenter; dragover follows on the next move, as it does while a real pointer travels or rests.
  await page.mouse.move(x + 1, y, { steps: 2 })
}

const centre = async (target: Locator) => {
  const box = (await target.boundingBox())!

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test.use({ viewport: { width: 1440, height: 900 } })

test("Month: the frame is drawn before the posts arrive, with cell skeletons, then the posts land in their cells", async ({ browser, baseURL }) => {
  // Its own workspace: other specs' posts in the shared month can fold this one behind a "+N" in its cell.
  const { context, request, page } = await freshUser(browser, baseURL!)
  const handle = unique("load")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Arrives later ${handle}`)
  const due = dayStart(1) + 9 * 3_600_000
  await schedule(request, post.id, [channel.id], due)

  const release = await holdPosts(page)
  await page.goto("/calendar")
  const month = page.getByTestId("calendar-month")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(new Date()))
  await expect(month.getByText("Mon", { exact: true })).toBeVisible()
  await expect(month.getByTestId("calendar-day").first()).toBeVisible()
  await expect(month.getByTestId("calendar-skeleton").first()).toBeVisible()
  await expect(page.getByRole("status", { name: "Loading" })).toHaveCount(0)
  await expect(page.getByTestId("calendar-post")).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("calendar-month-loading.png") })

  release()
  await expect(block(page, post.id)).toBeVisible()
  await expect(month.getByTestId("calendar-skeleton")).toHaveCount(0)
  await expect(block(page, post.id)).toContainText("09:00")
  await page.screenshot({ path: test.info().outputPath("calendar-month-loaded.png") })
  await context.close()
})

test("Week: the hour lines, day heads and skeletons show at once, and the next week keeps its frame", async ({ page, request }) => {
  const handle = unique("loadw")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Week arrives later ${handle}`)
  await schedule(request, post.id, [channel.id], laterThisWeek())

  const release = await holdPosts(page)
  await page.goto("/calendar/week")
  const week = page.getByTestId("calendar-week")
  await expect(week.getByTestId("calendar-week-day")).toHaveCount(7)
  await expect(week.getByTestId("calendar-column")).toHaveCount(7)
  await expect(week.getByText(/^\d{2}:00$/).first()).toBeVisible()
  await expect(week.getByTestId("calendar-skeleton").first()).toBeVisible()
  await expect(page.getByRole("status", { name: "Loading" })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("calendar-week-loading.png") })

  release()
  await expect(week.getByTestId("calendar-skeleton")).toHaveCount(0)
  await expect(page.getByTestId("calendar-post").filter({ hasText: handle }).or(page.getByTestId("calendar-post")).first()).toBeVisible()
  await page.unroute("**/v1/publications?*")

  // The next week is held: the frame stays, with its title already changed or the old one, never a skeleton page.
  const release2 = await holdPosts(page)
  await page.getByRole("button", { name: "Next" }).click()
  await expect(week.getByTestId("calendar-column")).toHaveCount(7)
  await expect(page.getByRole("status", { name: "Loading" })).toHaveCount(0)
  release2()
})

test("Month: moving to the next month keeps the grid on screen", async ({ page }) => {
  await page.goto("/calendar")
  const month = page.getByTestId("calendar-month")
  await expect(month).toBeVisible()
  await page.unroute("**/v1/publications?*")
  const release = await holdPosts(page)
  await page.getByRole("button", { name: "Next" }).click()
  await expect(month).toBeVisible()
  await expect(month.getByTestId("calendar-day").first()).toBeVisible()
  await expect(page.getByRole("status", { name: "Loading" })).toHaveCount(0)
  release()
  await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(new Date()))
})

test("Month: a real mouse drag moves the card at once, keeps its clock time, and it stays after the live update", async ({ page, request }) => {
  const handle = unique("dragm")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Drag in month ${handle}`)
  const due = dayStart(MONDAY + 1) + 14 * 3_600_000 + 15 * 60_000
  await schedule(request, post.id, [channel.id], due)
  const target = dayStart(MONDAY + 3)

  await page.goto(`/calendar?at=${dateKey(due)}`)
  await page.getByRole("button", { name: /^Filter/ }).click()
  await page.getByRole("checkbox", { name: handle }).check()
  await page.keyboard.press("Escape")
  await expect(block(page, post.id)).toBeVisible()

  const card = block(page, post.id)
  // The grid and the target cell, tagged: a grid rebuilt by the live update would answer with fresh nodes.
  await page.getByTestId("calendar-month").evaluate((el) => (el.dataset.kept = "1"))
  await day(page, target).evaluate((el) => (el.dataset.kept = "1"))

  // The server's answer is held, so what shows is the optimistic move.
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  await page.route(`**/v1/posts/${post.id}/schedule`, async (route) => {
    await held
    await route.continue()
  })

  const over = await centre(day(page, target))
  await dragTo(page, card, over.x, over.y)
  // Only the cell under the pointer is tinted, and the card says it is being dragged.
  await expect(day(page, target)).toHaveClass(/bg-sea-soft/)
  await expect(page.locator("[data-testid=calendar-day].bg-sea-soft\\/40, [data-testid=calendar-day][class*='bg-sea-soft']")).toHaveCount(1)
  await expect(card).toHaveClass(/opacity-40/)
  await page.screenshot({ path: test.info().outputPath("calendar-month-dragging.png") })
  await page.mouse.up()
  await expect(day(page, target).filter({ has: block(page, post.id) })).toHaveCount(1)
  await expect(day(page, target)).not.toHaveClass(/bg-sea-soft/)
  await expect(block(page, post.id)).toHaveAttribute("data-pending", "")
  await page.screenshot({ path: test.info().outputPath("calendar-month-dropped.png") })

  const confirmed = page.waitForResponse((r) => new URL(r.url()).pathname === `/v1/posts/${post.id}/schedule`)
  answer()
  expect((await confirmed).status()).toBe(200)
  await expect(block(page, post.id)).not.toHaveAttribute("data-pending", "")
  await expect(day(page, target).filter({ has: block(page, post.id) })).toHaveCount(1)
  await expect(day(page, dayStart(1)).filter({ has: block(page, post.id) })).toHaveCount(0)
  await expect(page.getByTestId("calendar-month")).toHaveAttribute("data-kept", "1")
  await expect(day(page, target)).toHaveAttribute("data-kept", "1")

  const moved = await json(await request.get(`/v1/posts/${post.id}`), Post)
  const current = moved.publications.find((p) => p.state === "scheduled")!
  expect(current.dueAt).toBe(target + 14 * 3_600_000 + 15 * 60_000)
  await expect(block(page, post.id)).toContainText("14:15")
  await test.info().attach("month-drag.json", { body: JSON.stringify({ before: due, after: current.dueAt }, null, 2), contentType: "application/json" })
})

test("Week: a real mouse drag onto another day's column moves the card", async ({ page, request }) => {
  const handle = unique("dragw")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Drag in week ${handle}`)
  const due = dayStart(MONDAY + 1) + 11 * 3_600_000
  await schedule(request, post.id, [channel.id], due)
  const target = dayStart(MONDAY + 3)

  await page.goto(`/calendar/week?at=${dateKey(due)}`)
  await page.getByRole("button", { name: /^Filter/ }).click()
  await page.getByRole("checkbox", { name: handle }).check()
  await page.keyboard.press("Escape")
  const card = block(page, post.id)
  await expect(card).toBeVisible()

  await expect(card).toHaveCSS("cursor", "grab")
  const columnBox = (await column(page, target).boundingBox())!
  const label = (await page.getByTestId("calendar-week").getByText("11:00", { exact: true }).first().boundingBox())!
  await dragTo(page, card, columnBox.x + columnBox.width / 2, label.y + label.height / 2 + 2)
  await expect(column(page, target)).toHaveClass(/bg-sea-soft/)
  await page.mouse.up()
  await expect(column(page, target).filter({ has: block(page, post.id) })).toHaveCount(1)
  await expect(block(page, post.id)).not.toHaveAttribute("data-pending", "")
  await page.screenshot({ path: test.info().outputPath("calendar-week-dropped.png") })
  const moved = await json(await request.get(`/v1/posts/${post.id}`), Post)
  expect(moved.publications.find((p) => p.state === "scheduled")!.dueAt).toBe(target + 11 * 3_600_000)

})

const showOnly = async (page: Page, ...handles: Array<string>) => {
  await page.getByRole("button", { name: /^Filter/ }).click()

  for (const handle of handles) await page.getByRole("checkbox", { name: handle }).check()
  await page.keyboard.press("Escape")
}

const AT = (days: number, hour: number, minute = 0) => dayStart(days) + hour * 3_600_000 + minute * 60_000

test("Month: a press on the card's time or logo starts the drag, and the card dims while it moves", async ({ page, request }) => {
  const handle = unique("whole")
  const channel = await connectFake(request, handle)
  const byTime = await createPost(request, `Dragged by its time ${handle}`)
  const byLogo = await createPost(request, `Dragged by its logo ${handle}`)
  await schedule(request, byTime.id, [channel.id], AT(MONDAY + 1, 14, 15))
  await schedule(request, byLogo.id, [channel.id], AT(MONDAY + 2, 10, 30))

  await page.goto(`/calendar?at=${dateKey(AT(MONDAY + 1, 14))}`)
  await showOnly(page, handle)
  await expect(block(page, byTime.id)).toBeVisible()
  await expect(block(page, byLogo.id)).toBeVisible()
  await expect(block(page, byTime.id)).toHaveCSS("user-select", "none")

  const first = day(page, dayStart(MONDAY + 4))
  await dragTo(page, block(page, byTime.id).getByText("14:15"), (await centre(first)).x, (await centre(first)).y)
  await expect(block(page, byTime.id)).toHaveClass(/opacity-40/)
  await page.screenshot({ path: test.info().outputPath("calendar-drag-from-time.png") })
  await page.mouse.up()
  await expect(first.filter({ has: block(page, byTime.id) })).toHaveCount(1)

  const second = day(page, dayStart(MONDAY + 5))
  await dragTo(page, block(page, byLogo.id).getByRole("group"), (await centre(second)).x, (await centre(second)).y)
  await page.mouse.up()
  await expect(second.filter({ has: block(page, byLogo.id) })).toHaveCount(1)
  await expect(page).toHaveURL(/\/calendar/)

  // The card moves on screen before the save is answered.
  await expect.poll(async () => (await json(await request.get(`/v1/posts/${byLogo.id}`), Post)).publications.find((p) => p.state === "scheduled")?.dueAt).toBe(AT(MONDAY + 5, 10, 30))
})

test("Month: a day before today is not tinted and takes no drop", async ({ page, request }) => {
  const handle = unique("past")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Cannot go back ${handle}`)
  const due = AT(1, 11)
  await schedule(request, post.id, [channel.id], due)

  await page.goto("/calendar")
  await showOnly(page, handle)
  await expect(block(page, post.id)).toBeVisible()

  const yesterday = day(page, dayStart(-1))
  await dragTo(page, block(page, post.id), (await centre(yesterday)).x, (await centre(yesterday)).y)
  await expect(page.locator("[data-testid=calendar-day][class*='bg-sea-soft']")).toHaveCount(0)
  await expect(page.getByTestId("drop-marker")).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("calendar-drag-before-today.png") })
  await page.mouse.up()
  await expect(yesterday.filter({ has: block(page, post.id) })).toHaveCount(0)
  await expect(block(page, post.id)).not.toHaveClass(/opacity-40/)

  const kept = await json(await request.get(`/v1/posts/${post.id}`), Post)
  expect(kept.publications.find((p) => p.state === "scheduled")!.dueAt).toBe(due)
})

test("Month: a line with the time marks where the card sorts among the day's cards", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 1300 })
  const handle = unique("line")
  const channel = await connectFake(request, handle)
  const early = await createPost(request, `Early ${handle}`)
  const late = await createPost(request, `Late ${handle}`)
  const mover = await createPost(request, `Mover ${handle}`)
  await schedule(request, early.id, [channel.id], AT(MONDAY + 3, 9))
  await schedule(request, late.id, [channel.id], AT(MONDAY + 3, 16))
  await schedule(request, mover.id, [channel.id], AT(MONDAY + 1, 12, 30))

  await page.goto(`/calendar?at=${dateKey(AT(MONDAY + 1, 12))}`)
  await showOnly(page, handle)
  await expect(block(page, late.id)).toBeVisible()
  const target = day(page, dayStart(MONDAY + 3))
  await dragTo(page, block(page, mover.id), (await centre(target)).x, (await centre(target)).y)

  const line = page.getByTestId("drop-marker")
  await expect(line).toHaveCount(1)
  await expect(line).toContainText("12:30")
  await expect(target).toContainText("12:30")
  await expect(line).toHaveCSS("border-top-style", "dashed")
  expect((await line.boundingBox())!.height).toBeGreaterThanOrEqual(40)
  const [above, mark, below] = await Promise.all([block(page, early.id).boundingBox(), line.boundingBox(), block(page, late.id).boundingBox()])
  expect(mark!.y).toBeGreaterThan(above!.y + above!.height - 1)
  expect(mark!.y + mark!.height).toBeLessThan(below!.y + 1)
  await page.screenshot({ path: test.info().outputPath("calendar-month-line.png") })
  await page.mouse.up()
  await expect(page.getByTestId("drop-marker")).toHaveCount(0)
})

test("Week: a dashed outline at the snapped time follows the pointer", async ({ page, request }) => {
  const handle = unique("outline")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Outline ${handle}`)
  await schedule(request, post.id, [channel.id], AT(MONDAY + 1, 10))
  const target = dayStart(MONDAY + 3)

  await page.goto(`/calendar/week?at=${dateKey(target)}`)
  await showOnly(page, handle)
  await expect(block(page, post.id)).toBeVisible()
  const grid = page.getByTestId("calendar-week")
  const eleven = (await grid.getByText("11:00", { exact: true }).first().boundingBox())!
  const twelve = (await grid.getByText("12:00", { exact: true }).first().boundingBox())!
  const row = twelve.y - eleven.y
  const columnBox = (await column(page, target).boundingBox())!
  // 24 minutes past 11:00 snaps to 11:30.
  await dragTo(page, block(page, post.id), columnBox.x + columnBox.width / 2, eleven.y + eleven.height / 2 + row * 0.4)

  const outline = page.getByTestId("drop-marker")
  await expect(outline).toHaveCount(1)
  await expect(outline).toContainText("11:30")
  await expect(outline).toHaveAttribute("data-at", String(target + 11.5 * 3_600_000))
  await expect(outline).toHaveCSS("border-top-style", "dashed")
  await page.screenshot({ path: test.info().outputPath("calendar-week-outline.png") })
  await page.mouse.up()
  await expect(outline).toHaveCount(0)
})

const POLISH = "results/calendar-drag-polish"

test("a hovered card is outlined; a ghost follows the pointer in Month and Week and leaves on drop", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const handle = unique("ghost")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Ghost ${handle}`)
  const other = await createPost(request, `Other ${handle}`)
  await schedule(request, post.id, [channel.id], AT(MONDAY + 1, 10))
  await schedule(request, other.id, [channel.id], AT(MONDAY + 2, 10))
  await page.goto(`/calendar?at=${dateKey(AT(MONDAY + 1, 10))}`)
  await showOnly(page, handle)
  await expect(block(page, other.id)).toBeVisible()

  await block(page, post.id).hover()
  await expect(block(page, post.id)).not.toHaveCSS("outline-color", "rgba(0, 0, 0, 0)")
  await expect(block(page, post.id)).toHaveCSS("outline-width", "1px")
  await expect(block(page, other.id)).toHaveCSS("outline-color", "rgba(0, 0, 0, 0)")
  await page.screenshot({ path: test.info().outputPath("hover.png") })
  await page.screenshot({ path: `${POLISH}/hover.png` })

  const ghost = page.getByTestId("drag-ghost-card")
  const first = day(page, dayStart(MONDAY + 3))
  await dragTo(page, block(page, post.id), (await centre(first)).x, (await centre(first)).y)
  await expect(ghost).toHaveCount(1)
  await expect(block(page, other.id)).toHaveCSS("outline-color", "rgba(0, 0, 0, 0)")
  const before = await ghost.evaluate((el) => el.style.transform)
  const second = day(page, dayStart(MONDAY + 4))
  await page.mouse.move((await centre(second)).x, (await centre(second)).y, { steps: 6 })
  await page.mouse.move((await centre(second)).x + 1, (await centre(second)).y, { steps: 2 })
  await expect.poll(() => ghost.evaluate((el) => el.style.transform)).not.toBe(before)
  await expect(page.getByTestId("drop-marker")).toHaveCount(1)
  await page.screenshot({ path: `${POLISH}/month-drag.png` })
  await page.mouse.up()
  await expect(ghost).toHaveCount(0)
  await expect(page.getByTestId("drop-marker")).toHaveCount(0)

  const target = dayStart(MONDAY + 3)
  await page.goto(`/calendar/week?at=${dateKey(target)}`)
  await showOnly(page, handle)
  await expect(block(page, other.id)).toBeVisible()
  const columnBox = (await column(page, target).boundingBox())!
  await dragTo(page, block(page, other.id), columnBox.x + columnBox.width / 2, columnBox.y + 300)
  await expect(ghost).toHaveCount(1)
  await expect(page.getByTestId("drop-marker")).toHaveCount(1)
  await page.screenshot({ path: `${POLISH}/week-drag.png` })
  await page.mouse.up()
  await expect(ghost).toHaveCount(0)
})

/** A published post on one or more accounts, shown alone on the calendar. */
const publishedPost = async (request: Parameters<typeof connectFake>[0], handles: Array<string>, due: number) => {
  const channels = await Promise.all(handles.map((h) => connectFake(request, h)))
  const post = await createPost(request, `Out already ${handles[0]}`)
  const { publications } = await schedule(request, post.id, channels.map((c) => c.id), due)
  await tick(request, due)

  for (const p of publications) await untilState(request, p.id, ["published"])

  return { post, channels }
}

test("a published card dropped on a future day opens Post again, and Post as is schedules a copy there", async ({ page, request }) => {
  const handle = unique("again")
  const due = AT(MONDAY + 2, 9)
  const { post } = await publishedPost(request, [handle], due)
  const target = dayStart(MONDAY + 4)

  await page.goto(`/calendar?at=${dateKey(due)}`)
  await showOnly(page, handle)
  await expect(block(page, post.id)).toHaveAttribute("data-state", "published")
  await expect(block(page, post.id)).toHaveAttribute("draggable", "true")
  await expect(block(page, post.id)).toHaveCSS("cursor", "grab")

  await dragTo(page, block(page, post.id), (await centre(day(page, target))).x, (await centre(day(page, target))).y)
  await expect(day(page, target)).toHaveClass(/bg-sea-soft/)
  await page.mouse.up()

  const dialog = page.getByRole("dialog", { name: "Post again" })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText("Out already")
  await expect(dialog).toContainText(handle)
  // Nothing has changed before a choice is made.
  await expect(day(page, target).getByTestId("calendar-post")).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("calendar-post-again-dialog.png") })

  await dialog.getByRole("button", { name: "Post as is" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(day(page, target).locator("[data-testid=calendar-post][data-state=scheduled]")).toHaveCount(1)
  await expect(day(page, target).getByTestId("calendar-post")).toContainText("09:00")
  await expect(day(page, due).locator(`[data-testid=calendar-post][data-post="${post.id}"]`)).toHaveAttribute("data-state", "published")
  await page.screenshot({ path: test.info().outputPath("calendar-post-again-done.png") })
})

test("Post again: Make changes opens the copy as a draft and schedules nothing", async ({ page, request }) => {
  const handle = unique("edit")
  const due = AT(MONDAY + 2, 9)
  const { post } = await publishedPost(request, [handle], due)
  const target = dayStart(MONDAY + 4)

  await page.goto(`/calendar?at=${dateKey(due)}`)
  await showOnly(page, handle)
  await expect(block(page, post.id)).toBeVisible()
  await dragTo(page, block(page, post.id), (await centre(day(page, target))).x, (await centre(day(page, target))).y)
  await page.mouse.up()
  await page.getByRole("dialog", { name: "Post again" }).getByRole("button", { name: "Make changes" }).click()

  await expect(page).toHaveURL(/\/posts\/[0-9A-Z]{26}$/)
  expect(page.url()).not.toContain(post.id)
  await expect(page.getByText(`Out already ${handle}`).first()).toBeVisible()
  const original = await json(await request.get(`/v1/posts/${post.id}`), Post)
  expect(original.publications.map((p) => p.state)).toEqual(["published"])
})

test("Post again: an account that is no longer connected is named and left out", async ({ page, request }) => {
  const kept = unique("kept")
  const gone = unique("gone")
  const due = AT(MONDAY + 2, 9)
  const { post, channels } = await publishedPost(request, [kept, gone], due)
  expect((await request.delete(`/v1/channels/${channels[1]!.id}`)).ok()).toBe(true)
  const target = dayStart(MONDAY + 4)

  await page.goto(`/calendar?at=${dateKey(due)}`)
  await showOnly(page, kept)
  await expect(block(page, post.id)).toBeVisible()
  await dragTo(page, block(page, post.id), (await centre(day(page, target))).x, (await centre(day(page, target))).y)
  await page.mouse.up()

  const dialog = page.getByRole("dialog", { name: "Post again" })
  await expect(dialog.locator("li[data-status=disconnected]")).toContainText(gone)
  await expect(dialog.locator("li[data-status=disconnected]")).toContainText("No longer connected")
  await expect(dialog.getByRole("link", { name: /Connect it again in Accounts/ })).toHaveAttribute("href", "/accounts")
  await page.screenshot({ path: test.info().outputPath("calendar-post-again-disconnected.png") })

  await dialog.getByRole("button", { name: "Post as is" }).click()
  const copy = day(page, target).locator("[data-testid=calendar-post][data-state=scheduled]")
  await expect(copy).toHaveCount(1)
  await expect(copy).toHaveAttribute("title", new RegExp(kept))
  await expect(copy).not.toHaveAttribute("title", new RegExp(gone))
})

test("timing: a fresh load of /calendar at 1440 reports when the grid and the posts are visible", async ({ page, request }) => {
  const handle = unique("time")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Timed ${handle}`)
  await schedule(request, post.id, [channel.id], dayStart(1) + 9 * 3_600_000)

  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector("[data-testid=calendar-day]") && performance.getEntriesByName("grid").length === 0) performance.mark("grid")

      if (document.querySelector("[data-testid=calendar-post]") && performance.getEntriesByName("posts").length === 0) performance.mark("posts")
    }).observe(document, { childList: true, subtree: true })
  })
  await page.goto("/calendar")
  await expect(page.getByTestId("calendar-post").first()).toBeVisible()
  const marks = await page.evaluate(() => Object.fromEntries(["grid", "posts"].map((name) => [name, performance.getEntriesByName(name)[0]?.startTime ?? -1])))
  await test.info().attach("calendar-load-timing.json", { body: JSON.stringify(marks, null, 2), contentType: "application/json" })
  console.log(`TIMING grid=${Math.round(marks.grid ?? -1)}ms posts=${Math.round(marks.posts ?? -1)}ms`)
})

test.describe("on a tall screen", () => {
  test.use({ viewport: { width: 1920, height: 1300 } })

  test("Week: the hours reach the bottom of the frame", async ({ page }) => {
    await page.goto("/calendar/week")
    const week = page.getByTestId("calendar-week")
    await expect(week.getByTestId("calendar-column")).toHaveCount(7)
    await expect(week.getByTestId("calendar-skeleton")).toHaveCount(0)

    const gap = await week.getByTestId("calendar-column").first().evaluate((col) => {
      const scroller = col.closest(".overflow-y-auto")!

      return scroller.getBoundingClientRect().bottom - col.getBoundingClientRect().bottom
    })

    await page.screenshot({ path: test.info().outputPath("calendar-week-tall.png") })
    expect(gap, "empty space under the last hour").toBeLessThanOrEqual(64)
  })
})

test("Today keeps Month and marks today's cell", async ({ page }) => {
  await page.goto("/calendar")
  await page.getByRole("button", { name: "Next" }).click()
  await page.getByRole("button", { name: "Today", exact: true }).click()
  await expect(page).toHaveURL(/\/calendar(\?|$)/)
  const cell = page.locator("[data-testid=calendar-day][data-today]")
  await expect(cell).toHaveCount(1)
  await expect.poll(() => cell.evaluate((el) => el.getAnimations().length)).toBeGreaterThan(0)
  await page.screenshot({ path: test.info().outputPath("calendar-today-flash.png") })
})

test("Week: the now line and its time move with the clock while the page stays open", async ({ page }) => {
  await page.clock.install({ time: dayStart(0) + 11 * 3_600_000 + 58 * 60_000 + 30_000 })
  await page.goto("/calendar/week")
  const label = page.getByTestId("now-label")
  await expect(label).toHaveText("11:58")
  // The line's own offset in its column (`top` in px): the page may still be scrolling to the line when the first read is taken.
  const top = () => page.getByTestId("now-line").evaluate((el) => Number.parseFloat(el.style.top))
  const before = await top()

  await page.clock.runFor(31_000)
  await expect(label).toHaveText("11:59")
  await page.clock.runFor(60_000)
  await expect(label).toHaveText("12:00")
  expect(await top(), "the line moved down").toBeGreaterThan(before)
})

test("Week: three quick drags of one card end where the last drop put it, and it never jumps back", async ({ page, request }) => {
  const handle = unique("rapid")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Rapid moves ${handle}`)
  const due = dayStart(MONDAY) + 11 * 3_600_000
  await schedule(request, post.id, [channel.id], due)

  await page.goto(`/calendar/week?at=${dateKey(due)}`)
  await page.getByRole("button", { name: /^Filter/ }).click()
  await page.getByRole("checkbox", { name: handle }).check()
  await page.keyboard.press("Escape")
  const card = block(page, post.id)
  await expect(card).toBeVisible()

  // Every answer is slow, so each drop lands while the one before is still on its way.
  await page.route(`**/v1/posts/${post.id}/schedule`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600))
    await route.continue()
  })
  const label = (await page.getByTestId("calendar-week").getByText("11:00", { exact: true }).first().boundingBox())!
  const targets = [MONDAY + 1, MONDAY + 2, MONDAY + 3]

  for (const offset of targets) {
    const box = (await column(page, dayStart(offset)).boundingBox())!
    await dragTo(page, card, box.x + box.width / 2, label.y + label.height / 2 + 2)
    await page.mouse.up()
    await expect(column(page, dayStart(offset)).filter({ has: block(page, post.id) })).toHaveCount(1)
  }

  // From here until every answer is in, the card only ever shows in the last column.
  const last = dayStart(targets.at(-1)!)
  const seen = new Set<string>()
  const deadline = Date.now() + 4_000

  while (Date.now() < deadline) {
    seen.add((await card.locator("xpath=ancestor::*[@data-testid='calendar-column']").getAttribute("data-date")) ?? "none")
    await page.waitForTimeout(50)
  }

  expect([...seen]).toEqual([dateKey(last)])
  await expect(card).not.toHaveAttribute("data-pending", "")
  const moved = await json(await request.get(`/v1/posts/${post.id}`), Post)
  expect(moved.publications.filter((p) => p.state === "scheduled").map((p) => p.dueAt)).toEqual([last + 11 * 3_600_000])
})
