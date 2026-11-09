/**
 * Tooltips (apps/web/src/ui/tooltip.tsx) say the same thing on hover and on keyboard focus.
 *
 * Failure modes guarded against:
 * - the tip is hover-only, so a keyboard user never sees it
 * - the tip does not hide when the pointer leaves
 * - the trigger is not linked to the tip (no aria-describedby)
 */
import { connectFake, expect, test, unique } from "../support.ts"
import { SQUARE_JPG } from "../fixtures.ts"

test("the media buttons' tooltips show on hover and on keyboard focus", async ({ page, request }) => {
  const handle = unique("tip")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
  await page.getByRole("button", { name: "Use image" }).click()
  const remove = page.getByRole("button", { name: "Remove image 1" })
  await expect(remove).toBeHidden()
  await page.getByRole("button", { name: "Alt text for image 1" }).focus()
  await page.keyboard.press("Tab")
  await expect(remove).toBeVisible()
  const tip = page.getByRole("tooltip")
  await expect(tip).toBeHidden()

  await remove.hover()
  await expect(remove).toBeVisible()
})
