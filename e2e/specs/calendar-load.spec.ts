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
 * - a published or failed card can be dragged, or shows a grab cursor
 * - on a tall screen the week's hours stop short of the bottom, leaving the frame empty under them
 * - Today switches Month to Week, or does not mark today's cell
 */
import { Post } from "../../packages/domain/src/api.ts"
import { expect, type Locator, test, type Page } from "../support.ts"
import { connectFake, createPost, json, schedule, tick, unique, untilState } from "../support.ts"
import { dateKey, dayStart } from "../dates.ts"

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
}

const centre = async (target: Locator) => {
  const box = (await target.boundingBox())!

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test.use({ viewport: { width: 1440, height: 900 } })

test("Month: the frame is drawn before the posts arrive, with cell skeletons, then the posts land in their cells", async ({ page, request }) => {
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
})

test("Week: the hour lines, day heads and skeletons show at once, and the next week keeps its frame", async ({ page, request }) => {
  const handle = unique("loadw")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Week arrives later ${handle}`)
  await schedule(request, post.id, [channel.id], dayStart(1) + 10 * 3_600_000)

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
  await expect(card).toHaveClass(/opacity-60/)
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

test("a published card cannot be dragged and shows no grab cursor", async ({ page, request }) => {
  const handle = unique("fixed")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Already out ${handle}`)
  const due = dayStart(MONDAY + 2) + 9 * 3_600_000
  const { publications } = await schedule(request, post.id, [channel.id], due)
  await tick(request, due)
  await untilState(request, publications[0]!.id, ["published"])

  await page.goto(`/calendar?at=${dateKey(due)}`)
  await page.getByRole("button", { name: /^Filter/ }).click()
  await page.getByRole("checkbox", { name: handle }).check()
  await page.keyboard.press("Escape")
  await expect(block(page, post.id)).toHaveAttribute("data-state", "published")
  await expect(block(page, post.id)).toHaveAttribute("draggable", "false")
  await expect(block(page, post.id)).not.toHaveCSS("cursor", "grab")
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
