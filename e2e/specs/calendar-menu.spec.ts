/**
 * The account menu.
 *
 * Failure modes guarded against:
 * - the account menu opens exactly over the "Next scheduled post" card, with the same width and surface, so it reads as that card changing
 * - on desktop (expanded or the icon rail) it opens over the sidebar instead of beside it, or not level with the trigger
 * - Sign out sits outside the screen or under another element, so it cannot be tapped
 *
 * Screenshots: results/calendar-menu/.
 */
import { expect, type Locator, type Page } from "@playwright/test"
import { connectFake, openAccountMenu, ownerState, settled, test, unique } from "../support.ts"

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
  const context = await browser.newContext({ baseURL, storageState: ownerState(), viewport: { width: 390, height: 800 } })
  const page = await context.newPage()
  await page.goto("/agenda")
  await page.getByRole("button", { name: "Menu", exact: true }).click()
  await expect(page.getByRole("button", { name: "Account menu" })).toContainText("@")
  await page.screenshot({ path: `${SHOTS}/sheet-390-closed.png` })

  await checkMenu(page, "top")
  await page.screenshot({ path: `${SHOTS}/menu-390.png` })
  await context.close()
})
