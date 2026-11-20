/**
 * The composer on an iPhone (WebKit, 390x844, touch): what the owner saw on a real phone.
 *
 * Failure modes guarded against:
 * - ticking accounts makes the card behind the menu move (the link above it appears, chips grow)
 * - "To" and "Add recipient" sit at opposite edges, or the add control is not with the chips, or one account takes two lines
 * - the card only settles after the menu closes, but then never shows the chosen accounts
 * - "Write something or attach media" and "needs an image" shown on a draft nobody has written in
 * - the same problem listed once per account
 * - the send bar floats over the editor while the keyboard is up, or stays hidden after it
 * - Pick a time scrolls the page to the writing card instead of opening beside its own button
 * - a panel taller or wider than the screen, or a date field that takes no time
 * - a popover that vanishes with no closing state, or stays clickable after it closes
 * - with 6+ recipients and a very long handle, a chip's handle runs past its border, or two chips overlap
 * - the problem list reads as one run-on paragraph: no mark per problem, eight handles before the problem, rows touching
 * - the same crowded draft is checked at 390 and at 1440, since nothing in the composer may change place by width
 *
 * COMPOSE_PHONE_LABEL=before keeps the frames of a run on unfixed code beside the fixed ones.
 */
import { fileURLToPath } from "node:url"
import { devices, type Page, webkit } from "@playwright/test"
import { addAccounts, connectFake, customizeFor, expect, workspaceState, postNowButton, test, unique } from "../support.ts"

const label = process.env.COMPOSE_PHONE_LABEL ?? "after"
const frames = fileURLToPath(new URL("../results/compose-phone/", import.meta.url))

const shot = (page: Page, name: string) => page.screenshot({ path: `${frames}${label}-${name}.png` })

/** An iPhone-sized WebKit page signed in as the owner. The browser closes even when an assertion fails, so a failure ends the test instead of hanging it. */
const phoneTest = test.extend<{ phone: Page }>({
  phone: async ({ baseURL }, use) => {
    const browser = await webkit.launch()

    try {
      const context = await browser.newContext({ ...devices["iPhone 14"], baseURL, storageState: workspaceState(), viewport: { width: 390, height: 844 } })
      await use(await context.newPage())
    } finally {
      await browser.close()
    }
  },
})

phoneTest("ticking accounts in the phone menu updates the To row at once and does not move the card behind it", async ({ phone: page, request }) => {
  const handles = [unique("pick"), unique("pick"), unique("pick")]

  for (const handle of handles) await connectFake(request, handle)
  await page.goto("/compose")
  const row = page.getByTestId("to-row")
  await expect(row).toBeVisible()
  const top = async () => (await row.boundingBox())!.y
  const start = await top()
  await page.getByRole("button", { name: "Add recipient" }).tap()
  const menu = page.getByRole("dialog", { name: "Accounts and groups" })
  await expect(menu).toBeVisible()
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
  await shot(page, "1-menu-open")
  const menuTop = (await menu.boundingBox())!.y

  for (const [i, handle] of handles.entries()) {
    await menu.getByRole("checkbox", { name: new RegExp(handle) }).check()
    await expect(menu.getByRole("button", { name: `Done · ${i + 1} selected` })).toBeVisible()
    await shot(page, `2-ticked-${i + 1}`)
    expect(await top(), `the To card after ${i + 1} accounts`).toBe(start)
    expect((await menu.boundingBox())!.y, `the menu after ${i + 1} accounts`).toBe(menuTop)
    // The row behind the menu follows each tick: a chip or the "+N" count says how many are chosen before Done.
    await expect(row.locator("[data-recipient-chip]")).toHaveCount(i + 1)
    const drawn = await row.locator("[data-recipient-chip]:visible").count()
    const more = row.getByRole("button", { name: /^\d+ more accounts?$/ })

    if (drawn < i + 1) await expect(more).toHaveAttribute("aria-label", `${i + 1 - drawn} more ${i + 1 - drawn === 1 ? "account" : "accounts"}`)
    else await expect(more).toHaveCount(0)
  }

  await menu.getByRole("button", { name: /^Done/ }).tap()
  await expect(menu).toBeHidden()

  for (const handle of handles) await expect(row.locator("[data-recipient-chip]").getByText(handle, { exact: true })).toHaveCount(1)
  const visibleChips = row.locator("[data-recipient-chip]:visible")
  const visibleCount = await visibleChips.count()
  expect(visibleCount).toBeGreaterThan(0)
  const overflowCount = handles.length - visibleCount
  const overflow = row.getByRole("button", { name: /^\d+ more accounts?$/ })

  if (overflowCount > 0) {
    await expect(overflow).toBeVisible()
    expect(Number((await overflow.getAttribute("aria-label"))!.match(/^\d+/)![0])).toBe(overflowCount)
  } else {
    await expect(overflow).toHaveCount(0)
  }

  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
  await shot(page, "3-closed")

  // The label, add control and overflow summary stay in the same single-height row; non-fitting chips remain selectable in the same picker.
  const to = (await row.getByText("To", { exact: true }).boundingBox())!
  const add = (await row.getByRole("button", { name: /Add recipient/ }).boundingBox())!
  const more = overflowCount > 0 ? (await overflow.boundingBox())! : undefined
  expect(to.y).toBe(add.y)

  if (more) expect(add.y).toBe(more.y)

  expect(add.x).toBeGreaterThan(to.x + to.width)

  if (more) expect(more.x + more.width).toBeLessThanOrEqual(page.viewportSize()!.width)

  for (const chip of await visibleChips.all()) {
    const box = (await chip.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  }
})

phoneTest("with one account the To row is the label, the chip and the add control, on at most two touch-sized lines", async ({ phone: page, request }) => {
  const handle = unique("one")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByRole("button", { name: "Add recipient" }).tap()
  const menu = page.getByRole("dialog", { name: "Accounts and groups" })
  await menu.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await menu.getByRole("button", { name: /^Done/ }).tap()
  await expect(menu).toBeHidden()
  const row = page.getByTestId("to-row")
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(2 * 44 + 8)
  await shot(page, "3b-one-account")
})

phoneTest("an untouched draft lists no requirement problems, and a real problem is listed once", async ({ phone: page, request }) => {
  const handles = [unique("req"), unique("req"), unique("req")]

  for (const handle of handles) await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByRole("button", { name: "Add recipient" }).tap()
  const menu = page.getByRole("dialog", { name: "Accounts and groups" })

  for (const handle of handles) await menu.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await menu.getByRole("button", { name: /^Done/ }).tap()
  await expect(menu).toBeHidden()
  const issues = page.getByTestId("issues")
  await expect(issues).toHaveCount(0)
  await expect(page.getByText("Write something or attach media.")).toHaveCount(0)
  await shot(page, "4-untouched")
  // The send button keeps saying why it is off.
  await expect(postNowButton(page)).toBeDisabled()
  expect(await postNowButton(page).getAttribute("title")).toContain("Write something or attach media.")

  await page.getByLabel("Text", { exact: true }).fill("x".repeat(600))
  await expect(issues.locator("li")).toHaveCount(1)
  await expect(issues.locator("li").first().getByRole("group")).toHaveAttribute("aria-label", handles.map((h) => `${h} on Test network`).join(", "))
  await shot(page, "5-over-limit")
})

phoneTest("the send bar steps aside while a text field has focus and returns on blur", async ({ phone: page, request }) => {
  await connectFake(request, unique("bar"))
  await page.goto("/compose")
  const bar = page.getByTestId("send-control")
  await expect(bar).toBeVisible()
  await shot(page, "6-bar-idle")
  const text = page.getByLabel("Text", { exact: true })
  await text.tap()
  await expect(text).toBeFocused()
  await expect(bar).toBeHidden()
  await shot(page, "7-bar-typing")
  // Hidden, not removed: the page keeps the room the bar takes, so nothing under it jumps.
  expect(await bar.evaluate((el) => el.previousElementSibling?.getBoundingClientRect().height ?? 0)).toBeGreaterThan(40)
  await text.blur()
  await expect(bar).toBeVisible()
})

phoneTest("Pick a time opens from its own button, above the send bar, without scrolling the page", async ({ phone: page, request }) => {
  const handles = [unique("when"), unique("when")]

  for (const handle of handles) await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill(Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join("\n"))
  await page.getByRole("button", { name: "Add recipient" }).tap()
  const menu = page.getByRole("dialog", { name: "Accounts and groups" })

  for (const handle of handles) await menu.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await menu.getByRole("button", { name: /^Done/ }).tap()
  await expect(menu).toBeHidden()
  await page.getByLabel("Text", { exact: true }).blur()
  // The first autosave gives the draft its address; scrolling before it lands would be undone by it.
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  const choose = page.getByTestId("time-trigger")
  await expect(choose).toBeInViewport()
  const scrolled = await page.evaluate(() => window.scrollY)
  await shot(page, "8-footer")
  await choose.tap()
  const panel = page.getByRole("dialog", { name: "When to post" })
  await expect(panel).toHaveAttribute("data-state", "open")
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
  expect(await page.evaluate(() => window.scrollY), "the page stayed where it was").toBe(scrolled)
  const field = page.getByLabel("Publish at")
  await expect(field).toBeVisible()
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
  await shot(page, "9-from-footer")
  const view = page.viewportSize()!
  const box = (await panel.boundingBox())!
  const button = (await choose.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(view.width)
  expect(box.y + box.height, "the panel sits above the button").toBeLessThanOrEqual(button.y)
  expect(button.y - (box.y + box.height), "and close to it").toBeLessThanOrEqual(12)
  expect(await panel.evaluate((el) => getComputedStyle(el).transformOrigin.split(" ")[1]), "growing from its bottom edge").not.toBe("0px")
  await field.fill("2030-06-01T09:30")
  await page.keyboard.press("Escape")
  await expect(panel).toBeHidden()
  await expect(page.getByTestId("send-time")).toHaveText(/^Sat Jun 1 09:30/)

  // With a time chosen the chevron of the split button opens the same panel above itself.
  const change = page.getByRole("button", { name: "Change time" })
  await change.tap()
  await expect(panel).toHaveAttribute("data-state", "open")
  const chevron = (await change.boundingBox())!
  const open = (await panel.boundingBox())!
  expect(chevron.y - (open.y + open.height), "above the chevron and close to it").toBeLessThanOrEqual(12)
})

phoneTest("a popover closes through a closing state, then leaves nothing clickable", async ({ phone: page, request }) => {
  await connectFake(request, unique("exit"))
  await page.goto("/compose")
  await page.getByRole("button", { name: "Add recipient" }).tap()
  const menu = page.getByRole("dialog", { name: "Accounts and groups" })
  await expect(menu).toHaveAttribute("data-state", "open")
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
  // Record every state the panel passes through, and how it looks while it leaves, on the panel itself.
  const panelSelector = "[data-slot=popover-content][aria-label='Accounts and groups']"
  await menu.evaluate((el) => {
    const states: Array<string> = []
    const opacity: Array<number> = []
    const blocked: Array<boolean> = []
    const probe = { states, opacity, blocked }
    new MutationObserver(() => states.push(el.dataset.state ?? "")).observe(el, { attributes: true, attributeFilter: ["data-state"] })

    const sample = () => {
      if (!el.matches(":popover-open")) return

      if (el.dataset.state === "closed") {
        const style = getComputedStyle(el)
        opacity.push(Number(style.opacity))
        blocked.push(style.pointerEvents === "none")
        el.dataset.probe = JSON.stringify(probe)
      }

      requestAnimationFrame(sample)
    }

    requestAnimationFrame(sample)
  })
  await page.keyboard.press("Escape")
  await expect(menu).toBeHidden()
  const left = page.locator(panelSelector)
  const probe = JSON.parse((await left.getAttribute("data-probe")) ?? "{}")
  expect(probe.states, "a closing state before removal").toEqual(["closed"])
  expect(probe.opacity.length, "frames drawn while it left").toBeGreaterThan(0)
  expect(Math.min(...probe.opacity), "it fades").toBeLessThan(1)
  expect(probe.blocked.every(Boolean), "nothing in it takes a tap while it leaves").toBe(true)
  expect(await left.evaluate((el) => el.matches(":popover-open")), "left the top layer").toBe(false)

  // Reduced motion keeps the fade and drops the movement.
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.getByRole("button", { name: "Add recipient" }).tap()
  await expect(menu).toHaveAttribute("data-state", "open")
  await menu.evaluate((el) => {
    new MutationObserver(() => {
      if (el.dataset.state === "closed") el.dataset.reducedScale = getComputedStyle(el).scale
    }).observe(el, { attributes: true, attributeFilter: ["data-state"] })
  })
  await page.keyboard.press("Escape")
  await expect(menu).toBeHidden()
  await expect(left, "no scaling under reduced motion").toHaveAttribute("data-reduced-scale", "none")
})

/** Eight recipients (one handle of 60+ characters), the shared text and one account's own text both over the limit, and a reply. */
const crowd = async (page: Page, request: Parameters<typeof connectFake>[0]) => {
  const handles = [unique("very-long-handle-".padEnd(60, "x")), ...Array.from({ length: 7 }, () => unique("crowd"))]

  for (const handle of handles) await connectFake(request, handle)
  await page.goto("/compose")
  await addAccounts(page, ...handles)
  await page.getByLabel("Text", { exact: true }).fill("x".repeat(600))
  await customizeFor(page, new RegExp(handles[1]!))
  await page.getByRole("tabpanel").getByLabel(new RegExp(`^Text for .*${handles[1]}`)).fill("z".repeat(700))
  await page.getByRole("tab", { name: "Shared" }).click()
  await page.getByRole("button", { name: "Add reply" }).click()
  await page.getByLabel("Reply 1", { exact: true }).fill("a reply")
  await page.getByLabel("Reply 1", { exact: true }).blur()

  return handles
}

/** Whether any two of the boxes cross: rows of one list may touch at an edge but never overlap. */
const overlapping = (boxes: ReadonlyArray<{ x: number; y: number; width: number; height: number }>) =>
  boxes.some((a, i) => boxes.slice(i + 1).some((b) => a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1))

const checkCrowd = async (page: Page, handles: ReadonlyArray<string>) => {
  const row = page.getByTestId("to-row")
  const chips = row.locator("[data-recipient-chip]")
  await expect(chips).toHaveCount(8)
  const visibleChips = row.locator("[data-recipient-chip]:visible")
  const visibleCount = await visibleChips.count()

  const chipBoxes = await visibleChips.evaluateAll((els) => els.map((el) => {
    const box = el.getBoundingClientRect()
    const inner = [...el.children].map((child) => child.getBoundingClientRect())

    return { box: { x: box.x, y: box.y, width: box.width, height: box.height }, held: inner.every((c) => c.top >= box.top - 1 && c.bottom <= box.bottom + 1 && c.left >= box.left - 1 && c.right <= box.right + 1) }
  }))

  expect(chipBoxes.map((c) => c.held), "each chip holds its logo, handle and remove button").toEqual(chipBoxes.map(() => true))
  expect(overlapping(chipBoxes.map((c) => c.box)), "chips do not overlap").toBe(false)
  expect(Math.max(...chipBoxes.map((c) => c.box.x + c.box.width)), "chips stay on screen").toBeLessThanOrEqual(page.viewportSize()!.width)

  if (visibleCount < handles.length) await expect(row.getByRole("button", { name: `${handles.length - visibleCount} more ${handles.length - visibleCount === 1 ? "account" : "accounts"}` })).toBeVisible()
  else await expect(row.getByRole("button", { name: /^\d+ more accounts?$/ })).toHaveCount(0)

  for (const { box } of chipBoxes) expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)

  const issues = page.getByTestId("issues").locator("li")
  await expect(issues).toHaveCount(2)

  const rows = await issues.evaluateAll((els) => els.map((el) => {
    const box = el.getBoundingClientRect()
    const [dot, words, who] = [el.querySelector("i"), el.querySelector("span"), el.querySelector("[role=group]")]

    return { box: { x: box.x, y: box.y, width: box.width, height: box.height }, marked: dot !== null, leads: words !== null && who !== null && !!(words.compareDocumentPosition(who) & Node.DOCUMENT_POSITION_FOLLOWING), fits: el.scrollWidth <= el.clientWidth }
  }))

  expect(rows.map((r) => r.marked), "every problem has a mark").toEqual([true, true])
  expect(rows.map((r) => r.leads), "the problem comes before its accounts").toEqual([true, true])
  expect(rows.map((r) => r.fits), "no problem runs past its row").toEqual([true, true])
  expect(overlapping(rows.map((r) => r.box)), "problems do not overlap").toBe(false)
  await expect(page.getByTestId("issues").getByRole("group").first()).toHaveAttribute("aria-label", expect.stringContaining(handles[0]!))
}

phoneTest("a crowded draft keeps chips, versions and problems inside their boxes at 390 and at 1440", async ({ phone: page, request }) => {
  const handles = await crowd(page, request)
  await checkCrowd(page, handles)
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot(page, "10-crowd-top")
  await page.getByTestId("issues").scrollIntoViewIfNeeded()
  await shot(page, "11-crowd-problems")

  // The same draft, widened in place: nothing in the composer changes place by width.
  await page.setViewportSize({ width: 1440, height: 900 })
  await checkCrowd(page, handles)
  await shot(page, "12-crowd-1440")
})
