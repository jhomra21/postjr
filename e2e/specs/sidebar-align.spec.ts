/**
 * The sidebar's icons line up, expanded and as the icon rail, and toggling moves none of them.
 *
 * Failure modes guarded against:
 * - an icon (mark, toggle, New post, search, a page, an account picture, Connect, the account menu) is off the column's shared centre line
 * - collapsing moves an icon sideways or up and down, or the account menu leaves the bottom
 * - the toggle leaves the mark's right side or its height in either state, hides behind the mark, or vanishes on hover
 * - the mark, a page title, or the composer's Save draft and Drafts start at different heights, or the icon rail leaves the page much farther from its icons than they are from the window's edge
 */
import { connectFake, expect, test, unique } from "../support.ts"

/** The toggle is outside the column (it sits beside its edge), so it is looked up from the body. */
const TOGGLE: [name: string, selector: string] = ["toggle", "body button[aria-label='Toggle sidebar'] svg"]

const ICONS: Array<[name: string, selector: string]> = [
  ["mark", ":scope > div:first-child > svg"],
  ["new post", "a[href='/compose'] svg"],
  ["search", "button[aria-label='Search'] svg"],
  ["calendar", "nav a[href='/calendar'] svg"],
  ["settings", "nav a[href='/settings'] svg"],
  ["accounts fold", "button[aria-controls=sidebar-accounts] svg"],
  ["account", "[data-testid=sidebar-account] > span > span:first-child"],
  ["connect", "[data-testid=sidebar-connect] svg"],
  ["menu", "button[aria-label='Account menu'] > span:first-child"],
]

// A workspace of its own, with a few accounts as a person has: the shared one holds dozens, so its sidebar overflows and scrolls.
test("every sidebar icon sits on one centre line, and collapsing moves none of them", async ({ request, page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })

  // Four accounts: past three the list folds behind "Accounts · 4", whose chevron is measured too; it is opened, as the owner had it.
  for (const label of ["align-a", "align-b", "align-c", "align-d"]) await connectFake(request, unique(label))
  await page.goto("/calendar")
  await expect(page.getByRole("button", { name: "Account menu" })).toContainText("@")
  await page.locator("aside[data-state] button[aria-controls=sidebar-accounts]").click()
  await expect(page.getByTestId("sidebar-account")).toHaveCount(4)
  await expect(page.getByTestId("next-departure")).toBeVisible()

  const measure = () =>
    page.evaluate((icons) => Object.fromEntries(icons.map(([name, selector]) => {
      const el = selector.startsWith("body ") ? document.querySelector(selector.slice(5))! : document.querySelector("aside[data-state]")!.querySelector(selector)!
      const box = el.getBoundingClientRect()
      let opacity = 1

      for (let at: Element | null = el; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity)

      return [name, { cx: box.x + box.width / 2, cy: box.y + box.height / 2, bottom: innerHeight - box.bottom, w: box.width, opacity }]
    })), [...ICONS, TOGGLE])

  const open = await measure()

  // Every icon shares the rail's centre line, 24px from the edge; the toggle sits to the mark's right, level with it.
  for (const [name, at] of Object.entries(open)) if (name !== "toggle") expect(Math.abs(at.cx - 24), `${name} centre ${at.cx}`).toBeLessThanOrEqual(1)
  expect(open.toggle!.cx).toBeGreaterThan(150)
  expect(Math.abs(open.toggle!.cy - open.mark!.cy), "the toggle is level with the mark").toBeLessThanOrEqual(1)

  await page.getByRole("button", { name: "Toggle sidebar" }).click()
  await expect(page.locator("aside[data-state]")).toHaveAttribute("data-state", "collapsed")
  await page.mouse.move(700, 450)
  await page.waitForTimeout(500)
  const rail = await measure()

  for (const [name, at] of Object.entries(rail)) {
    expect(at.w * at.opacity, `${name} is drawn`).toBeGreaterThan(0)
    expect(Math.abs(at.cx - 24), `${name} centre in the rail ${at.cx}`).toBeLessThanOrEqual(1)

    if (name !== "toggle") expect(Math.abs(at.cy - open[name]!.cy), `${name} moved up or down`).toBeLessThanOrEqual(1)
  }

  // The mark starts with the page title, and beside the rail the page starts 8px past it (the icons' own buttons end 8px inside it).
  const title = (await page.getByRole("heading", { level: 1 }).boundingBox())!
  expect(Math.abs(rail.mark!.cy - rail.mark!.w / 2 - title.y), "the mark starts with the title").toBeLessThanOrEqual(1)
  await expect.poll(async () => (await page.getByRole("heading", { level: 1 }).boundingBox())!.x, { message: "the page starts close to the rail" }).toBeLessThanOrEqual(56.5)
  await page.screenshot({ path: test.info().outputPath("rail-gap.png"), clip: { x: 0, y: 0, width: 360, height: 220 } })

  // In the rail the toggle stands under the mark, clear of it and of New post.
  expect(rail.toggle!.cy - 12, "the toggle overlaps the mark").toBeGreaterThanOrEqual(rail.mark!.cy + 13)
  expect(rail.toggle!.cy + 12, "the toggle overlaps New post").toBeLessThanOrEqual(rail["new post"]!.cy - 17)
  expect(Math.abs(rail.menu!.bottom - open.menu!.bottom)).toBeLessThanOrEqual(1)

  // Hovering the header hides neither the mark nor the toggle.
  await page.getByRole("button", { name: "Toggle sidebar" }).hover()
  const hovered = await measure()
  expect([hovered.mark!.opacity, hovered.toggle!.opacity]).toEqual([1, 1])
  await page.screenshot({ path: test.info().outputPath("rail.png"), clip: { x: 0, y: 0, width: 260, height: 900 } })
})

// The owner's screenshot: in the composer, the logo, Save draft and Drafts each started at a different height from "New post".
test("the logo, the page title and the composer's Save draft and Drafts share one top", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const top = async (locator: ReturnType<typeof page.locator>) => (await locator.boundingBox())!.y
  const mark = page.locator("aside[data-state] > div:first-child > svg")
  const title = page.locator("h1:visible").first()

  for (const path of ["/calendar", "/agenda", "/settings"]) {
    await page.goto(path)
    await expect(title).toBeVisible()
    expect(Math.abs((await top(mark)) - (await top(title))), `${path}: the logo starts with the title`).toBeLessThanOrEqual(1)
  }

  await page.goto("/compose")
  await expect(title).toHaveText("New post")
  // A new workspace opens with the rail open; the button stands in the corner once it is closed.
  await page.getByRole("button", { name: "Hide drafts" }).click()
  const titleTop = await top(title)
  expect(Math.abs((await top(mark)) - titleTop), "the logo starts with New post").toBeLessThanOrEqual(1)
  expect(Math.abs((await top(page.getByRole("button", { name: "Save draft" }))) - titleTop), "Save draft starts with New post").toBeLessThanOrEqual(1)
  expect(Math.abs((await top(page.getByRole("button", { name: "Show drafts" }))) - titleTop), "Drafts starts with New post").toBeLessThanOrEqual(1)
  await page.screenshot({ path: test.info().outputPath("compose-top.png"), clip: { x: 0, y: 0, width: 1440, height: 120 } })
})
