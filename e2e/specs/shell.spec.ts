/**
 * The shell: the icon-rail sidebar and the command palette (apps/web/src/shell.ts, components/Sidebar.tsx, components/CommandPalette.tsx).
 *
 * Failure modes, listed before the checks were written:
 * - Ctrl+K does nothing, opens the browser's own search, or opens the palette on top of another dialog (Disconnect)
 * - the palette opens without focus in its input, so typing goes to the page behind
 * - the input is not a combobox over a listbox, or the highlighted option is not announced (no aria-activedescendant / aria-selected)
 * - the filter keeps non-matches, drops a match, or lets scattered letters in a post's text match everything
 * - arrow keys stop at the ends instead of wrapping, or Enter runs the first row rather than the highlighted one
 * - Enter with no match navigates anyway, or closes the palette
 * - a queued close event from the last close shuts the palette that Ctrl+K just reopened (the Dialog ignores close events while shown)
 * - Ctrl+K right after Escape or Enter is read as "close" because the open state lagged the closed dialog
 * - Escape does not close, or focus does not return to what opened the palette (the Search button, or the link that had focus for Ctrl+K)
 * - "New post" does not reach /compose, or a post's row opens the wrong post
 * - the collapse button and Ctrl+B disagree, the rail loses the pages' names (links lose their accessible names), or its tooltips do not show
 * - the collapsed choice is forgotten on reload, or a reload after expanding comes back collapsed
 * - on a phone the sidebar shows a collapse button, the Menu sheet does not close on navigation, or the palette overflows the screen
 */
import type { Page } from "@playwright/test"
import { connectFake, createPost, expect, later, openAccountMenu, workspaceState, schedule, test, unique } from "../support.ts"

const palette = (page: Page) => {
  const dialog = page.getByRole("dialog", { name: "Command palette" })

  return {
    dialog,
    input: dialog.getByRole("combobox", { name: /Search commands/ }),
    options: dialog.getByRole("option"),
    selected: dialog.getByRole("option", { selected: true }),
  }
}

test("Ctrl+K opens the palette: filter, arrows, Enter go to a page, a post or New post; Escape returns focus", async ({ page, request }) => {
  const handle = unique("shell")
  const channel = await connectFake(request, handle)
  const text = `Palette target ${unique("post")}`
  const post = await createPost(request, text)
  await schedule(request, post.id, [channel.id], later())
  await page.goto("/history")
  const { dialog, input, options, selected } = palette(page)
  // The shortcut is listening once the shell has mounted.
  await expect(page.getByRole("button", { name: "Search" })).toBeVisible()
  await expect(dialog).toBeHidden()

  // Ctrl+K from a focused link; the palette takes focus and Escape gives it back.
  const calendarLink = page.getByRole("link", { name: "Calendar", exact: true })
  await calendarLink.focus()
  await page.keyboard.press("Control+k")
  await expect(dialog).toBeVisible()
  await expect(input).toBeFocused()
  await expect(page.getByRole("listbox", { name: "Results" })).toBeVisible()
  await expect(input).toHaveAttribute("aria-expanded", "true")
  await expect(selected).toHaveCount(1)
  await expect(selected).toHaveText("Calendar")
  await page.screenshot({ path: test.info().outputPath("palette-open.png") })
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await expect(calendarLink).toBeFocused()

  // The sidebar's Search row opens it too, and Ctrl+K closes it again.
  const search = page.getByRole("button", { name: "Search" })
  await search.click()
  await expect(input).toBeFocused()
  await page.keyboard.press("Control+k")
  await expect(dialog).toBeHidden()
  await expect(search).toBeFocused()

  // Arrows move the highlight, announced through aria-activedescendant, and wrap at both ends.
  await search.click()
  const active = async () => (await input.getAttribute("aria-activedescendant")) ?? ""
  const first = await active()
  expect(first).not.toBe("")
  await expect(page.locator(`[id="${first}"]`)).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("ArrowDown")
  await expect(selected).toContainText("Agenda")
  expect(await active()).not.toBe(first)
  await page.keyboard.press("ArrowUp")
  await expect(selected).toHaveText("Calendar")
  await page.keyboard.press("ArrowUp")
  await expect(selected).toHaveText("Sign out")
  await page.keyboard.press("ArrowDown")
  await expect(selected).toHaveText("Calendar")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/agenda$/)
  await expect(dialog).toBeHidden()

  // Letters in order find a page; Enter opens the highlighted one.
  await page.keyboard.press("Control+k")
  await input.fill("sett")
  await expect(selected).toHaveText("Settings")
  await input.fill("hst")
  await expect(options).toHaveCount(1)
  await expect(selected).toHaveText("History")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/history$/)

  // A post is found by its text, and its row opens that post.
  await page.keyboard.press("Control+k")
  await input.fill(text)
  await expect(options).toHaveCount(1)
  await expect(selected).toContainText(text)
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(new RegExp(`/posts/${post.id}$`))

  // An account is listed by handle and opens Accounts.
  await page.keyboard.press("Control+k")
  await input.fill(handle)
  await expect(selected).toContainText(handle)
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/accounts$/)

  // No match: nothing runs, the palette stays, and the status says so.
  await page.keyboard.press("Control+k")
  await input.fill("zzzqqq")
  await expect(options).toHaveCount(0)
  await expect(dialog.getByRole("status")).toHaveText("No matches")
  await expect(input).not.toHaveAttribute("aria-activedescendant")
  await page.keyboard.press("Enter")
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/\/accounts$/)
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()

  // New post, by typing and by a click on its row.
  await page.keyboard.press("Control+k")
  await input.fill("new post")
  await expect(selected).toHaveText("New post")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/compose$/)
  await page.keyboard.press("Control+k")
  await palette(page).dialog.getByRole("option", { name: "Settings", exact: true }).click()
  await expect(page).toHaveURL(/\/settings$/)
})

test("Ctrl+K leaves an open confirmation alone", async ({ page, request }) => {
  const handle = unique("shell-dialog")
  await connectFake(request, handle)
  await page.goto("/accounts")
  const row = page.getByTestId("channel").filter({ hasText: handle })
  await row.getByRole("button", { name: `More actions for ${handle}` }).click()
  await row.getByRole("button", { name: "Disconnect" }).click()
  const confirm = page.getByRole("alertdialog")
  await expect(confirm).toBeVisible()
  await page.keyboard.press("Control+k")
  await expect(palette(page).dialog).toBeHidden()
  await expect(confirm).toBeVisible()
})

test("the sidebar collapses to an icon rail that survives a reload; Ctrl+B and the button agree", async ({ page, request }) => {
  const handle = unique("rail")
  await connectFake(request, handle)
  await page.goto("/agenda")
  const sidebar = page.locator("aside[data-state]")
  const toggle = page.getByRole("button", { name: "Toggle sidebar" })
  const width = async () => (await sidebar.boundingBox())?.width ?? 0
  await expect(sidebar).toHaveAttribute("data-state", "expanded")
  await expect(page.getByRole("button", { name: "Account menu" })).toContainText("@")
  expect(await width()).toBeGreaterThan(200)
  await page.screenshot({ path: test.info().outputPath("shell-expanded.png") })

  await toggle.click()
  await expect(sidebar).toHaveAttribute("data-state", "collapsed")
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  await expect.poll(width).toBeLessThan(60)

  // Names survive as accessible names while only icons show.
  for (const name of ["New post", "Calendar", "Agenda", "History", "Settings"]) await expect(sidebar.getByRole("link", { name })).toBeVisible()
  await expect(sidebar.getByText("Next scheduled post")).toBeHidden()

  // The button moved under the pointer when the rail closed, so its own tip may be open too.
  const tip = page.getByRole("tooltip", { name: /^(History|Calendar)$/ })
  await sidebar.getByRole("link", { name: "History" }).hover()
  await expect(tip).toHaveText("History")
  await page.screenshot({ path: test.info().outputPath("shell-collapsed.png") })
  await page.mouse.move(600, 400)
  await expect(tip).toBeHidden()
  await sidebar.getByRole("link", { name: "Calendar", exact: true }).focus()
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Tab")
  await expect(tip).toHaveText("Calendar")

  await page.reload()
  await expect(sidebar).toHaveAttribute("data-state", "collapsed")
  expect(await width()).toBeLessThan(60)

  // The rail still navigates, and Ctrl+B expands it; that choice survives a reload too.
  await sidebar.getByRole("link", { name: "History" }).click()
  await expect(page).toHaveURL(/\/history$/)
  await expect(sidebar).toHaveAttribute("data-state", "collapsed")
  await page.keyboard.press("Control+b")
  await expect(sidebar).toHaveAttribute("data-state", "expanded")
  await page.reload()
  await expect(sidebar).toHaveAttribute("data-state", "expanded")
  await page.keyboard.press("Control+b")
  await expect(sidebar).toHaveAttribute("data-state", "collapsed")
  // The palette's action does the same thing.
  await page.keyboard.press("Control+k")
  await palette(page).input.fill("toggle")
  await expect(palette(page).selected).toContainText("Toggle sidebar")
  await page.keyboard.press("Enter")
  await expect(sidebar).toHaveAttribute("data-state", "expanded")

  // The account menu keeps Sign out; Escape closes it.
  await openAccountMenu(page)
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("button", { name: "Sign out" })).toBeHidden()
})

test("on a phone the sidebar is a sheet without a collapse button, and the palette fits the screen", async ({ browser, baseURL, request }) => {
  const handle = unique("shell-phone")
  await connectFake(request, handle)
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 390, height: 800 } })
  const page = await context.newPage()
  await page.goto("/agenda")
  // Exact: other specs' posts in this workspace can carry "menu" in their action labels.
  const menu = page.getByRole("button", { name: "Menu", exact: true })
  await expect(menu).toBeVisible()
  await expect(page.getByRole("link", { name: "History" })).toBeHidden()
  await page.keyboard.press("Control+b")
  await expect(page.getByRole("link", { name: "History" })).toBeHidden()

  await menu.click()
  const sheet = page.getByRole("dialog", { name: "Menu" })
  await expect(sheet.getByRole("link", { name: "History" })).toBeVisible()
  await expect(sheet.getByRole("button", { name: "Toggle sidebar" })).toHaveCount(0)
  await expect(sheet.getByRole("button", { name: "Search" })).toHaveCount(0)
  // Past three accounts the list folds behind a labelled disclosure.
  const fold = sheet.getByRole("button", { name: /^Accounts/ })
  await expect(sheet.getByTestId("sidebar-account").first()).toBeAttached()

  if (await fold.count()) await fold.click()
  await expect(sheet.getByText(handle)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("phone-sidebar.png"), animations: "disabled" })
  await sheet.getByRole("link", { name: "History" }).click()
  await expect(page).toHaveURL(/\/history$/)
  await expect(sheet).toBeHidden()

  const search = page.getByRole("button", { name: "Search" })
  await search.click()
  const { dialog, input, selected } = palette(page)
  await expect(input).toBeFocused()
  const box = await dialog.boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(390)
  expect(box!.y + box!.height).toBeLessThanOrEqual(800)
  await page.screenshot({ path: test.info().outputPath("phone-palette.png") })
  await input.fill("calend")
  await expect(selected).toHaveText("Calendar")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(dialog).toBeHidden()
  await context.close()
})
