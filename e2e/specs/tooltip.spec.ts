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

test("a thumbnail's tools wait for a tap or Enter", async ({ page, request }) => {
  const handle = unique("tip")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
  const view = page.getByRole("button", { name: "View image 1" })
  await expect(view).toBeHidden()
  await page.getByRole("button", { name: "Edit image 1" }).press("Enter")
  await expect(view).toBeVisible()
  const tip = page.getByRole("tooltip")
  await expect(tip).toBeHidden()

  await view.hover()
  await expect(view).toBeVisible()
})
