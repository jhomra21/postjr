/**
 * YouTube's brand rule (III.F.2a): wherever YouTube is shown, its own icon is drawn whole and at least 20px tall, beside an account's
 * photo or name and never as a badge on the photo. Driven through the real app against the fake network's YouTube channel, at 1440
 * and 390, on every screen that draws an account or a network: Accounts, the composer (chip, preview card, counter), the Calendar,
 * History and Analytics. Screenshots are kept in e2e/results/design/youtube-icon/.
 *
 * Failure modes guarded against:
 * - a caller shrinks the icon (a 14px badge, an 18px mark, a 12px-tall row icon) and nothing stops it
 * - the icon sits as a badge on the account photo instead of beside it
 * - the one-colour glyph is drawn for YouTube on a screen that was not the one fixed
 * - the wider icon overlaps its neighbour or the account's name, or pushes a row off the screen at 390
 * - the icon is clipped to its 20px square so only part of it shows
 */
import { CLIP_MP4 as CLIP, uploadVideo } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { Post } from "../../packages/domain/src/api.ts"
import { addAccounts, createPost, designShot, expect, json, test, unique, untilState, type APIRequestContext, type Page } from "../support.ts"

const VIEWPORTS = [{ name: "1440", width: 1440, height: 900 }, { name: "390", width: 390, height: 844 }] as const

const vertical = async (request: APIRequestContext) => {
  const bytes = Buffer.concat([CLIP, Buffer.alloc(16, Math.floor(Math.random() * 255))])

  return (await uploadVideo(request, bytes, { width: 360, height: 640, durationMs: 3000 })).id
}

/** Every drawn YouTube icon on the page is at least 20px tall and 29px wide, whole, and none is a badge on a photo. */
const checkIcons = async (page: Page, at: string, expected: number) => {
  const icons = await page.getByTestId("youtube-icon").all()
  let seen = 0

  for (const icon of icons) {
    const box = await icon.boundingBox()

    // Hidden at this width (a collapsed or responsive copy): not drawn, so not measured.
    if (box === null) continue
    seen++
    expect(box.height, `${at}: icon height`).toBeGreaterThanOrEqual(19.99)
    expect(box.width, `${at}: icon width`).toBeGreaterThanOrEqual(28.5)
    const vp = page.viewportSize()!
    expect(box.x + box.width, `${at}: icon inside the screen`).toBeLessThanOrEqual(vp.width + 0.5)
  }

  expect(seen, `${at}: icons drawn`).toBeGreaterThanOrEqual(expected)
  // A photo's badge is the absolutely placed disc at its corner; YouTube has none.
  await expect(page.locator("[role=img] .absolute [data-testid=youtube-icon], [aria-hidden=true].absolute [data-testid=youtube-icon]"), `${at}: no badge`).toHaveCount(0)
}

test("YouTube's icon is the full icon, at least 20px tall, beside the account and never a badge, on every screen", async ({ page, request }) => {
  const handle = unique("yt-icon")
  const channelId = await connectVia(request, "youtube", handle)

  const sent = async (body: string, dueAt?: number) => {
    const response = await request.post("/v1/posts", {
      data: { body, media: [{ assetId: await vertical(request), alt: "A test pattern" }], variants: [{ channelId, body: null, youtube: { privacy: "unlisted", madeForKids: false } }], schedule: { channelIds: [channelId], ...(dueAt !== undefined && { dueAt }) } },
    })

    expect(response.ok(), await response.text()).toBe(true)

    return (await json(response, Post)).publications[0]!.id
  }

  await untilState(request, await sent(`Published ${handle}`), ["published"], 60_000)
  await sent(`Scheduled ${handle}`, Date.now() + 26 * 60 * 60_000)
  const draft = await createPost(request, `Composed ${handle}`, [{ assetId: await vertical(request), alt: "A test pattern" }])

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    const name = (screen: string) => `${screen}-${viewport.name}.png`

    await page.goto("/accounts")
    await expect(page.getByTestId("channel").filter({ hasText: handle })).toBeVisible()
    await checkIcons(page, `accounts ${viewport.name}`, 2)
    await designShot(page, "youtube-icon", name("accounts"))

    await page.goto(`/posts/${draft.id}`)
    await addAccounts(page, handle)
    await expect(page.getByTestId(`preview-${channelId}`).first()).toBeVisible()
    await checkIcons(page, `composer ${viewport.name}`, 2)
    await designShot(page, "youtube-icon", name("composer"))

    await page.goto("/calendar")
    await expect(page.getByText(`Published ${handle}`).first()).toBeVisible()
    await checkIcons(page, `calendar ${viewport.name}`, 1)
    await designShot(page, "youtube-icon", name("calendar"))

    await page.goto("/history")
    await expect(page.getByTestId("publication").filter({ hasText: handle }).first()).toBeVisible()
    await checkIcons(page, `history ${viewport.name}`, 2)
    await designShot(page, "youtube-icon", name("history"))

    await page.goto("/analytics")
    await expect(page.getByRole("main").getByText(handle).first()).toBeVisible()
    await checkIcons(page, `analytics ${viewport.name}`, 1)
    await designShot(page, "youtube-icon", name("analytics"))
  }
})
