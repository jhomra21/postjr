/**
 * The sidebar's icons line up, expanded and as the icon rail, and toggling moves none of them.
 *
 * Failure modes guarded against:
 * - an icon (mark, toggle, New post, search, a page, an account picture, Connect, the account menu) is off the column's shared centre line
 * - collapsing moves an icon sideways or up and down, or the account menu leaves the bottom
 * - the toggle hides behind the mark in the rail, or the mark and the toggle vanish on hover
 */
import { connectFake, expect, test, unique } from "../support.ts"

const ICONS: Array<[name: string, selector: string]> = [
  ["mark", ":scope > div:first-child > svg"],
  ["toggle", "button[aria-label='Toggle sidebar'] svg"],
  ["new post", "a[href='/compose'] svg"],
  ["search", "button[aria-label='Search'] svg"],
  ["calendar", "nav a[href='/calendar'] svg"],
  ["settings", "nav a[href='/settings'] svg"],
  ["account", "[data-testid=sidebar-account] > span > span:first-child"],
  ["connect", "[data-testid=sidebar-connect] svg"],
  ["menu", "button[aria-label='Account menu'] > span:first-child"],
]

test("every sidebar icon sits on one centre line, and collapsing moves none of them", async ({ page, request }) => {
  await connectFake(request, unique("align"))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/calendar")
  await expect(page.getByRole("button", { name: "Account menu" })).toContainText("@")
  // The shared workspace has more accounts than the sidebar lists at once: open the fold, as the owner had it.
  const fold = page.locator("aside[data-state] button[aria-controls=sidebar-accounts]")

  if (await fold.count()) await fold.click()

  const measure = () =>
    page.evaluate((icons) => Object.fromEntries(icons.map(([name, selector]) => {
      const el = document.querySelector("aside[data-state]")!.querySelector(selector)!
      const box = el.getBoundingClientRect()
      let opacity = 1

      for (let at: Element | null = el; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity)

      return [name, { cx: box.x + box.width / 2, cy: box.y + box.height / 2, bottom: innerHeight - box.bottom, w: box.width, opacity }]
    })), ICONS)

  const open = await measure()

  // The toggle sits at the row's right while open; everything else shares the rail's centre line, 24px from the edge.
  for (const [name, at] of Object.entries(open)) if (name !== "toggle") expect(Math.abs(at.cx - 24), `${name} centre ${at.cx}`).toBeLessThanOrEqual(1)

  await page.getByRole("button", { name: "Toggle sidebar" }).click()
  await expect(page.locator("aside[data-state]")).toHaveAttribute("data-state", "collapsed")
  await page.mouse.move(700, 450)
  await page.waitForTimeout(500)
  const rail = await measure()

  for (const [name, at] of Object.entries(rail)) {
    expect(Math.abs(at.cx - 24), `${name} centre in the rail ${at.cx}`).toBeLessThanOrEqual(1)
    expect(at.w * at.opacity, `${name} is drawn`).toBeGreaterThan(0)

    if (name !== "toggle") expect(Math.abs(at.cy - open[name]!.cy), `${name} moved up or down`).toBeLessThanOrEqual(1)
  }

  expect(rail.toggle!.cy, "the toggle stands under the mark").toBeGreaterThan(rail.mark!.cy + 20)
  expect(rail.toggle!.cy).toBeLessThan(rail["new post"]!.cy)
  expect(Math.abs(rail.menu!.bottom - open.menu!.bottom)).toBeLessThanOrEqual(1)

  // Hovering the header hides neither the mark nor the toggle.
  await page.getByRole("button", { name: "Toggle sidebar" }).hover()
  const hovered = await measure()
  expect([hovered.mark!.opacity, hovered.toggle!.opacity]).toEqual([1, 1])
  await page.screenshot({ path: test.info().outputPath("rail.png"), clip: { x: 0, y: 0, width: 260, height: 900 } })
})
