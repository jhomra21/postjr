/**
 * The Board view of the Accounts page, where the old Canvas page went.
 *
 * Failure modes guarded against:
 * - the sidebar or the command palette still offers a Canvas page
 * - /canvas does not land on /accounts?view=board, or lands there with the List showing
 * - the List | Board choice is not in the URL: a reload loses it, or the wrong option is marked current
 * - the board leaves an account out, lists one twice in a column, or puts one that is in a group under Ungrouped
 * - groups are not in their saved order, or a group offered when composing carries no mark
 * - the list's groups editor and connect forms show on the board, or are missing from the list
 * - on a phone the columns scroll the page sideways instead of stacking
 */
import { connectFake, expect, ownerState, test, unique, type APIRequestContext } from "../support.ts"

const makeGroup = async (request: APIRequestContext, name: string, channelIds: Array<string>, publishTarget: boolean) => {
  const response = await request.post("/v1/groups", { data: { name, channelIds, publishTarget } })
  expect(response.ok(), await response.text()).toBe(true)
}

test("Canvas is gone from the sidebar and the palette; /canvas opens the board", async ({ page }) => {
  await page.goto("/canvas")
  await expect(page).toHaveURL(/\/accounts\?view=board$/)
  await expect(page.getByRole("heading", { name: "Accounts" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Board" })).toHaveAttribute("aria-current", "page")
  await expect(page.getByRole("link", { name: "List" })).not.toHaveAttribute("aria-current", "page")
  await expect(page.getByRole("link", { name: "Canvas" })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "New post" })).toHaveCount(1)

  await page.keyboard.press("Control+k")
  const dialog = page.getByRole("dialog", { name: "Command palette" })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole("option").first()).toBeVisible()
  await expect(dialog.getByRole("option").filter({ hasText: "Canvas" })).toHaveCount(0)
})

test("the board shows each group as a column, and accounts in no group under Ungrouped; the choice lives in the URL", async ({ page, request }) => {
  const [a, b, c] = [unique("brd-a"), unique("brd-b"), unique("brd-c")]
  const [first, second] = [await connectFake(request, a), await connectFake(request, b)]
  await connectFake(request, c)
  const [personal, work] = [unique("Personal"), unique("Work")]
  await makeGroup(request, personal, [first.id, second.id], true)
  await makeGroup(request, work, [second.id], false)

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/accounts")
  await expect(page.getByRole("link", { name: "List" })).toHaveAttribute("aria-current", "page")
  await expect(page.getByRole("region", { name: "Groups" })).toBeVisible()
  await expect(page.getByTestId("board")).toHaveCount(0)

  await page.getByRole("link", { name: "Board" }).click()
  await expect(page).toHaveURL(/\/accounts\?view=board$/)
  const board = page.getByRole("region", { name: "Board" })
  await expect(board).toBeVisible()
  await expect(page.getByRole("region", { name: "Groups" })).toHaveCount(0)
  await expect(page.getByLabel("New group name")).toHaveCount(0)

  const column = (name: string) => board.getByRole("region", { name, exact: true })
  const handles = (name: string) => column(name).getByTestId("board-account").evaluateAll((cards) => cards.map((card) => card.querySelector("p + p")?.textContent?.split(" · ")[0]))
  await expect.poll(() => handles(personal)).toEqual([a, b])
  await expect.poll(() => handles(work)).toEqual([b])
  await expect(column(personal).getByText("Offered")).toBeVisible()
  await expect(column(work).getByText("Offered")).toHaveCount(0)
  await expect(column("Ungrouped").getByTestId("board-account").filter({ hasText: c })).toHaveCount(1)
  await expect(column("Ungrouped").getByTestId("board-account").filter({ hasText: a })).toHaveCount(0)
  // Columns follow the groups' saved order.
  const names = await board.getByTestId("board-column").evaluateAll((columns) => columns.map((el) => el.getAttribute("aria-label")))
  expect(names.indexOf(personal)).toBeLessThan(names.indexOf(work))
  expect(names.at(-1)).toBe("Ungrouped")
  await page.screenshot({ path: test.info().outputPath("accounts-board.png"), fullPage: true })

  // The URL carries the view through a reload; List brings the editor and the forms back.
  await page.reload()
  await expect(board).toBeVisible()
  await expect(page.getByRole("link", { name: "Board" })).toHaveAttribute("aria-current", "page")
  await page.getByRole("link", { name: "List" }).click()
  await expect(page).toHaveURL(/\/accounts$/)
  await expect(page.getByRole("region", { name: "Groups" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Create group" })).toBeVisible()
  await expect(board).toHaveCount(0)

  // A group offered when composing is still one choice there.
  await page.goto("/compose")
  await page.getByRole("button", { name: "Account or group" }).click()
  await expect(page.getByRole("checkbox", { name: `Group: ${personal}` })).toBeVisible()
})

test("on a phone the board's columns stack", async ({ browser, baseURL, request }) => {
  const [a, b] = [unique("brd-pa"), unique("brd-pb")]
  const [first, second] = [await connectFake(request, a), await connectFake(request, b)]
  const [one, two] = [unique("One"), unique("Two")]
  await makeGroup(request, one, [first.id], true)
  await makeGroup(request, two, [second.id], false)
  const context = await browser.newContext({ baseURL, storageState: ownerState(), viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  await page.goto("/accounts?view=board")
  const board = page.getByRole("region", { name: "Board" })
  await expect(board).toBeVisible()
  await expect(page.getByRole("link", { name: "List" })).toBeVisible()
  const [x, y] = [await board.getByRole("region", { name: one, exact: true }).boundingBox(), await board.getByRole("region", { name: two, exact: true }).boundingBox()]
  expect(x!.x).toBe(y!.x)
  expect(y!.y).toBeGreaterThan(x!.y + x!.height - 1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath("accounts-board-phone.png"), fullPage: true })
  await context.close()
})
