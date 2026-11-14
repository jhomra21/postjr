/**
 * "Choose a time" in the phone's send bar, tapped with the page scrolled to its
 * foot, where the When control sits far above the screen.
 *
 * Failure modes guarded against:
 * - the When panel opens attached to a control that is off screen, so the person sees nothing happen
 * - the panel opens in view but part of it, or its date and time field, sits outside the visible area
 * - the panel covers the send bar's button or the field is too small to tap
 * - the field cannot take a time: the time chosen is not what the button then says
 */
import { fileURLToPath } from "node:url"
import { addAccounts, connectFake, expect, ownerState, test, unique } from "../support.ts"

test("tapping Choose a time at the foot of the page opens the When panel in view, and a time can be chosen", async ({ browser, baseURL, request }) => {
  const handle = unique("foot")
  const more = [unique("foot"), unique("foot"), unique("foot")]
  await connectFake(request, handle)

  for (const other of more) await connectFake(request, other)

  const context = await browser.newContext({ baseURL, storageState: ownerState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill(Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join("\n"))
  await addAccounts(page, handle, ...more)
  // The previews are open by default at this height, which is what makes the page long.
  await expect(page.getByRole("button", { name: /^Preview/ })).toHaveAttribute("aria-expanded", "true")
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  const choose = page.getByRole("button", { name: "Choose a time", exact: true })
  await expect(choose).toBeInViewport()
  const when = page.getByTestId("send-time")
  expect(await when.evaluate((el) => el.getBoundingClientRect().bottom), "the When control starts above the screen").toBeLessThan(0)
  // CHOOSE_TIME_LABEL=before keeps the screenshots of a run on the unfixed code beside the fixed ones.
  const dir = fileURLToPath(new URL(`../results/choose-time/${process.env.CHOOSE_TIME_LABEL ?? "after"}`, import.meta.url))
  await page.screenshot({ path: `${dir}-1-scrolled.png` })

  await choose.tap()
  const panel = page.getByRole("dialog", { name: "When to post" })
  await expect(panel).toBeVisible()
  await page.getByRole("radio", { name: "Schedule…" }).check()
  const field = page.getByLabel("Publish at")
  await expect(field).toBeVisible()
  await expect(panel).toHaveAttribute("data-state", "open")
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))

  const inside = (box: { x: number; y: number; width: number; height: number }) => {
    const view = page.viewportSize()!

    return box.x >= 0 && box.y >= 0 && box.x + box.width <= view.width && box.y + box.height <= view.height
  }

  const panelBox = (await panel.boundingBox())!
  const fieldBox = (await field.boundingBox())!
  await page.screenshot({ path: `${dir}-2-tapped.png` })
  expect(inside(panelBox), `panel ${JSON.stringify(panelBox)} is inside the screen`).toBe(true)
  expect(inside(fieldBox), `field ${JSON.stringify(fieldBox)} is inside the screen`).toBe(true)
  expect(fieldBox.height).toBeGreaterThanOrEqual(44)

  await field.fill("2030-06-01T09:30")
  await page.getByRole("button", { name: "Tomorrow 9:00" }).tap()
  await field.fill("2030-06-01T09:30")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("button", { name: /^Schedule · Sat 09:30$/ })).toBeVisible()
  await context.close()
})
