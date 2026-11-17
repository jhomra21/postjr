/**
 * The Accounts page header and its "Add an account" list.
 *
 * Failure modes guarded against:
 * - the sidebar or the command palette still offers a Canvas page, or /canvas does not land on Accounts
 * - the List | Board switch is still drawn, or ?view=board shows anything but the list
 * - "New group" is missing from the header, comes after "Add account", or is still repeated in the Groups card
 * - the account count is not in the header before "New group" and level with it, or "Add an account" still has a visible heading
 * - Groups sits in the side column above "Add an account" instead of under the account list
 * - a network row with help text (X, TikTok) wraps its Connect button under the text, shrinks or wraps its label, or sits off the right edge
 * - the Connect button is not level with the network name, at the side column's 360px or on a phone
 * - a popover with more rows than the screen has room for runs past its edge and cannot scroll
 */
import { connectFake, expect, workspaceState, settled, test, unique, type APIRequestContext, type Page } from "../support.ts"
import { connectVia } from "../oauth.ts"

const makeGroup = async (request: APIRequestContext, name: string, channelIds: Array<string>, publishTarget: boolean) => {
  const response = await request.post("/v1/groups", { data: { name, channelIds, publishTarget } })
  expect(response.ok(), await response.text()).toBe(true)
}

test("Canvas is gone from the sidebar and the palette; /canvas opens Accounts with no view switch", async ({ page }) => {
  await page.goto("/canvas")
  await expect(page).toHaveURL(/\/accounts$/)
  await expect(page.getByRole("heading", { name: "Accounts" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Board" })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "List" })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Canvas" })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "New post" })).toHaveCount(1)

  await page.keyboard.press("Control+k")
  const dialog = page.getByRole("dialog", { name: "Command palette" })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole("option").first()).toBeVisible()
  await expect(dialog.getByRole("option").filter({ hasText: "Canvas" })).toHaveCount(0)
})

test("the header has New group, then Add account; ?view=board shows the list; Groups sits under the accounts with no second New group", async ({ page, request }) => {
  const handle = unique("hdr-a")
  const channel = await connectFake(request, handle)
  await makeGroup(request, unique("Under"), [channel.id], true)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/accounts?view=board")
  await expect(page.getByRole("region", { name: "Groups" })).toBeVisible()
  await expect(page.getByTestId("channel").filter({ hasText: handle })).toBeVisible()

  const [accounts, groups, addable] = await Promise.all([
    page.getByTestId("channel").last().boundingBox(),
    page.getByRole("region", { name: "Groups" }).boundingBox(),
    page.getByRole("region", { name: "Add an account" }).boundingBox(),
  ])

  expect(Math.abs(groups!.x - accounts!.x)).toBeLessThanOrEqual(1)
  expect(groups!.y).toBeGreaterThan(accounts!.y)
  expect(addable!.x).toBeGreaterThan(groups!.x + groups!.width)

  const newGroup = page.getByRole("button", { name: "New group" })
  await expect(newGroup).toHaveCount(1)
  await expect(page.getByRole("region", { name: "Groups" }).getByRole("button", { name: "New group" })).toHaveCount(0)
  const [group, add] = [await newGroup.boundingBox(), await page.getByRole("button", { name: "Add account" }).boundingBox()]
  expect(group!.x + group!.width).toBeLessThanOrEqual(add!.x)
  expect(Math.abs(group!.y - add!.y)).toBeLessThanOrEqual(1)
  const count = page.getByTestId("account-count").filter({ visible: true })
  await expect(count).toHaveText(/^\d+ accounts?$/)
  const counter = (await count.boundingBox())!
  expect(counter.x + counter.width).toBeLessThanOrEqual(group!.x)
  expect(Math.abs(counter.y + counter.height / 2 - (group!.y + group!.height / 2))).toBeLessThanOrEqual(1)
  await expect(page.getByRole("heading", { name: "Add an account" })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("accounts-header.png"), fullPage: true })

  const name = unique("Header")
  await newGroup.click()
  await page.getByLabel("New group name").fill(name)
  await page.getByRole("button", { name: "Create group" }).click()
  await expect(page.getByTestId("group").filter({ has: page.getByRole("heading", { name }) })).toBeVisible()
})

/** Every row of "Add an account" keeps its button at the row's right edge, level with the name, on one line. */
const expectConnectButtonsAtRight = async (page: Page) => {
  const rows = page.getByTestId("addable")
  const count = await rows.count()
  expect(count).toBeGreaterThan(3)
  let edge: number | undefined

  for (let i = 0; i < count; i++) {
    const row = rows.nth(i)
    const [box, button, name] = [await row.boundingBox(), await row.getByRole("button").boundingBox(), await row.locator(".t-task").boundingBox()]
    expect(button!.height, `row ${i} button wrapped its label`).toBeLessThanOrEqual(44)
    expect(Math.abs(button!.y + button!.height / 2 - (name!.y + name!.height / 2)), `row ${i} button is not level with its name`).toBeLessThanOrEqual(1)
    expect(box!.x + box!.width - (button!.x + button!.width), `row ${i} button is off the right edge`).toBeLessThanOrEqual(24)
    edge ??= button!.x + button!.width
    expect(Math.abs(button!.x + button!.width - edge), `row ${i} button is not aligned with the others`).toBeLessThanOrEqual(1)
  }

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
}

/** The whole title, New group and Add account sit on the top row, at every width. */
const expectHeaderOnOneRow = async (page: Page) => {
  const title = page.getByRole("heading", { name: "Accounts" })

  const middles = await Promise.all([title, page.getByRole("button", { name: "New group" }), page.getByRole("button", { name: "Add account" })].map(async (l) => {
    const box = (await l.boundingBox())!

    return box.y + box.height / 2
  }))

  expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth), "the title is cut off").toBe(true)
  expect(Math.max(...middles) - Math.min(...middles), "the title and the header buttons are on different rows").toBeLessThanOrEqual(8)
}

for (const [label, width, height] of [["side column at 1440", 1440, 900], ["phone", 390, 844]] as const) {
  test(`${label}: a network row with help text keeps its Connect button at the right, level with the name`, async ({ browser, baseURL, request }) => {
    await connectVia(request, "x", unique("hint-x"))
    await connectVia(request, "tiktok", unique("hint-tt"))
    const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width, height } })
    const page = await context.newPage()
    await page.goto("/accounts")
    await expect(page.getByTestId("account-hint").first()).toBeVisible()
    await expectConnectButtonsAtRight(page)
    await expectHeaderOnOneRow(page)
    await expect(page.getByTestId("account-count").filter({ visible: true })).toHaveText(/^\d+ accounts?$/)
    await page.getByRole("region", { name: "Add an account" }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: test.info().outputPath(`add-account-${width}.png`), fullPage: true })
    await context.close()
  })
}

test("at 375 the whole title and both header buttons share the top row", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 375, height: 740 } })
  const page = await context.newPage()
  await page.goto("/accounts")
  await expect(page.getByRole("heading", { name: "Accounts" })).toBeVisible()
  await expectHeaderOnOneRow(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath("accounts-header-375.png") })
  await context.close()
})

test("a members popover taller than the screen stays inside it and scrolls to its last row", async ({ browser, baseURL, request }) => {
  const channels = await Promise.all(Array.from({ length: 14 }, (_, i) => connectFake(request, unique(`brd-m${i}`))))
  const name = unique("Many")
  await makeGroup(request, name, [channels[0]!.id], false)
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 390, height: 600 } })
  const page = await context.newPage()
  await page.goto("/accounts")
  await page.locator("li").filter({ hasText: name }).getByRole("button", { name: `Manage group ${name}` }).click()
  const popover = page.getByRole("dialog", { name: `Manage group ${name}` })
  await expect(popover).toBeVisible()
  await settled(popover)
  const box = (await popover.boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(600)
  expect(await popover.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  const last = popover.getByRole("checkbox").last()
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport()
  await page.screenshot({ path: "results/round3-compose/members-popover-390.png" })
  await context.close()
})
