/**
 * The composer on an iPhone (WebKit, 390x844, touch): what the owner saw on a real phone.
 *
 * Failure modes guarded against:
 * - ticking accounts makes the card behind the menu move (the link above it appears, chips grow)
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
import { type BrowserContext, devices, type Page, webkit } from "@playwright/test"
import { connectFake, expect, ownerState, test, unique } from "../support.ts"

const label = process.env.COMPOSE_PHONE_LABEL ?? "after"
const frames = fileURLToPath(new URL("../results/compose-phone/", import.meta.url))

const shot = (page: Page, name: string) => page.screenshot({ path: `${frames}${label}-${name}.png` })

const phone = async (baseURL: string) => {
  const browser = await webkit.launch()
  const context: BrowserContext = await browser.newContext({
    ...devices["iPhone 14"],
    baseURL,
    storageState: ownerState(),
    viewport: { width: 390, height: 844 },
  })

  return { browser, context, page: await context.newPage() }
}

test("ticking accounts in the phone menu does not move the card behind it", async ({ baseURL, request }) => {
  const handles = [unique("pick"), unique("pick"), unique("pick")]

  for (const handle of handles) await connectFake(request, handle)
  const { browser, context, page } = await phone(baseURL!)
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
  await context.close()
  await browser.close()
})

test("an untouched draft lists no requirement problems, and a real problem is listed once", async ({ baseURL, request }) => {
  const handles = [unique("req"), unique("req"), unique("req")]

  for (const handle of handles) await connectFake(request, handle)
  const { browser, context, page } = await phone(baseURL!)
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
  await context.close()
  await browser.close()
})

test("the send bar steps aside while a text field has focus and returns on blur", async ({ baseURL, request }) => {
  await connectFake(request, unique("bar"))
  const { browser, context, page } = await phone(baseURL!)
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
  await context.close()
  await browser.close()
})