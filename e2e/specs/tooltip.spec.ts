/**
 * Tooltips (apps/web/src/ui/tooltip.tsx) say the same thing on hover and on keyboard focus.
 *
 * Failure modes guarded against:
 * - the tip is hover-only, so a keyboard user never sees it
 * - the tip does not hide when the pointer leaves
 * - the trigger is not linked to the tip (no aria-describedby)
 */
import { readFileSync } from "node:fs"
import { connectFake, expect, test, unique } from "../support.ts"

const JPG = readFileSync(new URL("../fixtures/square.jpg", import.meta.url))

test("the media buttons' tooltips show on hover and on keyboard focus", async ({ page, request }) => {
  const handle = unique("tip")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: JPG })
  await page.getByRole("button", { name: "Use image" }).click()
  const remove = page.getByRole("button", { name: "Remove image" })
  await expect(remove).toBeVisible()
  const tip = page.getByRole("tooltip")
  await expect(tip).toBeHidden()

  await remove.hover()
  await expect(tip).toHaveText("Remove image")
  expect(await remove.getAttribute("aria-describedby")).toBe(await tip.getAttribute("id"))
  await page.screenshot({ path: test.info().outputPath("tooltip-hover.png") })
  await page.mouse.move(0, 0)
  await expect(tip).toBeHidden()

  // The alt text field is the control before the media buttons; the two disabled move buttons are skipped.
  await page.getByLabel("Alt text").click()
  await page.keyboard.press("Tab")
  await expect(remove).toBeFocused()
  await expect(tip).toHaveText("Remove image")
})
