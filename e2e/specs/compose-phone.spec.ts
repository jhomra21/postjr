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
 * - Choose a time scrolls the page to the When control instead of opening beside its own button
 * - a panel taller or wider than the screen, or a date field that takes no time
 * - a popover that vanishes with no closing state, or stays clickable after it closes
 *
 * COMPOSE_PHONE_LABEL=before keeps the frames of a run on unfixed code beside the fixed ones.
 */
import { fileURLToPath } from "node:url"
import { devices, type Page, webkit } from "@playwright/test"
import { connectFake, expect, ownerState, test, unique } from "../support.ts"

const label = process.env.COMPOSE_PHONE_LABEL ?? "after"
const frames = fileURLToPath(new URL("../results/compose-phone/", import.meta.url))

const shot = (page: Page, name: string) => page.screenshot({ path: `${frames}${label}-${name}.png` })

/** An iPhone-sized WebKit page signed in as the owner. The browser closes even when an assertion fails, so a failure ends the test instead of hanging it. */
const phoneTest = test.extend<{ phone: Page }>({
  phone: async ({ baseURL }, use) => {
    const browser = await webkit.launch()

    try {
      const context = await browser.newContext({ ...devices["iPhone 14"], baseURL, storageState: ownerState(), viewport: { width: 390, height: 844 } })
      await use(await context.newPage())
    } finally {
      await browser.close()
    }
  },
})

phoneTest("ticking accounts in the phone menu does not move the card behind it", async ({ phone: page, request }) => {
  const handles = [unique("pick"), unique("pick"), unique("pick")]

  for (const handle of handles) await connectFake(request, handle)
  await page.goto("/compose")
  const row = page.getByTestId("to-row")
  await expect(row).toBeVisible()
  const top = async () => (await row.boundingBox())!.y
  const start = await top()
  await page.getByRole("button", { name: /Choose accounts/ }).tap()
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
  }

  await menu.getByRole("button", { name: /^Done/ }).tap()
  await expect(menu).toBeHidden()

  for (const handle of handles) await expect(row.getByRole("button", { name: /Add recipient/ }).getByText(handle, { exact: true })).toBeVisible()
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
  await shot(page, "3-closed")

  // "To", the chips and the add control are one group: the label sits against the first chip, and the add control follows the last chip or starts a line under the first.
  const trigger = row.getByRole("button", { name: /Add recipient/ })
  const to = (await trigger.getByText("To", { exact: true }).boundingBox())!
  const chips = trigger.locator("span.border-control")
  const first = (await chips.first().boundingBox())!
  const last = (await chips.last().boundingBox())!
  const add = (await trigger.locator("span.border-dashed").boundingBox())!
  expect(first.x - (to.x + to.width), "the label sits against the first chip").toBeLessThanOrEqual(12)

  if (add.y > last.y + 1) expect(Math.abs(add.x - first.x), "a wrapped add control starts under the first chip").toBeLessThanOrEqual(1)
  else expect(add.x - (last.x + last.width), "the add control follows the last chip").toBeLessThanOrEqual(12)
})

phoneTest("with one account the To row is one line: the label, the chip and the add control", async ({ phone: page, request }) => {
  const handle = unique("one")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByRole("button", { name: /Choose accounts/ }).tap()
  const menu = page.getByRole("dialog", { name: "Accounts and groups" })
  await menu.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await menu.getByRole("button", { name: /^Done/ }).tap()
  await expect(menu).toBeHidden()
  const row = page.getByTestId("to-row")
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(48)
  await shot(page, "3b-one-account")
})

phoneTest("an untouched draft lists no requirement problems, and a real problem is listed once", async ({ phone: page, request }) => {
  const handles = [unique("req"), unique("req"), unique("req")]

  for (const handle of handles) await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByRole("button", { name: /Choose accounts/ }).tap()
  const menu = page.getByRole("dialog", { name: "Accounts and groups" })

  for (const handle of handles) await menu.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await menu.getByRole("button", { name: /^Done/ }).tap()
  await expect(menu).toBeHidden()
  const issues = page.getByTestId("issues")
  await expect(issues).toHaveCount(0)
  await expect(page.getByText("Write something or attach media.")).toHaveCount(0)
  await shot(page, "4-untouched")
  // The send button keeps saying why it is off.
  await expect(page.getByRole("button", { name: "Choose a time" })).toBeDisabled()
  expect(await page.getByRole("button", { name: "Choose a time" }).getAttribute("title")).toContain("Write something or attach media.")

  await page.getByLabel("Text", { exact: true }).fill("x".repeat(600))
  await expect(issues.locator("li")).toHaveCount(1)
  await expect(issues.locator("li").first()).toContainText(handles.join(", "))
  await shot(page, "5-over-limit")
})

phoneTest("the send bar steps aside while a text field has focus and returns on blur", async ({ phone: page, request }) => {
  await connectFake(request, unique("bar"))
  await page.goto("/compose")
  const bar = page.getByTestId("send-bar")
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

phoneTest("Choose a time opens from its own button, above the send bar, without scrolling the page", async ({ phone: page, request }) => {
  const handles = [unique("when"), unique("when")]

  for (const handle of handles) await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill(Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join("\n"))
  await page.getByRole("button", { name: /Choose accounts/ }).tap()
  const menu = page.getByRole("dialog", { name: "Accounts and groups" })

  for (const handle of handles) await menu.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await menu.getByRole("button", { name: /^Done/ }).tap()
  await expect(menu).toBeHidden()
  await page.getByLabel("Text", { exact: true }).blur()
  // The first autosave gives the draft its address; scrolling before it lands would be undone by it.
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  const choose = page.getByRole("button", { name: "Choose a time", exact: true })
  await expect(choose).toBeInViewport()
  const scrolled = await page.evaluate(() => window.scrollY)
  await shot(page, "8-footer")
  await choose.tap()
  const panel = page.getByRole("dialog", { name: "When to post" })
  await expect(panel).toHaveAttribute("data-state", "open")
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
  expect(await page.evaluate(() => window.scrollY), "the page stayed where it was").toBe(scrolled)
  await page.getByRole("radio", { name: /Schedule/ }).check()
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
  await expect(page.getByRole("button", { name: /^Schedule · Sat 09:30$/ })).toBeVisible()

  // The When control in the page opens the same panel beside itself.
  await page.getByTestId("send-time").evaluate((el) => el.scrollIntoView({ block: "center" }))
  await page.getByTestId("send-time").tap()
  await expect(panel).toHaveAttribute("data-state", "open")
  const pill = (await page.getByTestId("send-time").boundingBox())!
  const open = (await panel.boundingBox())!
  expect(Math.min(Math.abs(open.y - (pill.y + pill.height)), Math.abs(open.y + open.height - pill.y)), "next to the pill").toBeLessThanOrEqual(12)
})

phoneTest("a popover closes through a closing state, then leaves nothing clickable", async ({ phone: page, request }) => {
  await connectFake(request, unique("exit"))
  await page.goto("/compose")
  await page.getByRole("button", { name: /Choose accounts/ }).tap()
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
  await page.getByRole("button", { name: /Choose accounts/ }).tap()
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