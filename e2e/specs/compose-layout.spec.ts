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
 */
import { addAccounts, connectFake, createPost, expect, ownerState, postNow, scheduleAt, settled, test, unique } from "../support.ts"
import { SQUARE_JPG, TALL_JPG } from "../fixtures.ts"
import type { Page } from "@playwright/test"

/** Gives one account its own text through the heading's "Customize per account" menu; its tab appears. */
const customizeFor = async (page: Page, handle: string) => {
  await page.getByRole("button", { name: "Customize per account" }).click()
  await page.getByRole("menuitem", { name: new RegExp(handle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).click()
}

// A different picture: the same bytes upload as the same asset, which the composer attaches once.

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
  await expect(to.getByRole("button", { name: `Remove ${other}` })).toBeVisible()
  await to.getByRole("button", { name: `Remove ${other}` }).click()
  await expect(to.getByRole("button", { name: `Remove ${other}` })).toHaveCount(0)
  // One text, and no tabs until an account has text of its own.
  await expect(page.getByRole("tab")).toHaveCount(0)

  await page.getByLabel("Text", { exact: true }).fill("One text for the layout check")
  await customizeFor(page, handle)
  const tab = page.getByRole("tab", { name: new RegExp(handle) })
  await expect(tab).toContainText("Custom copy")
  await page.getByRole("button", { name: "Use shared text" }).click()
  await expect(page.getByRole("tab")).toHaveCount(0)

  await postNow(page)
  const publish = page.getByRole("button", { name: "Publish now", exact: true })
  await expect(publish).toHaveText("Publish now")
  await scheduleAt(page, "2030-06-01T09:30")
  await expect(page.getByTestId("send-time")).toHaveText(/Sat Jun 1, 09:30/)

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

  // One divider, above the send footer; the media sits right under the text it belongs to, Remove is on the tile, and the message bar is one line.
  const card = page.locator('[data-drop="post"]')
  const dividers = await card.evaluate((el) => [...el.children].flatMap((child) => (parseFloat(getComputedStyle(child).borderTopWidth) > 0 ? [child.getAttribute("data-testid")] : [])))
  expect(dividers, "the rows with a divider above them").toEqual(["schedule-footer"])
  const field = (await page.getByLabel("Text", { exact: true }).boundingBox())!
  const tile = (await page.locator('[aria-label="Media in the post"] li').first().boundingBox())!
  // The field's own 12px of bottom padding is the gap between its last line and the tiles.
  expect(tile.y - (field.y + field.height)).toBeLessThanOrEqual(1)
  await expect(page.getByRole("button", { name: "Remove image 1", exact: true })).toBeVisible()

  const bar = await Promise.all([page.getByRole("button", { name: "Attach media" }), page.getByRole("button", { name: "Add to thread" }), page.getByTestId("limits-trigger")].map(async (item) => {
    const box = (await item.boundingBox())!

    return box.y + box.height / 2
  }))

  expect(Math.max(...bar) - Math.min(...bar), "Attach media, Add to thread and the counter share a line").toBeLessThanOrEqual(2)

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
  const card = page.locator('[data-drop="post"]')
  expect((await page.getByTestId("to-row").boundingBox())!.height).toBeLessThan(48)
  const footer = card.getByTestId("schedule-footer")
  await expect(footer.getByRole("button", { name: "Save draft" })).toBeInViewport()
  await expect(footer.getByTestId("send-time")).toBeInViewport()
  await expect(footer.getByRole("button", { name: "Choose a time", exact: true })).toBeInViewport()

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
  await expect(footer.getByRole("button", { name: "Save draft" })).toBeInViewport()
})

for (const width of [360, 390]) {
  test(`at ${width} px a long handle and five accounts stay on screen: the accounts are wrapping chips, the tabs scroll in one row, the picker rows wrap`, async ({ browser, baseURL, request }) => {
    const long = unique("bartholomew.fitzgerald@very.long.instance.social")
    const handles = [long, unique("short-a"), unique("short-b"), unique("short-c"), unique("short-d")]
    await Promise.all(handles.map((handle) => connectFake(request, handle)))
    const context = await browser.newContext({ baseURL, storageState: ownerState(), viewport: { width, height: 800 } })
    const page = await context.newPage()
    await page.goto("/compose")
    await addAccounts(page, ...handles)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    // The accounts are the window's wrapping chips, each with its whole handle; there is no "N accounts" summary.
    const chips = page.getByTestId("to-row")

    for (const handle of handles) await expect(chips.getByText(handle, { exact: true }).first()).toBeVisible()
    await expect(chips.getByRole("button", { name: /^Accounts: / })).toHaveCount(0)
    const picker = chips.getByRole("button", { name: /Choose accounts|Add recipient/ })

    // Six tabs (Shared and five customized accounts) would wrap into several rows; they stay in one and scroll.

    for (const handle of handles) await customizeFor(page, handle)
    const tabs = page.getByRole("tablist", { name: "Copy" })
    await expect(tabs).toHaveCSS("overflow-x", "auto")
    expect((await tabs.boundingBox())!.height).toBeLessThan(56)
    expect(await tabs.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    await page.screenshot({ path: `results/round3-compose/long-handle-${width}.png` })

    await picker.click()
    const menu = page.getByRole("dialog", { name: "Accounts and groups" })
    await settled(menu)
    expect(await menu.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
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

test("on a phone the composer takes the full width and the primary action stays on screen", async ({ browser, baseURL, request }) => {
  const handle = unique("layout-phone")
  await connectFake(request, handle)
  const context = await browser.newContext({ baseURL, storageState: ownerState(), viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Written on a phone")
  await addAccounts(page, handle)
  await expect(page.getByRole("button", { name: "Choose a time", exact: true })).toBeInViewport()
  await expect(page.getByRole("button", { name: "Save draft" })).toBeInViewport()

  // The send bar is one row, Save draft and the primary action; the time is a field after the words, above the previews.
  const bar = page.getByTestId("send-bar")
  const time = page.getByTestId("send-time")
  await expect(bar.getByTestId("send-time")).toHaveCount(0)
  await expect(time).toHaveText("No time set")
  await scheduleAt(page, "2030-06-01T09:30")
  await expect(time).toHaveText(/Sat Jun 1, 09:30/)
  const barBox = (await bar.boundingBox())!
  const pill = (await time.boundingBox())!
  const save = (await bar.getByRole("button", { name: "Save draft" }).boundingBox())!
  const primary = (await bar.getByRole("button", { name: /^Schedule · / }).boundingBox())!
  expect(barBox.height).toBeLessThanOrEqual(72)
  const card = (await page.locator('[data-drop="post"]').boundingBox())!
  expect(pill.y).toBeGreaterThanOrEqual(card.y + card.height)
  // The save state sits above the card, and Attach media, Add to thread and the counter share one line.
  const saved = (await page.getByTestId("save-state").boundingBox())!
  expect(saved.y + saved.height).toBeLessThanOrEqual(card.y)
  const attach = (await page.getByRole("button", { name: "Attach media" }).boundingBox())!
  const thread = (await page.getByRole("button", { name: "Add to thread" }).boundingBox())!
  const counter = (await page.getByTestId("limits-trigger").boundingBox())!
  expect(Math.abs(attach.y + attach.height / 2 - (thread.y + thread.height / 2))).toBeLessThanOrEqual(2)
  expect(Math.abs(attach.y + attach.height / 2 - (counter.y + counter.height / 2))).toBeLessThanOrEqual(2)
  expect(save.y).toBe(primary.y)

  for (const control of [pill, save, primary]) expect(control.height).toBeGreaterThanOrEqual(44)

  expect(primary.x - (save.x + save.width)).toBe(8)
  // The page's spacer is the bar's own height and 24px more, so the last row scrolls clear of it.
  const spacer = await bar.evaluate((el) => el.previousElementSibling?.getBoundingClientRect().height ?? 0)
  expect(spacer).toBe(Math.round(barBox.height) + 24)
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
