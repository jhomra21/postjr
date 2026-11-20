/**
 * The composer's layout: a page heading ("New post" or "Edit post"), then the editor and its previews, the same for a new post and an edit.
 *
 * Failure modes guarded against:
 * - a window shows a Write/Canvas switch or a stage-less editor, the title is not top left over the stage, the previews cover the title, the zoom control or the editor, or a long post pushes the editor or its send bar off the window
 * - the heading is missing or says the wrong thing, a revision line comes back above the "To" row, the "To" row wraps, or the sidebar offers Compose twice
 * - removing a chip, or adding an account from the menu, leaves the selection and the chips out of step
 * - a customized copy shows no marker on its tab, or "Use shared text" leaves the marker behind
 * - the split button says Publish while a time is set, or shows no time
 * - a file dropped or pasted on the card is ignored, or an attachment has no way to open its alt text
 * - on a phone the primary action falls outside the screen, or the page scrolls sideways
 * - on a phone the accounts take more than one row, or a long handle pushes a copy tab or an account row's network label past the screen edge, or the tabs wrap into rows instead of scrolling
 * - the card grows a second divider or a row of controls of its own under the text, the media drifts away from its text, a tile has no visible Remove, or the message bar breaks into several lines
 * - the arrow keys, Home and End do nothing on the copy tabs, or every tab is a tab stop
 * - focusing a field low in a long thread scrolls the stage, so the title slides off the top and the canvas stops short of the bottom
 * - on a phone, pressing a button while typing brings the send bar back mid-press, so a button under it (Add reply) takes the press and never the click
 */
import { addAccounts, connectFake, createPost, customizeFor, expect, workspaceState, postNowButton, scheduleAt, settled, test, unique } from "../support.ts"
import { SQUARE_JPG, TALL_JPG } from "../fixtures.ts"

// A different picture: the same bytes upload as the same asset, which the composer attaches once.

test("typing in a note with six accounts' previews taller than the window leaves the stage in place: the canvas fills the window, the title stays on screen", async ({ page, request }) => {
  // Six previews run past the window's foot, which is what gave the stage something to scroll.
  const handles = Array.from({ length: 6 }, (_, i) => unique(`stage-${i}`))

  for (const handle of handles) await connectFake(request, handle)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await addAccounts(page, ...handles)
  await page.getByLabel("Text", { exact: true }).fill("A long first post. ".repeat(40))

  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Add reply" }).click()
  const text = page.getByLabel("Text", { exact: true })
  await text.press("ControlOrMeta+End")
  await text.press("Shift+Enter")
  await text.pressSequentially("/note")
  await page.getByRole("option", { name: "/note" }).click()
  // The note's own field is short and scrolls; typing in it brought it into view through every box above it.
  const note = page.locator("textarea").nth(1)
  await note.click()
  await note.pressSequentially("A note long enough to scroll its own small field. ".repeat(4))

  const canvas = page.getByRole("region", { name: "Canvas" })

  const stage = await canvas.evaluate((el) => {
    const box = el.parentElement!
    const settled = { scrolled: box.scrollTop, top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom }

    // Nothing may scroll the stage: whatever is brought into view next, it stays put.
    box.scrollTop = 200

    return { ...settled, forced: box.scrollTop }
  })

  expect(stage.scrolled, "the stage scrolled").toBe(0)
  expect(stage.forced, "the stage can be scrolled").toBe(0)
  expect(stage.top).toBe(0)
  expect(stage.bottom).toBe(900)
  await expect(page.getByRole("heading", { level: 1, name: "New post" })).toBeInViewport()
  await page.screenshot({ path: test.info().outputPath("stage-long-thread-1440.png") })
})

test("on a phone, Add reply works when it sits where the send bar comes back as the reply field loses focus", async ({ request, page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const handle = unique("bar")
  await connectFake(request, handle)
  await page.goto("/compose")
  await addAccounts(page, handle)
  await page.getByLabel("Text", { exact: true }).fill("The first post")
  const add = page.getByRole("button", { name: "Add reply" })
  await add.click()
  await page.locator("#thread-part-0").fill("Reply 1")

  // Typing hides the bar; a window that ends just under Add reply puts it where the bar comes back.
  const at = (await add.boundingBox())!
  await page.setViewportSize({ width: 390, height: Math.round(at.y + at.height + 20) })
  const bar = (await page.getByTestId("send-control").boundingBox())!
  const button = (await add.boundingBox())!

  expect(button.y + button.height / 2, "Add reply sits under the send bar's place").toBeGreaterThan(bar.y)
  await expect(page.locator("#thread-part-0")).toBeFocused()

  await add.click()

  await expect(page.getByTestId("thread-part")).toHaveCount(2)
  await expect(page.locator("#thread-part-1")).toBeFocused()
})

test("a new post and an edit share one composer under a page heading", async ({ page, request }) => {
  const handle = unique("layout")
  const other = unique("layout-b")
  await connectFake(request, handle)
  await connectFake(request, other)
  await page.goto("/compose")
  await expect(page.getByRole("heading", { level: 1, name: "New post" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Compose" })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "New post" })).toBeVisible()

  const to = page.getByTestId("to-row")
  await addAccounts(page, handle, other)

  if (!(await to.getByRole("button", { name: `Remove ${other}` }).isVisible())) {
    await to.getByRole("button", { name: /^\d+ more accounts?$/ }).click()
    const picker = page.getByRole("dialog", { name: "Accounts and groups" })
    await picker.getByRole("checkbox", { name: new RegExp(other) }).uncheck()
    await page.keyboard.press("Escape")
  } else {
    await to.getByRole("button", { name: `Remove ${other}` }).click()
  }

  await expect(to.locator("[data-recipient-chip]").getByText(other, { exact: true })).toHaveCount(0)
  // One account with nothing of its own: one text, and no tabs.
  await expect(page.getByRole("tab")).toHaveCount(0)

  // Two accounts: Shared and one tab each.
  await page.getByRole("button", { name: "Add recipient" }).click()
  await addAccounts(page, other)
  await expect(page.getByRole("tab")).toHaveCount(3)
  await page.getByLabel("Text", { exact: true }).fill("One text for the layout check")
  await customizeFor(page, handle)
  const tab = page.getByRole("tab", { name: new RegExp(handle) })
  await expect(tab).toContainText("custom")
  await page.getByRole("button", { name: "Use shared text" }).click()
  await expect(tab).not.toContainText("custom")
  await page.getByRole("tab", { name: "Shared" }).click()

  // With no time chosen the control offers Post now; with one it is the split button, and the time is on it once.
  await expect(postNowButton(page)).toBeVisible()
  await scheduleAt(page, "2030-06-01T09:30")
  await expect(page.getByTestId("send-time")).toHaveText(/^Sat Jun 1 09:30/)

  const dropped = await page.evaluateHandle((bytes) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(bytes)], "dropped.jpg", { type: "image/jpeg" }))

    return data
  }, [...SQUARE_JPG])

  await page.getByRole("tabpanel").dispatchEvent("drop", { dataTransfer: dropped })
  await expect(page.getByRole("button", { name: "Edit image 1" })).toBeVisible()
  await page.getByRole("button", { name: "Edit image 1" }).click()
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveValue("A fake description of the image.")
  await page.getByLabel("Text", { exact: true }).evaluate((el, bytes) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(bytes)], "pasted.jpg", { type: "image/jpeg" }))
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
  }, [...TALL_JPG])
  await expect(page.getByRole("button", { name: "Edit image 2" })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("compose-desktop.png"), fullPage: true })

  // The card has no divider; the media sits right under the text it belongs to, Remove is on the tile, and the message bar is one line.
  const card = page.locator('[data-drop="post"]')
  const dividers = await card.evaluate((el) => [...el.children].flatMap((child) => (parseFloat(getComputedStyle(child).borderTopWidth) > 0 ? [child.getAttribute("data-testid")] : [])))
  expect(dividers, "the card's rows with a divider above them").toEqual([])
  const field = (await page.getByLabel("Text", { exact: true }).boundingBox())!
  const tile = (await page.locator('[aria-label="Media in the post"] li').first().boundingBox())!
  // The field's own 12px of bottom padding is the gap between its last line and the tiles.
  expect(tile.y - (field.y + field.height)).toBeLessThanOrEqual(1)
  await expect(page.getByRole("button", { name: "Remove image 1", exact: true })).toBeVisible()

  const bar = await Promise.all([page.getByRole("button", { name: "Attach media" }), page.getByTestId("limits-trigger")].map(async (item) => {
    const box = (await item.boundingBox())!

    return box.y + box.height / 2
  }))

  expect(Math.max(...bar) - Math.min(...bar), "Attach media and the counter share a line").toBeLessThanOrEqual(2)

  const draft = await createPost(request, `Edit layout ${handle}`)
  await page.goto(`/posts/${draft.id}`)
  // A loaded draft is "Edit draft"; "Edit post" is for one with scheduled or published copies.
  await expect(page.getByRole("heading", { level: 1, name: "Edit draft" })).toBeVisible()
  await expect(page.getByText(/Revision \d/)).toHaveCount(0)
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue(`Edit layout ${handle}`)
  await expect(page.getByRole("button", { name: /Choose accounts|Add recipient/ })).toBeVisible()
  await page.getByRole("button", { name: "Post actions" }).click()
  await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  await page.screenshot({ path: test.info().outputPath("compose-edit-desktop.png"), fullPage: true })
})

test("a window opens on the canvas with the title over it, the editor under the title and the previews in a column beside it with the same top; there is no Write or Canvas switch", async ({ page, request }) => {
  const [a, b] = [unique("dock-a"), unique("dock-b")]
  await connectFake(request, a)
  await connectFake(request, b)
  // The drafts rail folded, as a 1440px window starts it.
  await page.addInitScript(() => localStorage.setItem("j-post.drafts-rail", "0"))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await addAccounts(page, a, b)
  await page.getByLabel("Text", { exact: true }).fill("Editor first")
  await expect(page.getByTestId("stage")).toBeVisible()
  await expect(page.getByRole("button", { name: "Canvas", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Write", exact: true })).toHaveCount(0)

  const stage = (await page.getByTestId("stage").boundingBox())!
  const title = (await page.getByRole("heading", { level: 1, name: "New post" }).boundingBox())!
  expect(title.x - stage.x).toBeLessThan(80)
  expect(title.y - stage.y).toBeLessThan(40)
  await expect(page.getByTestId("draft-state")).toHaveText("Draft")

  const editor = (await page.locator("[data-composer]").boundingBox())!
  expect(editor.y + editor.height).toBeLessThanOrEqual(900)
  expect(editor.y).toBeGreaterThan(title.y + title.height)
  expect((await page.getByTestId("to-row").boundingBox())!.height).toBeLessThan(48)
  const footer = page.getByTestId("send-control")
  await expect(page.getByRole("button", { name: "Save draft" })).toBeInViewport()
  await expect(footer.getByRole("group", { name: "Quick times" })).toBeInViewport()
  await expect(postNowButton(page)).toBeInViewport()

  // One whole preview, the other account as a row, in a column at the right that starts under the zoom control and ends at the window's foot.
  const column = page.getByRole("complementary", { name: "Previews" })
  await expect(column.getByRole("article", { name: /^Preview for / })).toHaveCount(1)
  await expect(column.getByRole("button", { name: new RegExp(b) })).toBeVisible()
  const side = (await column.boundingBox())!
  expect(side.x).toBeGreaterThanOrEqual(editor.x + editor.width)
  expect(side.x + side.width).toBeLessThanOrEqual(stage.x + stage.width + 1)
  expect(side.width).toBeGreaterThanOrEqual(340)
  expect(side.y).toBeCloseTo(editor.y, 0)
  expect(side.x - (editor.x + editor.width)).toBeCloseTo(24, 0)
  expect(editor.y).toBeLessThanOrEqual(stage.y + 100)
  expect(editor.x - title.x).toBeLessThanOrEqual(2)
  expect(editor.width).toBeGreaterThanOrEqual(600)
  expect(editor.width).toBeLessThanOrEqual(680)
  await page.screenshot({ path: test.info().outputPath("compose-canvas.png") })

  // A long post: the editor stops growing and scrolls inside; the send bar stays reachable.
  await page.getByLabel("Text", { exact: true }).fill(Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of a long post.`).join("\n"))
  const grown = (await page.locator("[data-composer]").boundingBox())!
  expect(grown.y + grown.height).toBeLessThanOrEqual(900)
  expect(grown.y).toBeGreaterThanOrEqual(title.y + title.height)
  await expect(page.getByRole("button", { name: "Save draft" })).toBeInViewport()
  await expect(footer).toBeInViewport()
})

for (const width of [360, 390]) {
  test(`at ${width} px a long handle and five accounts stay on screen: chips fold behind one count, the tabs scroll in one row, the picker rows wrap`, async ({ browser, baseURL, request }) => {
    const long = unique("bartholomew.fitzgerald@very.long.instance.social")
    const handles = [long, unique("short-a"), unique("short-b"), unique("short-c"), unique("short-d")]
    await Promise.all(handles.map((handle) => connectFake(request, handle)))
    const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width, height: 800 } })
    const page = await context.newPage()
    await page.goto("/compose")
    await addAccounts(page, ...handles)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    // The To row keeps its fixed controls and folds chips that do not fit behind one count; handles remain whole in the picker.
    const chips = page.getByTestId("to-row")

    const add = chips.getByRole("button", { name: "Add recipient" })
    await expect(add).toBeVisible()
    const overflow = chips.getByRole("button", { name: /\d+ more accounts?/ })
    await expect(overflow).toBeVisible()
    expect(await chips.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expect(chips.getByRole("button", { name: /^Accounts: / })).toHaveCount(0)
    const picker = chips.getByRole("button", { name: /Choose accounts|Add recipient/ })

    // Six tabs (Shared and five customized accounts) would wrap into several rows; they stay in one and scroll.

    for (const handle of handles) await customizeFor(page, handle)
    const tabs = page.getByRole("tablist", { name: "Versions" })
    await expect(tabs).toHaveCSS("overflow-x", "auto")
    expect((await tabs.boundingBox())!.height).toBeLessThan(56)
    expect(await tabs.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    await page.screenshot({ path: `results/round3-compose/long-handle-${width}.png` })

    await picker.click()
    const menu = page.getByRole("dialog", { name: "Accounts and groups" })
    await settled(menu)
    const menuWidth = await menu.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, children: [...el.querySelectorAll("label")].map((child) => ({ scroll: child.scrollWidth, client: child.clientWidth, text: child.textContent })) }))
    expect(menuWidth.scroll <= menuWidth.client, JSON.stringify(menuWidth)).toBe(true)
    const menuBox = (await menu.boundingBox())!
    const network = (await menu.locator("label").filter({ hasText: long }).getByText("Test network").boundingBox())!
    expect(network.x + network.width).toBeLessThanOrEqual(menuBox.x + menuBox.width)
    await page.screenshot({ path: `results/round3-compose/long-handle-picker-${width}.png` })
    await context.close()
  })
}

test("copy tabs move with the arrow keys, Home and End, and only the selected tab is in the tab order", async ({ page, request }) => {
  const handles = [unique("tabs-a"), unique("tabs-b")]
  await Promise.all(handles.map((handle) => connectFake(request, handle)))
  await page.goto("/compose")
  await addAccounts(page, ...handles)

  for (const handle of handles) await customizeFor(page, handle)
  const tabs = page.getByRole("tab")
  await expect(tabs).toHaveCount(3)
  await tabs.nth(0).click()
  await expect(tabs.nth(0)).toHaveAttribute("tabindex", "0")
  await expect(tabs.nth(1)).toHaveAttribute("tabindex", "-1")
  await tabs.nth(0).focus()
  await page.keyboard.press("ArrowRight")
  await expect(tabs.nth(1)).toBeFocused()
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("End")
  await expect(tabs.nth(2)).toBeFocused()
  await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("ArrowRight")
  await expect(tabs.nth(0)).toBeFocused()
  await page.keyboard.press("ArrowLeft")
  await expect(tabs.nth(2)).toBeFocused()
  await page.keyboard.press("Home")
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true")
})

test("on a phone the composer takes the full width and the whole send control stays on screen", async ({ browser, baseURL, request }) => {
  const handle = unique("layout-phone")
  await connectFake(request, handle)
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Written on a phone")
  await addAccounts(page, handle)
  await page.getByLabel("Text", { exact: true }).blur()
  await expect(page.getByRole("button", { name: "Save draft" })).toBeInViewport()

  // The send control is one bar at the foot of the screen: the quick times and Post now with no time, the split button with one. Save draft is in the title row.
  const bar = page.getByTestId("send-control")
  await expect(bar.getByRole("button", { name: "Save draft" })).toHaveCount(0)
  await expect(bar.getByTestId("send-time")).toHaveCount(0)
  await expect(postNowButton(page)).toBeInViewport()
  await scheduleAt(page, "2030-06-01T09:30")
  const time = page.getByTestId("send-time")
  await expect(time).toHaveText(/^Sat Jun 1 09:30/)
  await expect(bar.getByTestId("send-time")).toHaveCount(1)
  const barBox = (await bar.boundingBox())!
  const primary = (await bar.getByRole("button", { name: /^Schedule · / }).boundingBox())!
  const change = (await bar.getByRole("button", { name: "Change time" }).boundingBox())!
  expect(barBox.height).toBeLessThanOrEqual(72)
  expect(primary.y).toBe(change.y)

  for (const control of [primary, change]) expect(control.height).toBeGreaterThanOrEqual(44)

  // The page's spacer is the bar's own height and 24px more, so the last row scrolls clear of it.
  const spacer = await bar.evaluate((el) => el.previousElementSibling?.getBoundingClientRect().height ?? 0)
  expect(spacer).toBe(Math.round(barBox.height) + 24)
  // The save state is in the title row, above the card; Attach media and the counter share one line.
  const card = (await page.locator('[data-drop="post"]').boundingBox())!
  const saved = (await page.getByTestId("save-state").boundingBox())!
  expect(saved.y + saved.height).toBeLessThanOrEqual(card.y)
  const attach = (await page.getByRole("button", { name: "Attach media" }).boundingBox())!
  const counter = (await page.getByTestId("limits-trigger").boundingBox())!
  expect(Math.abs(attach.y + attach.height / 2 - (counter.y + counter.height / 2))).toBeLessThanOrEqual(2)
  // Previews sit behind one 44px disclosure under the editor; an 800px screen opens it, and it folds away again.
  const disclosure = page.getByRole("button", { name: "Preview 1 version" })
  await expect(disclosure).toBeVisible()
  expect((await disclosure.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expect(page.getByTestId("previews")).toBeVisible()
  await disclosure.click()
  await expect(page.getByTestId("previews")).toHaveCount(0)
  await disclosure.click()
  await expect(page.getByTestId("previews")).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath("compose-phone.png"), fullPage: true })
  await context.close()
})
