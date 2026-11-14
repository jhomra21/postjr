/**
 * The composer's character counter is a control: its one line stays as it was, and hovering (a mouse) or tapping
 * it lists the limit of every network the post goes to.
 *
 * Failure modes guarded against:
 * - the list leaves out a network, or repeats one per account where the accounts are alike
 * - the list is not ordered tightest first, or an over-limit network does not say "over"
 * - accounts on one network with different room are folded into a single row, hiding the tighter one
 * - the list opens only by touch or only by hover, cannot be reached by keyboard, or does not say it is expanded
 * - on a phone the list falls outside the screen, or the trigger is under 44px
 * - the inline line changes, or a second element answers to the counter's test id
 * - a list a hover opened stays after the pointer leaves, or closes while the pointer crosses into it; a clicked list closes on leave
 */
import { fileURLToPath } from "node:url"
import type { Page } from "@playwright/test"
import { connectVia } from "../oauth.ts"
import { addAccounts, connectFake, expect, ownerState, settled, test, unique } from "../support.ts"

const shot = (page: Page, name: string) => page.screenshot({ path: fileURLToPath(new URL(`../results/limits/${name}.png`, import.meta.url)) })

const NETWORKS = ["x", "threads", "instagram", "tiktok"] as const

test("hovering or tapping the counter lists every network's limit, tightest first", async ({ page, request }) => {
  const run = unique("lim")
  const handles = NETWORKS.map((network) => `${network}-${run}`)

  for (const [index, network] of NETWORKS.entries()) await connectVia(request, network, handles[index]!)

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("A short note for every network")
  await addAccounts(page, ...handles)
  const trigger = page.getByTestId("limits-trigger")
  const list = page.getByRole("dialog", { name: "Character limits for every account" })
  await expect(page.getByTestId("counter")).toHaveCount(1)
  await expect(trigger).toHaveAttribute("aria-expanded", "false")

  // A mouse over the line opens the list; moving into the list keeps it, and leaving both closes it.
  await trigger.hover()
  await expect(list).toBeVisible()
  await list.hover()
  await page.waitForTimeout(300)
  await expect(list).toBeVisible()
  await page.mouse.move(5, 5)
  await expect(list).toBeHidden()
  await trigger.hover()
  await expect(list).toBeVisible()
  await page.mouse.move(5, 5)
  await expect(list).toBeHidden()

  // The click that follows a hover pins the list: leaving no longer closes it.
  await trigger.hover()
  await trigger.click()
  await page.mouse.move(5, 5)
  await page.waitForTimeout(300)
  await expect(list).toBeVisible()
  await trigger.hover()
  await expect(list).toBeVisible()
  await settled(list)
  const rows = list.getByTestId("limit-row")
  await expect(rows).toHaveCount(NETWORKS.length)
  expect(await rows.evaluateAll((els) => els.map((el) => el.getAttribute("data-network")))).toEqual(expect.arrayContaining([...NETWORKS]))
  await expect(rows.first()).toHaveAttribute("data-network", "x")
  await expect(rows.first()).toHaveText(/^X limit · \d+ left$/)
  await expect(list.getByText("Threads limit · ")).toBeVisible()
  await shot(page, "1440-open")
  await page.keyboard.press("Escape")
  await expect(list).toBeHidden()

  // The keyboard reaches it too.
  await trigger.focus()
  await page.keyboard.press("Enter")
  await expect(trigger).toHaveAttribute("aria-expanded", "true")
  await expect(list).toBeVisible()
  await page.keyboard.press("Escape")

  // Over X's limit, its row says so and still leads.
  await page.getByLabel("Text", { exact: true }).fill("x".repeat(285))
  await trigger.click()
  await expect(rows.first()).toHaveText(/^X limit · 5 over$/)
  await shot(page, "1440-over")
})

test("on a phone a tap opens the list inside the screen", async ({ browser, baseURL, request }) => {
  const handle = unique("lim-phone")
  const other = unique("lim-phone")
  await connectVia(request, "x", handle)
  await connectVia(request, "threads", other)
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: ownerState() })
  const page = await context.newPage()
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Seen on a phone")
  await addAccounts(page, handle, other)
  const trigger = page.getByTestId("limits-trigger")
  expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await trigger.tap()
  const list = page.getByRole("dialog", { name: "Character limits for every account" })
  await expect(list).toBeVisible()
  await settled(list)
  await expect(list.getByTestId("limit-row")).toHaveCount(2)
  const box = (await list.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  expect(box.y + box.height).toBeLessThanOrEqual(844)
  await shot(page, "390-open")
  await context.close()
})

test("accounts on one network with different room get a row each, with their handle", async ({ page, request }) => {
  const first = unique("lim-a")
  const second = unique("lim-b")
  await connectFake(request, first)
  await connectFake(request, second)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Shared words")
  await addAccounts(page, first, second)
  const list = page.getByRole("dialog", { name: "Character limits for every account" })
  await page.getByTestId("limits-trigger").click()
  await expect(list.getByTestId("limit-row")).toHaveCount(1)
  await page.keyboard.press("Escape")

  // Giving the second account its own, longer copy makes the two differ.
  await page.getByRole("button", { name: "Customize per account" }).click()
  await page.getByRole("menuitem", { name: new RegExp(second) }).click()
  await page.getByLabel(new RegExp(`^Text for .*${second}`)).first().fill("A longer copy that only the second account sends")
  await page.getByTestId("limits-trigger").click()
  const rows = list.getByTestId("limit-row")
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText(second)
  await expect(rows.last()).toContainText(first)
  await settled(list)
  await shot(page, "1440-accounts-differ")
})
