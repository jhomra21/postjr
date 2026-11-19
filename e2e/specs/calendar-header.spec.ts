/**
 * Switching the calendar between Month and Week keeps its header still.
 *
 * Failure modes, listed before the checks were written:
 * - Month's longer facts line ("… · Times in America/Chicago · UTC−06:00") widens the title block, so the controls
 *   drop under it in Month and sit beside the title in Week: the switch and the grid jump on every change
 * - the controls stay on the title row only at one width and still drop at another common desktop width
 * - the fix squeezes the title so it wraps or runs under the controls
 */
import { expect, test } from "../support.ts"
import type { Page } from "../support.ts"

// A zone with a long name makes Month's facts line long enough to push the controls down.
test.use({ timezoneId: "America/Chicago" })

const views = (page: Page) => page.getByRole("navigation", { name: "View" })

const layout = async (page: Page) => {
  const title = (await page.getByRole("heading", { level: 1 }).boundingBox())!
  const view = (await views(page).boundingBox())!
  const header = (await page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) }).boundingBox())!

  return { titleTop: Math.round(title.y), titleHeight: Math.round(title.height), viewTop: Math.round(view.y), headerHeight: Math.round(header.height) }
}

for (const width of [1024, 1100, 1180, 1280, 1366, 1440]) {
  test(`at ${width}px the header does not move between Month and Week`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto("/calendar")
    await expect(page.getByTestId("zone").first()).toBeVisible()
    await expect(page.getByTestId("zone").first()).toHaveText("Chicago time")
    await expect(page.getByTestId("zone").first()).toHaveAttribute("title", /^America\/Chicago · UTC/)
    const month = await layout(page)
    await views(page).getByRole("link", { name: "Week" }).click()
    await expect(page).toHaveURL(/\/calendar\/week$/)
    const week = await layout(page)

    expect(week.titleTop, "the title does not move between views").toBe(month.titleTop)
    expect(week.viewTop, "the controls stay on the title's row").toBe(month.viewTop)
    // The controls sit on the title's row, and the title keeps one line.
    expect(month.viewTop).toBeLessThan(month.titleTop + month.titleHeight)
    expect(month.titleHeight).toBeLessThan(48)
  })
}
