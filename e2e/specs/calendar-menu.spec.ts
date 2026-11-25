/**
 * The account menu, the phone's day strip and the view menu's Today entry.
 *
 * Failure modes guarded against:
 * - the account menu opens exactly over the "Next scheduled post" card, with the same width and surface, so it reads as that card changing
 * - on desktop (expanded or the icon rail) it opens over the sidebar instead of beside it, or not level with the trigger
 * - Sign out sits outside the screen or under another element, so it cannot be tapped
 * - a phone's day in the week strip does nothing except when it has posts, or is not marked as the chosen one
 * - tapping the chosen day again leaves the list stuck on one day
 * - Today in the phone's view menu changes nothing (it is already the current period), leaves the menu open, or leaves another week or month on screen
 * - Today on desktop leaves another week on screen
 *
 * Screenshots: results/calendar-menu/.
 */
import { expect, type Locator, type Page } from "@playwright/test"
import { connectFake, createPost, openAccountMenu, workspaceState, schedule, settled, test, unique } from "../support.ts"
import { dateKey, dayStart, local } from "../dates.ts"

const SHOTS = "results/calendar-menu"

const box = async (locator: Locator) => (await locator.boundingBox())!

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** Whether the element at the centre of `target` is `target` itself, so a tap lands on it. */
const tappable = (target: Locator) =>
  target.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)

    return hit !== null && el.contains(hit) && r.top >= 0 && r.bottom <= window.innerHeight
  })

const checkMenu = async (page: Page, side: "right" | "top") => {
  const trigger = page.getByRole("button", { name: "Account menu" })
  const panel = page.getByRole("dialog", { name: "Account" })
  const card = page.getByTestId("next-departure")
  await openAccountMenu(page)
  await expect(panel).toBeVisible()
  await settled(panel)

  const [p, t] = [await box(panel), await box(trigger)]
  await expect(panel.getByText("@")).toBeVisible()
  await expect(panel.getByRole("link", { name: "Settings" })).toBeVisible()
  await expect(panel.getByRole("button", { name: "Sign out" })).toBeVisible()
  expect(await tappable(panel.getByRole("button", { name: "Sign out" }))).toBe(true)

  if (side === "right") {
    expect(p.x).toBeGreaterThanOrEqual(t.x + t.width)
    expect(Math.abs(p.y + p.height - (t.y + t.height))).toBeLessThan(3)

    if (await card.isVisible()) expect(overlaps(p, await box(card))).toBe(false)
  } else {
    expect(p.y + p.height).toBeLessThanOrEqual(t.y)
    // A raised menu: its own border and shadow, and not the card's box.
    const surface = await panel.evaluate((el) => ({ shadow: getComputedStyle(el).boxShadow, border: getComputedStyle(el).borderTopWidth }))
    expect(surface.shadow).not.toBe("none")
    expect(surface.border).toBe("1px")
    const c = await box(card)
    expect(Math.abs(p.y - c.y) + Math.abs(p.height - c.height)).toBeGreaterThan(8)
  }

  return panel
}

test("the account menu opens beside the desktop sidebar, expanded and as the rail", async ({ page, request }) => {
  await connectFake(request, unique("menu-desktop"))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/agenda")
  await expect(page.getByRole("button", { name: "Account menu" })).toContainText("@")

  await checkMenu(page, "right")
  await page.screenshot({ path: `${SHOTS}/menu-1440.png` })
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog", { name: "Account" })).toBeHidden()

  await page.getByRole("button", { name: "Toggle sidebar" }).click()
  await expect(page.locator("aside[data-state]")).toHaveAttribute("data-state", "collapsed")
  await checkMenu(page, "right")
  await page.screenshot({ path: `${SHOTS}/menu-1440-rail.png` })
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Toggle sidebar" }).click()
})

test("the account menu in the phone's sheet is a raised menu above the trigger, not the next-post card", async ({ browser, baseURL, request }) => {
  await connectFake(request, unique("menu-phone"))
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 390, height: 800 } })
  const page = await context.newPage()
  await page.goto("/agenda")
  await page.getByRole("button", { name: "Menu", exact: true }).click()
  await expect(page.getByRole("button", { name: "Account menu" })).toContainText("@")
  await page.screenshot({ path: `${SHOTS}/sheet-390-closed.png` })

  await checkMenu(page, "top")
  await page.screenshot({ path: `${SHOTS}/menu-390.png` })
  await context.close()
})

/** The Monday of the week holding `ms`, plus `n` days, as a 10:00 local time. */
const weekday = (ms: number, n: number) => {
  const d = new Date(ms)
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7) + n)

  return local(`${dateKey(monday.getTime())}T10:00`)
}

test("on a phone each day in the week strip picks that day, and picking it again shows the week", async ({ browser, baseURL, request }) => {
  const handle = unique("strip")
  const channel = await connectFake(request, handle)
  const anchor = dayStart(45)
  const [tuesday, thursday] = [weekday(anchor, 1), weekday(anchor, 3)]
  const [a, b] = await Promise.all([createPost(request, `Tuesday ${handle}`), createPost(request, `Thursday ${handle}`)])
  await Promise.all([schedule(request, a.id, [channel.id], tuesday), schedule(request, b.id, [channel.id], thursday)])

  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 390, height: 800 } })
  const page = await context.newPage()
  await page.goto(`/calendar/week?at=${dateKey(anchor)}`)
  const strip = page.getByTestId("calendar-days")
  const day = (name: RegExp) => strip.getByRole("button", { name })
  const list = page.getByTestId("calendar-list")
  const post = (name: string) => list.getByRole("link", { name, exact: true })
  await expect(post(`Tuesday ${handle}`)).toBeVisible()
  await expect(post(`Thursday ${handle}`)).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/strip-390-week.png` })

  await day(/^Thu /).click()
  await expect(day(/^Thu /)).toHaveAttribute("aria-pressed", "true")
  await expect(day(/^Tue /)).toHaveAttribute("aria-pressed", "false")
  await expect(post(`Thursday ${handle}`)).toBeVisible()
  await expect(post(`Tuesday ${handle}`)).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/strip-390-thursday.png` })

  // A day without posts is still a day: it says so instead of doing nothing.
  await day(/^Wed /).click()
  await expect(day(/^Wed /)).toHaveAttribute("aria-pressed", "true")
  await expect(list.getByText("Nothing scheduled.")).toBeVisible()
  await expect(post(`Thursday ${handle}`)).toHaveCount(0)

  await day(/^Wed /).click()
  await expect(day(/^Wed /)).toHaveAttribute("aria-pressed", "false")
  await expect(post(`Tuesday ${handle}`)).toBeVisible()
  await expect(post(`Thursday ${handle}`)).toBeVisible()
  await context.close()
})

const thisMonth = new Date().toLocaleString("en-US", { month: "long", year: "numeric" })
const thisMonthShort = new Date().toLocaleString("en-US", { month: "short", year: "numeric" })

test("Today in the phone's view menu returns to this week with today picked, and to this month", async ({ browser, baseURL, request }) => {
  await connectFake(request, unique("today-phone"))
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 390, height: 800 } })
  const page = await context.newPage()
  const todayEntry = page.getByRole("button", { name: "Today", exact: true })

  await page.goto(`/calendar/week?at=${dateKey(dayStart(45))}`)
  await page.getByRole("button", { name: "View: Week" }).click()
  await todayEntry.click()
  await expect(todayEntry).toBeHidden()
  await expect(page).not.toHaveURL(/at=/)
  const todayDate = String(new Date().getDate())
  await expect(page.getByTestId("calendar-days").getByRole("button", { pressed: true })).toContainText(todayDate)
  await page.screenshot({ path: `${SHOTS}/today-390-week.png` })

  // Already in the current week: the entry still answers, by picking today again.
  await page.getByTestId("calendar-days").getByRole("button", { pressed: true }).click()
  await page.getByRole("button", { name: "View: Week" }).click()
  await todayEntry.click()
  await expect(page.getByTestId("calendar-days").getByRole("button", { pressed: true })).toContainText(todayDate)

  await page.goto(`/calendar?at=${dateKey(dayStart(70))}`)
  await expect(page.getByRole("heading", { name: thisMonthShort })).toHaveCount(0)
  await page.getByRole("button", { name: "View: Month" }).click()
  await todayEntry.click()
  await expect(todayEntry).toBeHidden()
  await expect(page).not.toHaveURL(/at=/)
  const heading = page.getByRole("heading", { name: thisMonthShort })
  await expect(heading).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/today-390-month.png` })

  // The title is whole (nothing cut by its own width) and ends before the first control.
  expect(await heading.evaluate((el) => el.scrollWidth <= el.clientWidth), "the month is not cut off").toBe(true)
  const titleBox = await box(heading)
  const controls = [page.getByRole("button", { name: /^View:/ }), page.getByRole("button", { name: "Filter", exact: true })]

  for (const control of controls) expect(overlaps(titleBox, await box(control)), "the title does not run under a control").toBe(false)

  // A week over a new year says days alone, and still fits.
  await page.goto("/calendar/week?at=2026-12-30")
  const range = page.getByRole("heading", { name: "Dec 28 – Jan 3" })
  await expect(range).toBeVisible()
  expect(await range.evaluate((el) => el.scrollWidth <= el.clientWidth), "the week is not cut off").toBe(true)

  for (const control of controls) expect(overlaps(await box(range), await box(control)), "the controls are not under the week").toBe(false)

  await page.screenshot({ path: `${SHOTS}/week-390-new-year.png` })
  await context.close()
})

test("Today on desktop leaves another week and another month for the current one", async ({ page, request }) => {
  await connectFake(request, unique("today-desktop"))
  await page.setViewportSize({ width: 1440, height: 900 })
  const today = page.getByRole("button", { name: "Today", exact: true })

  await page.goto(`/calendar/week?at=${dateKey(dayStart(45))}`)
  await today.click()
  await expect(page).not.toHaveURL(/at=/)
  await page.screenshot({ path: `${SHOTS}/today-1440-week.png` })

  await page.goto(`/calendar?at=${dateKey(dayStart(70))}`)
  await today.click()
  await expect(page).not.toHaveURL(/at=/)
  await expect(page.getByRole("heading", { name: thisMonth })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/today-1440-month.png` })
})

test("on a wide screen Month and Week both spell the month out, and the longest week title still fits", async ({ browser }) => {
  // Failure modes guarded against:
  // - Month says "November 2026" while Week says "Nov 23 – 29", so switching views changes how the month is written
  // - a week over a new year, spelled out, is cut off or runs under the controls at the narrowest desktop width
  for (const width of [768, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, storageState: workspaceState() })
    const page = await context.newPage()
    await page.goto("/calendar/week?at=2026-11-25")
    await expect(page.getByRole("heading", { level: 1, name: "November 23 – 29" })).toBeVisible()
    await page.goto("/calendar/month?at=2026-11-25")
    await expect(page.getByRole("heading", { level: 1, name: "November 2026" })).toBeVisible()

    await page.goto("/calendar/week?at=2026-12-30")
    const range = page.getByRole("heading", { level: 1, name: /^December 28.*January 3/ })
    await expect(range).toBeVisible()
    expect(await range.evaluate((el) => el.scrollWidth <= el.clientWidth), "the week is not cut off").toBe(true)
    expect(overlaps(await box(range), await box(page.getByRole("button", { name: "Previous" }))), "the controls are not under the week").toBe(false)
    await page.screenshot({ path: `${SHOTS}/week-${width}-new-year.png` })
    await context.close()
  }
})
