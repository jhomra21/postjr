/**
 * Month and Week share a frame, weekday header and an animated segmented switch.
 *
 * Failure modes guarded against:
 * - changing views temporarily empties the grid or shows loading skeletons over already-loaded posts
 * - the weekday header moves or is replaced between views
 * - the indicator stops under a different tab than the selected view
 * - M/W shortcuts stop navigating to their matching calendar view
 * - reduced motion still starts a transition or animates the indicator
 */
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { connectFake, createPost, expect, fake, schedule, test, unique } from "../support.ts"
import { dateKey } from "../dates.ts"

test.use({ video: "on" })

test.afterEach(async ({ request }) => fake(request, "ok"))

test("Month and Week switch in one steady calendar frame", async ({ page, request }) => {
  const handle = unique("switch")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Calendar switch ${handle}`)
  const due = Date.now() + 60 * 60_000

  await schedule(request, post.id, [channel.id], due)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`/calendar?at=${dateKey(due)}`)
  const header = page.getByTestId("calendar-weekday-header")
  const month = page.getByTestId("calendar-month")
  const switcher = page.getByTestId("calendar-view-switch")
  const indicator = page.getByTestId("calendar-view-indicator")
  const calendarPost = page.getByTestId("calendar-post").filter({ hasText: `Calendar switch ${handle}` })
  const artifacts = join(process.env.TEMP ?? ".", "cal-views")
  await mkdir(artifacts, { recursive: true })
  await expect(month).toBeVisible()
  await expect(page.locator("[data-testid=calendar-day]")).not.toHaveCount(0)
  await expect(calendarPost).toBeVisible()
  await expect(page.getByTestId("calendar-skeleton")).toHaveCount(0)
  await page.screenshot({ path: join(artifacts, "month.png") })
  await page.screenshot({ path: join(artifacts, "tabs.png"), clip: await switcher.boundingBox() ?? undefined })

  const headerPosition = await header.boundingBox()
  expect(headerPosition).not.toBeNull()
  await page.evaluate(() => {
    const seen: string[] = []

    const record = (node: Node) => {
      if (!(node instanceof Element)) return

      const frame = document.querySelector('[data-testid="calendar-frame"]')

      if (!frame || (!frame.contains(node) && !frame.contains(node.parentElement))) return

      if (node.matches('[data-testid="calendar-skeleton"]')) seen.push("skeleton")

      if (node.querySelector('[data-testid="calendar-skeleton"]')) seen.push("skeleton")

      document.documentElement.dataset.calendarSkeletons = JSON.stringify(seen)
    }

    const observer = new MutationObserver((records) => {
      for (const mutation of records) for (const node of mutation.addedNodes) record(node)

      const frame = document.querySelector('[data-testid="calendar-frame"]')
      const month = frame?.querySelector('[data-testid="calendar-month"]')
      const week = frame?.querySelector('[data-testid="calendar-week"]')

      if (frame && !month && !week) seen.push("empty grid")

      if (month && month.querySelectorAll('[data-testid="calendar-day"]').length === 0) seen.push("empty month")

      if (week && week.querySelectorAll('[data-testid="calendar-column"]').length !== 7) seen.push("empty week")

      document.documentElement.dataset.calendarSkeletons = JSON.stringify(seen)
    })

    observer.observe(document.documentElement, { childList: true, subtree: true })
  })

  const weekTab = page.getByRole("link", { name: "Week" })
  await weekTab.click()
  await expect(page).toHaveURL(/\/calendar\/week/)
  await expect(page.getByTestId("calendar-week")).toBeVisible()
  await expect(page.locator("[data-testid=calendar-column]")).toHaveCount(7)
  await expect(page.getByTestId("calendar-skeleton")).toHaveCount(0)
  await expect(calendarPost).toBeVisible()
  await page.waitForTimeout(300)
  const weekHeaderPosition = await header.boundingBox()
  expect(weekHeaderPosition).not.toBeNull()
  expect(weekHeaderPosition!.x).toBe(headerPosition!.x)
  expect(weekHeaderPosition!.y).toBe(headerPosition!.y)
  expect(weekHeaderPosition!.width).toBe(headerPosition!.width)
  expect(weekHeaderPosition!.height).toBe(headerPosition!.height)
  await page.screenshot({ path: join(artifacts, "week.png") })

  const indicatorBounds = await indicator.boundingBox()
  const activeTabBounds = await weekTab.boundingBox()
  expect(indicatorBounds).not.toBeNull()
  expect(activeTabBounds).not.toBeNull()
  expect(Math.abs(indicatorBounds!.x + indicatorBounds!.width / 2 - (activeTabBounds!.x + activeTabBounds!.width / 2))).toBeLessThanOrEqual(1)

  await page.keyboard.press("m")
  await expect(page).toHaveURL(/\/calendar(?:\?.*)?$/)
  await expect(month).toBeVisible()
  await page.waitForTimeout(300)
  await page.keyboard.press("w")
  await expect(page).toHaveURL(/\/calendar\/week/)
  await expect(page.getByTestId("calendar-week")).toBeVisible()
  await page.waitForTimeout(300)
  await page.keyboard.press("m")
  await expect(page).toHaveURL(/\/calendar(?:\?.*)?$/)
  expect(await page.evaluate(() => JSON.parse(document.documentElement.dataset.calendarSkeletons ?? "[]"))).toEqual([])

  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    document.documentElement.dataset.viewTransitions = "0"
    const start = document.startViewTransition.bind(document)

    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      value: (...args: Parameters<Document["startViewTransition"]>) => {
        document.documentElement.dataset.viewTransitions = String(Number(document.documentElement.dataset.viewTransitions) + 1)

        return start(...args)
      },
    })
  })
  await weekTab.click()
  await expect(page).toHaveURL(/\/calendar\/week/)
  await expect(page.getByTestId("calendar-week")).toBeVisible()
  expect(await indicator.evaluate((element) => getComputedStyle(element).transitionProperty)).toBe("none")
  expect(await page.evaluate(() => document.documentElement.dataset.viewTransitions)).toBe("0")
})
