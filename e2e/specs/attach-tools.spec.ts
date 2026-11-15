/**
 * Choosing a picture with the paperclip attaches it at once; its tools open only when its thumbnail is tapped.
 *
 * Failure modes guarded against:
 * - a "Use image" step still stands between the file and the post
 * - View, Crop or the alt field show before the thumbnail is tapped
 * - Remove waits behind the thumbnail's tools, or disappears when they close, instead of staying on the tile
 * - the thumbnail loses the reminder that its alt text is missing or still being written
 * - a second tap leaves the tools open
 * - a crop from the tools replaces the picture but loses its place or alt text
 */
import { connectFake, expect, test, unique } from "../support.ts"
import { SQUARE_JPG } from "../fixtures.ts"

test("a picked picture is attached without a step and its tools open from the thumbnail", async ({ page, request }) => {
  await connectFake(request, unique("attach"))
  await page.goto("/compose")
  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })

  await expect(page.getByRole("button", { name: "Use image" })).toHaveCount(0)
  await expect(page.locator('[aria-label="Media in the post"] li img')).toHaveCount(1)
  await expect(page.getByTestId("media-editor")).toHaveCount(0)

  const thumbnail = page.getByRole("button", { name: "Edit image 1" })
  await expect(thumbnail).toHaveAttribute("aria-expanded", "false")

  await expect(page.getByRole("button", { name: "Remove image 1" })).toBeVisible()
  await expect(page.getByRole("button", { name: "View image 1" })).toHaveCount(0)
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveCount(0)
  await page.screenshot({ path: "results/ux-pass/attach/attached.png" })

  await thumbnail.click()
  await expect(thumbnail).toHaveAttribute("aria-expanded", "true")
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveValue("A fake description of the image.")
  await expect(page.getByRole("combobox", { name: "Crop" })).toBeVisible()
  await expect(page.getByRole("button", { name: "View image 1" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Remove image 1" })).toBeVisible()
  await page.screenshot({ path: "results/ux-pass/attach/tools-open.png" })

  await page.getByRole("combobox", { name: "Crop" }).selectOption({ label: "Square (1:1)" })
  await expect(page.locator('[aria-label="Media in the post"] li img')).toHaveCount(1)
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveValue("A fake description of the image.")

  await thumbnail.click()
  await expect(page.getByRole("button", { name: "View image 1" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Remove image 1" })).toBeVisible()

  await page.getByRole("button", { name: "Remove image 1" }).click()
  await expect(page.locator('[aria-label="Media in the post"] li')).toHaveCount(0)
})

test("the thumbnail carries a reminder while the alt text is missing and a phone tap opens the tools", async ({ browser, baseURL, request }) => {
  await connectFake(request, unique("attach-phone"))
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL })
  const page = await context.newPage()
  await page.goto("/compose")
  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })

  const thumbnail = page.getByRole("button", { name: "Edit image 1" })
  await expect(thumbnail).toBeVisible()
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveCount(0)
  await thumbnail.tap()
  const alt = page.getByRole("textbox", { name: "Alt text" })
  // The fake describer answers after the tools open; clearing before it lands is overwritten by its text.
  await expect(alt).toHaveValue("A fake description of the image.")
  await alt.fill("")
  await expect(thumbnail.getByTestId("alt-reminder")).toHaveText("No alt")
  await page.screenshot({ path: "results/ux-pass/attach/phone-tools.png" })
  await context.close()
})
