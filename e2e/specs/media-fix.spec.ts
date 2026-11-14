/**
 * A network that refuses the media says so where it shows the post, and the fix is right there.
 *
 * Failure modes guarded against:
 * - TikTok with an image says both "takes video only" and an image size limit of 0 KB
 * - "Add video" opens no picker, or a second upload path with its own limits
 * - the chosen video lands in the shared media, so X loses its image
 * - the video is not on TikTok's version, or the problem stays
 * - "Use for all accounts" leaves the video on the account only, or keeps the old shared image
 * - the phone preview has no way to add the video
 */
import { addAccounts, expect, test, unique, type Page } from "../support.ts"
import { CLIP_MP4, SQUARE_JPG } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"

const previewFor = (page: Page, channelId: string) => page.getByTestId(`preview-${channelId}`)

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`Add video from a TikTok preview attaches it to TikTok only, and Use for all accounts shares it at ${viewport.width}`, async ({ page, request }) => {
    const x = unique("fix-x")
    const tt = unique("fix-tt")
    const xId = await connectVia(request, "x", x)
    const ttId = await connectVia(request, "tiktok", tt)
    await page.addInitScript(() => localStorage.setItem("j-post.previews-compare", "1"))
    await page.setViewportSize(viewport)
    await page.goto("/compose")
    await addAccounts(page, x, tt)
    await page.getByLabel("Text", { exact: true }).fill("Harbour walk, first light.")
    await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
    await page.getByRole("button", { name: "Use image" }).click()

    const tiktok = previewFor(page, ttId)
    // One message per problem: TikTok takes no images, so no size limit is quoted for one.
    await expect(tiktok.getByText("TikTok takes video only.")).toBeVisible()
    await expect(page.getByText(/0 KB/)).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath(`before-${viewport.width}.png`) })

    const chooser = page.waitForEvent("filechooser")
    await tiktok.getByRole("button", { name: "Add video" }).click()
    await (await chooser).setFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: CLIP_MP4 })
    await page.getByRole("button", { name: "Use video" }).click()

    await expect(page.getByTestId(`variant-media-${ttId}`)).toContainText("Only this account gets the media below.")
    await expect(tiktok.getByRole("button", { name: "Add video" })).toHaveCount(0)
    await expect(tiktok.getByText("TikTok takes video only.")).toHaveCount(0)
    await expect(previewFor(page, xId).locator("img, video")).toHaveCount(1)
    await expect(previewFor(page, xId).locator("video")).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath(`own-${viewport.width}.png`) })

    await tiktok.getByRole("button", { name: "Use for all accounts" }).click()
    await expect(tiktok.getByRole("button", { name: "Use for all accounts" })).toHaveCount(0)
    await expect(page.getByTestId(`variant-media-${ttId}`)).toContainText("Posts the shared media.")
    await expect(previewFor(page, xId).locator("video")).toHaveCount(1)
  })
}

test("the composer's problem list offers Add video too", async ({ page, request }) => {
  const tt = unique("fix-list")
  await connectVia(request, "tiktok", tt)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await addAccounts(page, tt)
  await page.getByLabel("Text", { exact: true }).fill("No clip yet.")
  const issues = page.getByTestId("issues")
  await expect(issues).toContainText("TikTok needs a video.")
  const chooser = page.waitForEvent("filechooser")
  await issues.getByRole("button", { name: "Add video" }).click()
  await (await chooser).setFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: CLIP_MP4 })
  await page.getByRole("button", { name: "Use video" }).click()
  await expect(issues.getByText("TikTok needs a video.")).toHaveCount(0)
})
