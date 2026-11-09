/**
 * Agenda page keys: J and K between rows, X to choose, Enter to open (round 2, phase 5).
 *
 * Failure modes, listed before the checks were written:
 * - J or K skips a row, wraps past an end, or starts from the wrong row after the mouse put focus inside one
 * - the focus ring is not drawn on the row that holds focus
 * - X ticks a draft outside Select mode, or does nothing inside it, or leaves the bulk bar out of step with the ticks
 * - Enter opens a post when a button or link inside the row has focus, so the "…" menu cannot be opened from the keyboard
 * - a key fires with Ctrl held, from an open dialog, or from an open menu
 * - "/" is swallowed on a page that has no search, so the browser's quick find (Firefox) or a typed slash is lost
 * - the new keys break N, which still opens Compose
 */
import { fileURLToPath } from "node:url"
import { connectFake, createPost, expect, schedule, test, unique } from "../support.ts"
import type { Page } from "../support.ts"

const HOUR = 3_600_000

const dayStart = (days: number) => {
  const d = new Date()

  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime()
}

const SHOTS = new URL("../../docs/design/round-2/built/agenda-keys/", import.meta.url)
const shot = (page: Page, name: string) => page.screenshot({ path: fileURLToPath(new URL(name, SHOTS)) })

/** Where the focus is among the page's rows, -1 when it is on none. */
const at = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement

    return active ? [...document.querySelectorAll("main [data-row]")].indexOf(active) : -1
  })

const total = (page: Page) => page.evaluate(() => document.querySelectorAll("main [data-row]").length)

test("J and K move the focus ring between rows and stop at the ends, Enter opens the focused row, and a button inside it keeps Enter", async ({ page, request }) => {
  const handle = unique("keys")
  const channel = await connectFake(request, handle)
  const [one, two] = await Promise.all([createPost(request, `Keys one ${handle}`), createPost(request, `Keys two ${handle}`)])
  await schedule(request, one.id, [channel.id], dayStart(1) + 9 * HOUR)
  await schedule(request, two.id, [channel.id], dayStart(1) + 10 * HOUR)

  await page.goto("/agenda")
  const row = (id: string) => page.locator(`[data-testid=agenda-row][data-post="${id}"]`)
  await expect(row(two.id)).toBeVisible()
  await row(one.id).focus()
  const start = await at(page)
  expect(start).toBeGreaterThanOrEqual(0)

  await page.keyboard.press("j")
  expect(await at(page)).toBe(start + 1)
  await expect(row(two.id)).toBeFocused()
  await shot(page, "agenda-focus-ring.png")
  await page.keyboard.press("k")
  await expect(row(one.id)).toBeFocused()
  // The mouse can leave focus on something inside a row; the keys go on from that row.
  await row(two.id).getByRole("link").first().focus()
  await page.keyboard.press("k")
  await expect(row(one.id)).toBeFocused()

  // Neither end wraps.
  await page.locator("main [data-row]").first().focus()
  await page.keyboard.press("k")
  expect(await at(page)).toBe(0)
  await page.locator("main [data-row]").last().focus()
  await page.keyboard.press("j")
  expect(await at(page)).toBe((await total(page)) - 1)

  // Ctrl+J is the browser's, and a dialog keeps its keys.
  await row(one.id).focus()
  await page.keyboard.press("Control+j")
  await expect(row(one.id)).toBeFocused()

  // Enter on the "…" button opens its menu and stays on the page.
  await row(one.id).getByRole("button", { name: /^Actions for/ }).focus()
  await page.keyboard.press("Enter")
  const menu = page.getByRole("menu", { name: /^Actions for/ })
  await expect(menu.getByRole("menuitem", { name: "Open" })).toBeFocused()
  await page.keyboard.press("j")
  await expect(menu.getByRole("menuitem", { name: "Open" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog", { name: "Move to" })
  await expect(dialog).toBeVisible()
  await page.keyboard.press("j")
  await page.keyboard.press("k")
  await expect(dialog.getByLabel("New time")).toBeVisible()
  expect(await at(page)).toBe(-1)
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(/\/agenda$/)

  // Enter on the row itself opens its post.
  await row(one.id).focus()
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(new RegExp(`/posts/${one.id}$`))
})

test("X chooses the focused draft only in Select mode, and N still opens Compose; / is left alone where there is no search", async ({ page, request }) => {
  const marker = unique("keys-draft")
  const [first, second] = await Promise.all([createPost(request, `Key draft 1 ${marker}`), createPost(request, `Key draft 2 ${marker}`)])
  await page.goto("/agenda")
  const list = page.getByRole("region", { name: "Drafts" })
  const draft = (n: number) => list.getByTestId("draft").filter({ hasText: `Key draft ${n} ${marker}` })
  const bar = page.getByRole("toolbar", { name: "Selected drafts" })
  await expect(draft(1)).toBeVisible()

  // Outside Select mode a draft has no checkbox, so X does nothing.
  await draft(1).focus()
  await page.keyboard.press("x")
  await expect(list.getByRole("checkbox")).toHaveCount(0)
  await expect(bar).toHaveCount(0)

  await list.getByRole("button", { name: "Select" }).click()
  await draft(1).focus()
  await page.keyboard.press("x")
  await expect(draft(1).getByRole("checkbox")).toBeChecked()
  await expect(bar).toContainText("1 selected")
  await draft(2).focus()
  await page.keyboard.press("x")
  await expect(bar).toContainText("2 selected")
  await shot(page, "agenda-keys-selected.png")
  await page.keyboard.press("x")
  await expect(bar).toContainText("1 selected")
  await draft(1).focus()
  await page.keyboard.press("x")
  await expect(bar).toHaveCount(0)

  // K reaches back from a draft: drafts are rows in the aside, after the days. Other drafts may sit between, so only the step is checked.
  await draft(1).focus()
  const one = await at(page)
  await draft(2).focus()
  const two = await at(page)
  await (one > two ? draft(1) : draft(2)).focus()
  await page.keyboard.press("k")
  expect(await at(page)).toBe(Math.max(one, two) - 1)

  // The page has no search: "/" is not used (the page does not cancel it), and J is (the page does).
  await page.evaluate(() => {
    const instrumented: Window & { cancelled?: Record<string, boolean> } = window
    instrumented.cancelled = {}
    const cancelled = instrumented.cancelled
    addEventListener("keydown", (e: KeyboardEvent) => void (cancelled[e.key] = e.defaultPrevented))
  })
  await page.keyboard.press("/")
  await page.keyboard.press("j")

  expect(await page.evaluate(() => {
    const instrumented: Window & { cancelled?: Record<string, boolean> } = window

    return instrumented.cancelled
  })).toEqual({ "/": false, j: true })

  await page.keyboard.press("n")
  await expect(page).toHaveURL(/\/compose$/)
  expect((await request.get(`/v1/posts/${first.id}`)).ok() && (await request.get(`/v1/posts/${second.id}`)).ok()).toBe(true)
})
