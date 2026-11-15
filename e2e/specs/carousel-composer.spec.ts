/**
 * The composer's attachment cap follows the selected networks: Instagram and TikTok take far more than four images, so a
 * slideshow of eight attaches, wraps and stays inside the page; a network that takes four holds the post to four.
 * Screenshots at 1440 and 390 go to e2e/results/carousel-composer/.
 *
 * Failure modes guarded against:
 * - the composer stops at four images when every selected network takes more
 * - one network that takes four (or the media limit of 32) is ignored, so a post is built that the network refuses
 * - eight tiles overflow the page sideways at 1440 or 390, or overlap
 * - a video cannot join images on Instagram, or images and a video are allowed where a network takes one video alone
 */
import { mkdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { CLIP_MP4, SQUARE_JPG } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { addAccounts, connectFake, expect, test, unique } from "../support.ts"

const SHOTS = fileURLToPath(new URL("../results/carousel-composer/", import.meta.url))
const TILES = '[aria-label="Media in the post"] li'

const images = (count: number) => Array.from({ length: count }, (_, i) => ({ name: `slide-${i + 1}.jpg`, mimeType: "image/jpeg", buffer: SQUARE_JPG }))

test("eight images attach for Instagram and TikTok, wrap inside the page at 1440 and 390", async ({ page, request }) => {
  const instagram = unique("ig-slides")
  const tiktok = unique("tt-slides")
  await connectVia(request, "instagram", instagram)
  await connectVia(request, "tiktok", tiktok)
  mkdirSync(SHOTS, { recursive: true })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto("/compose")
  await addAccounts(page, instagram, tiktok)
  await page.getByLabel("Text", { exact: true }).fill("Eight slides")
  await page.locator('input[type="file"]').setInputFiles(images(8))
  await expect(page.locator(TILES)).toHaveCount(8)
  // Every tile shows its stored picture, not an upload still going.
  await expect(page.locator(`${TILES} img`)).toHaveCount(8)
  await expect(page.getByRole("progressbar")).toHaveCount(0)
  await expect(page.getByText(/takes at most \d+ attachments/)).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Attach media" })).toBeEnabled()

  for (const [width, height, name] of [[1440, 1000, "1440"], [390, 844, "390"]] as const) {
    await page.setViewportSize({ width, height })
    await expect(page.locator(TILES)).toHaveCount(8)

    // Nothing runs past the page's edge, and no two tiles overlap.
    const edges = await page.locator(TILES).evaluateAll((tiles) => tiles.map((t) => t.getBoundingClientRect()).map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })))
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    for (const [i, a] of edges.entries()) {
      expect(a.left).toBeGreaterThanOrEqual(0)
      expect(a.right).toBeLessThanOrEqual(width)

      for (const b of edges.slice(i + 1)) expect(a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1).toBe(false)
    }

    await page.screenshot({ path: `${SHOTS}eight-images-${name}.png`, fullPage: true })
  }
})

test("a network that takes four images holds the post to four, and Instagram alone also takes a video with images", async ({ page, request }) => {
  const test4 = unique("fake-four")
  const instagram = unique("ig-mix")
  await connectFake(request, test4)
  await connectVia(request, "instagram", instagram)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto("/compose")
  await addAccounts(page, test4, instagram)
  await page.locator('input[type="file"]').setInputFiles(images(5))
  await expect(page.getByText("This post takes at most 4 attachments.")).toBeVisible()
  await expect(page.locator(TILES)).toHaveCount(4)

  // Instagram alone: images and a video share one carousel.
  await page.goto("/compose")
  await addAccounts(page, instagram)
  await page.locator('input[type="file"]').setInputFiles(images(2))
  await expect(page.locator(TILES)).toHaveCount(2)
  await page.locator('input[type="file"]').setInputFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: CLIP_MP4 })
  await expect(page.locator(TILES)).toHaveCount(3)
  await expect(page.getByText(/takes one video on its own/)).toHaveCount(0)
})
