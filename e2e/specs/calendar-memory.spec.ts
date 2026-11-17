/**
 * What the Calendar remembers: the Filter choice, and that the drag hint was seen.
 *
 * Failure modes, listed before the checks were written:
 * - the filter resets when the view changes (Month, Week, Agenda and back) or on reload, so the person narrows it again each time
 * - a saved filter that names a disconnected account counts toward the badge or hides every post
 * - unreadable or tampered storage breaks the page instead of reading as "no filter"
 * - Clear filter is not saved, so the old choice returns on the next load
 * - the drag hint shows on an empty calendar, shows again on every visit, or shows on a phone where nothing can be dragged
 * - the hint is never shown, because it waits for something that never happens
 */
import { connectFake, createPost, designShot, expect, freshUser, workspaceState, schedule, settled, test, unique } from "../support.ts"
import type { Page } from "../support.ts"
import { HOUR, dayStart } from "../dates.ts"

const FILTER_KEY = "j-post.calendar-filter"
const HINT_KEY = "j-post.drag-hint-seen"

const block = (page: Page, postId: string) => page.locator(`[data-testid=calendar-post][data-post="${postId}"]`)
const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key)
const hint = (page: Page) => page.getByRole("status").filter({ hasText: "Drag a post to move it" })
const views = (page: Page) => page.getByRole("navigation", { name: "View" })

test("the Filter choice holds across Month, Week and Agenda and a reload, drops accounts that are gone, and reads bad storage as no filter", async ({ page, request }) => {
  const [a, b] = [unique("mem-a"), unique("mem-b")]
  const [chA, chB] = await Promise.all([connectFake(request, a), connectFake(request, b)])
  const [one, two] = await Promise.all([createPost(request, `Memory one ${a}`), createPost(request, `Memory two ${a}`)])
  await schedule(request, one.id, [chA.id], dayStart(1) + 10 * HOUR)
  await schedule(request, two.id, [chB.id], dayStart(1) + 11 * HOUR)

  await page.setViewportSize({ width: 1280, height: 1100 })
  await page.goto("/calendar")
  const count = page.getByTestId("filter-count")
  await expect(count).toHaveCount(0)
  await page.getByRole("button", { name: /^Filter/ }).click()
  await page.getByRole("checkbox", { name: a }).check()
  await page.keyboard.press("Escape")
  await expect(count).toHaveText("1")
  await expect(block(page, one.id)).toBeVisible()
  await expect(block(page, two.id)).toHaveCount(0)

  // Week, then Agenda and back through the sidebar: the choice is still on.
  await views(page).getByRole("link", { name: "Week" }).click()
  await expect(page).toHaveURL(/\/calendar\/week$/)
  await expect(count).toHaveText("1")
  // The Agenda is a page in the sidebar, not one of the calendar's views.
  await expect(views(page).getByRole("link", { name: "Agenda" })).toHaveCount(0)
  // The sidebar link's name carries its attention count ("Agenda 3 need attention") when other posts have failed.
  await page.getByRole("link", { name: /^Agenda\b/ }).first().click()
  await expect(page).toHaveURL(/\/agenda$/)
  await expect(page.getByRole("navigation", { name: "View" })).toHaveCount(0)
  await page.getByRole("link", { name: "Calendar", exact: true }).first().click()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(count).toHaveText("1")
  await expect(block(page, one.id)).toBeVisible()
  await expect(block(page, two.id)).toHaveCount(0)
  await designShot(page, "calendar-memory", "calendar-filter-kept.png")

  await page.reload()
  await expect(count).toHaveText("1")
  await expect(block(page, one.id)).toBeVisible()
  await expect(block(page, two.id)).toHaveCount(0)
  expect(JSON.parse((await stored(page, FILTER_KEY))!)).toEqual({ channels: [chA.id], states: [] })

  // Clear is saved too: the next load starts open.
  await page.getByRole("button", { name: /^Filter/ }).click()
  await page.getByRole("button", { name: "Clear filter" }).click()
  await page.keyboard.press("Escape")
  await expect(count).toHaveCount(0)
  await page.reload()
  await expect(count).toHaveCount(0)
  // Other tests' posts may crowd tomorrow's cell, so look at the choices, not the blocks.
  await page.getByRole("button", { name: /^Filter/ }).click()
  await expect(page.getByRole("checkbox", { name: a })).not.toBeChecked()
  await page.keyboard.press("Escape")

  // An account that was disconnected, and a state name nobody knows, are left out; a real account and state stay.
  await page.evaluate(([k, ids]) => localStorage.setItem(k!, JSON.stringify({ channels: ids, states: ["bogus", "failed"] })), [FILTER_KEY, ["01GONEGONEGONEGONEGONEGONE", chA.id]] as const)
  await page.reload()
  await expect(count).toHaveText("2")
  await page.getByRole("button", { name: /^Filter/ }).click()
  await expect(page.getByRole("checkbox", { name: a })).toBeChecked()
  await expect(page.getByRole("checkbox", { name: "Failed", exact: true })).toBeChecked()
  await page.keyboard.press("Escape")
  await page.evaluate((k) => localStorage.setItem(k, "{not json"), FILTER_KEY)
  await page.reload()
  await expect(page.getByRole("button", { name: /^Filter/ })).toBeVisible()
  await expect(count).toHaveCount(0)
})

test("the drag hint shows once, when the first draggable block shows, and not on a phone", async ({ browser, baseURL, request }) => {
  const { context, request: mine, page } = await freshUser(browser, baseURL!)
  await page.goto("/calendar")
  await expect(page.getByTestId("calendar-month")).toBeVisible()
  await expect(hint(page)).toHaveCount(0)
  expect(await stored(page, HINT_KEY)).toBeNull()

  const handle = unique("hint")
  const channel = await connectFake(mine, handle)
  const post = await createPost(mine, `Drag me ${handle}`)
  await schedule(mine, post.id, [channel.id], dayStart(1) + 10 * HOUR)
  // The open calendar learns of the post from a live event, so the hint may already be up; a reload here would race it.
  await expect(block(page, post.id)).toBeVisible()
  await expect(hint(page)).toBeVisible()
  await settled(hint(page))
  await designShot(page, "calendar-memory", "drag-hint.png")
  expect(await stored(page, HINT_KEY)).toBe("1")

  await page.getByRole("button", { name: "Dismiss" }).click()
  await expect(hint(page)).toHaveCount(0)
  await page.reload()
  await expect(block(page, post.id)).toBeVisible()
  await expect(hint(page)).toHaveCount(0)
  await context.close()

  // A phone lists the days and drags nothing: no hint, and nothing remembered.
  const phone = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  const small = await phone.newPage()
  const own = unique("hint-phone")
  const ownChannel = await connectFake(request, own)
  const ownPost = await createPost(request, `Not draggable here ${own}`)
  await schedule(request, ownPost.id, [ownChannel.id], dayStart(1) + 10 * HOUR)
  await small.goto("/calendar")
  await expect(small.getByTestId("calendar-list")).toBeVisible()
  await expect(block(small, ownPost.id)).toBeVisible()
  await expect(hint(small)).toHaveCount(0)
  expect(await stored(small, HINT_KEY)).toBeNull()
  await phone.close()
})
