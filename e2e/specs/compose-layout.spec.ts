/**
 * The composer's layout: one centered column with no page heading, the same for a new post and an edit.
 *
 * Failure modes guarded against:
 * - a page heading or revision line comes back above the "To" row, or the sidebar offers Compose twice
 * - removing a chip, or adding an account from the menu, leaves the selection and the chips out of step
 * - a customized copy shows no marker on its tab, or "Use shared text" leaves the marker behind
 * - the split button says Publish while a time is set, or shows no time
 * - a file dropped or pasted on the card is ignored, or an attachment has no way to open its alt text
 * - on a phone the primary action falls outside the screen, or the page scrolls sideways
 * - a long handle pushes a chip's Remove button, a copy tab or an account row's network label past the screen edge, or the tabs wrap into rows instead of scrolling
 * - the arrow keys, Home and End do nothing on the copy tabs, or every tab is a tab stop
 */
import { addAccounts, connectFake, createPost, expect, ownerState, scheduleAt, settled, test, unique } from "../support.ts"
import { SQUARE_JPG, TALL_JPG } from "../fixtures.ts"

// A different picture: the same bytes upload as the same asset, which the composer attaches once.

test("a new post and an edit share one composer with no page heading", async ({ page, request }) => {
  const handle = unique("layout")
  const other = unique("layout-b")
  await connectFake(request, handle)
  await connectFake(request, other)
  await page.goto("/compose")
  await expect(page.getByRole("main").getByRole("heading")).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Compose" })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "New post" })).toBeVisible()

  const to = page.getByTestId("to-row")
  await addAccounts(page, handle, other)
  await expect(to.getByRole("button", { name: `Remove ${other}` })).toBeVisible()
  await to.getByRole("button", { name: `Remove ${other}` }).click()
  await expect(to.getByRole("button", { name: `Remove ${other}` })).toHaveCount(0)
  await expect(page.getByRole("tab")).toHaveCount(2)

  await page.getByLabel("Text", { exact: true }).fill("One text for the layout check")
  const tab = page.getByRole("tab", { name: new RegExp(handle) })
  await tab.click()
  await page.getByRole("button", { name: "Customize" }).click()
  await expect(tab).toContainText("own copy")
  await page.getByRole("button", { name: "Use shared text" }).click()
  await expect(tab).not.toContainText("own copy")
  await page.getByRole("tab", { name: "All accounts" }).click()

  const publish = page.getByRole("button", { name: "Publish", exact: true })
  await expect(publish).toHaveText("Publish")
  await scheduleAt(page, "2030-06-01T09:30")
  await expect(page.getByRole("button", { name: "Schedule", exact: true })).toHaveText(/Sat Jun 1\s*09:30/)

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
  await expect(page.getByRole("main").getByRole("heading")).toHaveCount(0)
  await expect(page.getByText("Edit post")).toHaveCount(0)
  await expect(page.getByText(/Revision \d/)).toHaveCount(0)
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue(`Edit layout ${handle}`)
  await expect(page.getByRole("button", { name: "Account or group" })).toBeVisible()
  await page.getByRole("button", { name: "Post actions" }).click()
  await expect(page.getByRole("menuitem", { name: "Delete post" })).toBeVisible()
  await page.keyboard.press("Escape")
  await page.screenshot({ path: test.info().outputPath("compose-edit-desktop.png"), fullPage: true })
})

for (const width of [360, 390]) {
  test(`at ${width} px a long handle and four accounts stay on screen: the chip truncates, the tabs scroll in one row, the picker rows truncate`, async ({ browser, baseURL, request }) => {
    const long = unique("bartholomew.fitzgerald@very.long.instance.social")
    const handles = [long, unique("short-a"), unique("short-b"), unique("short-c")]
    await Promise.all(handles.map((handle) => connectFake(request, handle)))
    const context = await browser.newContext({ baseURL, storageState: ownerState(), viewport: { width, height: 800 } })
    const page = await context.newPage()
    await page.goto("/compose")
    await addAccounts(page, ...handles)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    const remove = (await page.getByRole("button", { name: `Remove ${long}` }).boundingBox())!
    expect(remove.x + remove.width).toBeLessThanOrEqual(width)

    // Five tabs would wrap into several rows; they stay in one and scroll.
    const tabs = page.getByRole("tablist", { name: "Copy" })
    await expect(tabs).toHaveCSS("overflow-x", "auto")
    expect((await tabs.boundingBox())!.height).toBeLessThan(56)
    expect(await tabs.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    await page.screenshot({ path: `results/round3-compose/long-handle-${width}.png` })

    await page.getByRole("button", { name: "Account or group" }).click()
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
  const tabs = page.getByRole("tab")
  await expect(tabs).toHaveCount(3)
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
  const context = await browser.newContext({ baseURL, storageState: ownerState(), viewport: { width: 390, height: 800 } })
  const page = await context.newPage()
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Written on a phone")
  await addAccounts(page, handle)
  await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeInViewport()
  await expect(page.getByRole("button", { name: "Save draft" })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath("compose-phone.png"), fullPage: true })
  await context.close()
})
