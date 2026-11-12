/**
 * The composer's layout: a page heading ("New post" or "Edit post"), then the editor and its previews, the same for a new post and an edit.
 *
 * Failure modes guarded against:
 * - a window opens on the canvas instead of the editor, the editor is narrower than 560 px or not on top, or the previews sit under the editor, off the right edge, or without their own column
 * - Canvas (the stage) is not reachable from Write, or the choice is lost on reload
 * - the heading is missing or says the wrong thing, a revision line comes back above the "To" row, the "To" row wraps, or the sidebar offers Compose twice
 * - removing a chip, or adding an account from the menu, leaves the selection and the chips out of step
 * - a customized copy shows no marker on its tab, or "Use shared text" leaves the marker behind
 * - the split button says Publish while a time is set, or shows no time
 * - a file dropped or pasted on the card is ignored, or an attachment has no way to open its alt text
 * - on a phone the primary action falls outside the screen, or the page scrolls sideways
 * - on a phone the accounts take more than one row, or a long handle pushes a copy tab or an account row's network label past the screen edge, or the tabs wrap into rows instead of scrolling
 * - the arrow keys, Home and End do nothing on the copy tabs, or every tab is a tab stop
 */
import { addAccounts, connectFake, createPost, expect, ownerState, postNow, scheduleAt, settled, test, unique } from "../support.ts"
import { SQUARE_JPG, TALL_JPG } from "../fixtures.ts"
import type { Page } from "@playwright/test"

/** Gives one account its own text through the heading's "Customize for…" menu; its tab appears. */
const customizeFor = async (page: Page, handle: string) => {
  await page.getByRole("button", { name: "Customize for…" }).click()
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
  await page.getByRole("button", { name: "Use image" }).click()
  await expect(page.getByRole("button", { name: "Alt text for image 1" })).toBeVisible()
  await page.getByRole("button", { name: "Alt text for image 1" }).click()
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveValue("A fake description of the image.")
  await page.getByLabel("Text", { exact: true }).evaluate((el, bytes) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(bytes)], "pasted.jpg", { type: "image/jpeg" }))
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
  }, [...TALL_JPG])
  await page.getByRole("button", { name: "Use image" }).click()
  await expect(page.getByRole("button", { name: "Alt text for image 2" })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("compose-desktop.png"), fullPage: true })

  const draft = await createPost(request, `Edit layout ${handle}`)
  await page.goto(`/posts/${draft.id}`)
  // A saved draft is still the post being made; "Edit post" is for one with scheduled or published copies.
  await expect(page.getByRole("heading", { level: 1, name: "New post" })).toBeVisible()
  await expect(page.getByText(/Revision \d/)).toHaveCount(0)
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue(`Edit layout ${handle}`)
  await expect(page.getByRole("button", { name: "Account or group" })).toBeVisible()
  await page.getByRole("button", { name: "Post actions" }).click()
  await expect(page.getByRole("menuitem", { name: "Delete post" })).toBeVisible()
  await page.keyboard.press("Escape")
  await page.screenshot({ path: test.info().outputPath("compose-edit-desktop.png"), fullPage: true })
})

test("a window opens in Write view: the editor at 560 px or more, previews in a 400 px column to its right, and Canvas is a choice that survives a reload", async ({ page, request }) => {
  const [a, b] = [unique("write-a"), unique("write-b")]
  await connectFake(request, a)
  await connectFake(request, b)
  // The drafts rail folded, as a 1440px window starts it.
  await page.addInitScript(() => localStorage.setItem("j-post.drafts-rail", "0"))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await addAccounts(page, a, b)
  await page.getByLabel("Text", { exact: true }).fill("Editor first")
  await expect(page.getByTestId("stage")).toHaveCount(0)

  const editor = (await page.locator("[data-composer]").boundingBox())!
  const column = (await page.getByRole("complementary", { name: "Previews" }).boundingBox())!
  expect(editor.width).toBeGreaterThanOrEqual(560)
  expect(editor.width).toBeLessThanOrEqual(700)
  expect(editor.y).toBeLessThan(220)
  expect(column.x).toBeGreaterThanOrEqual(editor.x + editor.width)
  expect(column.width).toBeGreaterThanOrEqual(380)
  expect(column.width).toBeLessThanOrEqual(420)
  expect(column.x + column.width).toBeLessThanOrEqual(1440)
  // The editor starts at 200px and grows with its text, not with the window; the card's footer holds Save draft, the time and the primary action.
  const card = page.locator('[data-drop="post"]')
  expect((await card.boundingBox())!.height).toBeLessThan(560)
  const editorHeight = (await page.getByRole("tabpanel").boundingBox())!.height
  expect(editorHeight).toBeGreaterThanOrEqual(200)
  expect(editorHeight).toBeLessThanOrEqual(260)
  expect((await page.getByTestId("to-row").boundingBox())!.height).toBeLessThan(48)
  const footer = card.getByTestId("schedule-footer")
  await expect(footer.getByRole("button", { name: "Save draft" })).toBeVisible()
  await expect(footer.getByTestId("send-time")).toBeVisible()
  await expect(footer.getByRole("button", { name: "Choose a time", exact: true })).toBeVisible()

  // One whole preview, the other account as a row.
  await expect(page.getByTestId("previews").getByRole("article", { name: /^Preview for / })).toHaveCount(1)
  await expect(page.getByTestId("previews").getByRole("button", { name: new RegExp(b) })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("compose-write.png") })

  await page.getByRole("button", { name: "Canvas", exact: true }).click()
  await expect(page.getByTestId("stage")).toBeVisible()
  await page.reload()
  await expect(page.getByTestId("stage")).toBeVisible()
  await page.getByRole("button", { name: "Write", exact: true }).click()
  await expect(page.getByTestId("stage")).toHaveCount(0)
})

for (const width of [360, 390]) {
  test(`at ${width} px a long handle and five accounts stay on screen: the accounts are one row of marks with the first handle and the count, the tabs scroll in one row, the picker rows truncate`, async ({ browser, baseURL, request }) => {
    const long = unique("bartholomew.fitzgerald@very.long.instance.social")
    const handles = [long, unique("short-a"), unique("short-b"), unique("short-c"), unique("short-d")]
    await Promise.all(handles.map((handle) => connectFake(request, handle)))
    const context = await browser.newContext({ baseURL, storageState: ownerState(), viewport: { width, height: 800 } })
    const page = await context.newPage()
    await page.goto("/compose")
    await addAccounts(page, ...handles)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    // The accounts are one 44px row: marks, the first handle and "5 accounts", whatever the handles are; the handles show in the picker.
    const picker = page.getByRole("button", { name: "Accounts: 5 chosen" })
    await expect(picker).toContainText("5 accounts")
    // The control is one row, and the only place the recipients show.
    expect((await picker.boundingBox())!.height).toBeLessThanOrEqual(48)
    await expect(page.getByTestId("to-handles")).toHaveCount(0)
    expect((await picker.boundingBox())!.height).toBeGreaterThanOrEqual(44)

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

  // The send bar is two rows: the whole time on top (asking for one while none is chosen), then Save draft and the primary action.
  const bar = page.getByTestId("send-bar")
  const time = bar.getByTestId("send-time")
  await expect(time).toHaveText("Choose a time")
  await scheduleAt(page, "2030-06-01T09:30")
  await expect(time).toHaveText(/Sat Jun 1, 09:30 .+/)
  const barBox = (await bar.boundingBox())!
  const pill = (await time.boundingBox())!
  const save = (await bar.getByRole("button", { name: "Save draft" }).boundingBox())!
  const primary = (await bar.getByRole("button", { name: /^Schedule · / }).boundingBox())!
  expect(pill.width).toBeGreaterThanOrEqual(barBox.width - 24 - 1)
  expect(await time.locator("span").first().evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(pill.y + pill.height + 8).toBeLessThanOrEqual(save.y + 1)
  expect(save.y).toBe(primary.y)

  for (const control of [pill, save, primary]) expect(control.height).toBeGreaterThanOrEqual(44)

  expect(primary.x - (save.x + save.width)).toBe(8)
  // The page's spacer is the bar's own height, so nothing sits under it.
  const spacer = await bar.evaluate((el) => el.previousElementSibling?.getBoundingClientRect().height ?? 0)
  expect(spacer).toBe(Math.round(barBox.height))
  // Previews wait behind one 44px disclosure; the editor and the publish button come first.
  const disclosure = page.getByRole("button", { name: "Preview 1 version" })
  await expect(disclosure).toBeVisible()
  expect((await disclosure.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expect(page.getByTestId("previews")).toHaveCount(0)
  await disclosure.click()
  await expect(page.getByTestId("previews")).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath("compose-phone.png"), fullPage: true })
  await context.close()
})
