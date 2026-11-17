/**
 * A network that refuses the media says so where it shows the post, and the fix is right there.
 *
 * Failure modes guarded against:
 * - a TikTok post with no media quotes an image size limit, or says nothing about what it needs
 * - "Add image or video" opens no picker, or a second upload path with its own limits
 * - the chosen video lands in the shared media, so X gets it too
 * - the video is not on TikTok's version, or the problem stays
 * - "Use for all accounts" leaves the video on the account only
 * - the phone preview has no way to add the media
 */
import { addAccounts, expect, freshUser, test, unique, type Page } from "../support.ts"
import { CLIP_MP4 } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"

const previewFor = (page: Page, channelId: string) => page.getByTestId(`preview-${channelId}`)

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`Add image or video from a TikTok preview attaches it to TikTok only, and Use for all accounts shares it at ${viewport.width}`, async ({ browser, baseURL }) => {
    // Its own workspace: the picker lists every account the others made, and the one this test picks can sit far down it.
    const { context, request, page } = await freshUser(browser, baseURL!)
    const x = unique("fix-x")
    const tt = unique("fix-tt")
    const xId = await connectVia(request, "x", x)
    const ttId = await connectVia(request, "tiktok", tt)
    await page.addInitScript(() => localStorage.setItem("j-post.previews-compare", "1"))
    await page.setViewportSize(viewport)
    await page.goto("/compose")
    await addAccounts(page, x, tt)
    await page.getByLabel("Text", { exact: true }).fill("Harbour walk, first light.")

    const tiktok = previewFor(page, ttId)
    // TikTok needs media and says so once; no image size limit is quoted for a post with none.
    await expect(tiktok.getByText("TikTok needs an image or a video.")).toBeVisible()
    await expect(page.getByText(/0 KB/)).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath(`before-${viewport.width}.png`) })

    const chooser = page.waitForEvent("filechooser")
    await tiktok.getByRole("button", { name: "Add image or video" }).click()
    await (await chooser).setFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: CLIP_MP4 })

    await expect(page.getByTestId(`variant-${ttId}`)).toContainText("and its own media.")
    await expect(tiktok.getByRole("button", { name: "Add image or video" })).toHaveCount(0)
    await expect(tiktok.getByText("TikTok needs an image or a video.")).toHaveCount(0)
    await expect(previewFor(page, xId).locator("img, video")).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath(`own-${viewport.width}.png`) })

    await tiktok.getByRole("button", { name: "Use for all accounts" }).click()
    await expect(tiktok.getByRole("button", { name: "Use for all accounts" })).toHaveCount(0)
    await expect(page.getByTestId(`variant-${ttId}`)).toContainText("Posts the shared text and media.")
    await expect(previewFor(page, xId).locator("video")).toHaveCount(1)
    await context.close()
  })
}

test("the composer's problem list offers Add image or video too", async ({ browser, baseURL }) => {
  const { context, request, page } = await freshUser(browser, baseURL!)
  const tt = unique("fix-list")
  await connectVia(request, "tiktok", tt)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await addAccounts(page, tt)
  await page.getByLabel("Text", { exact: true }).fill("No clip yet.")
  const issues = page.getByTestId("issues")
  await expect(issues).toContainText("TikTok needs an image or a video.")
  const chooser = page.waitForEvent("filechooser")
  await issues.getByRole("button", { name: "Add image or video" }).click()
  await (await chooser).setFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: CLIP_MP4 })
  await expect(issues.getByText("TikTok needs an image or a video.")).toHaveCount(0)
  await context.close()
})
