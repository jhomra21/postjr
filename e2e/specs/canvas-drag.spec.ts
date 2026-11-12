/**
 * Media moving between the canvas and the post: a canvas item dragged onto
 * the composer's media row joins the post and stays on the canvas with a
 * tick; a thumbnail dragged onto the stage becomes a canvas item.
 *
 * Failure modes guarded against:
 * - a canvas item dragged onto the media row does not join the post, or leaves the canvas
 * - the row shows no highlight while the item is over it, or a drop anywhere on the composer counts
 * - after the drop the item stays where the drag left it, or its saved position moved
 * - the asset joins the post in the page only: the saved draft lacks it
 * - dragging an item already in the post adds it twice
 * - the post's media limit is bypassed by dragging or by the keyboard
 * - removing the media from the post leaves the tick on the canvas item
 * - the keyboard has no equivalent for the drag: Enter on a focused item, or its "Add to post" button
 * - a thumbnail dragged onto the stage creates no item, lands elsewhere than under the pointer, or creates a second item for an asset already there
 * - the pointer lifting after a thumbnail drag also counts as a click that toggles its alt text
 */
import { Post } from "../../packages/domain/src/api.ts"
import { addAccounts, canvasMode, connectFake, expect, json, test, unique, type APIRequestContext, type Locator, type Page } from "../support.ts"
import { fixture, SQUARE_JPG, uploadImage } from "../fixtures.ts"

const upload = async (request: APIRequestContext, data: Buffer, mime: string) => (await uploadImage(request, data, mime)).id

const box = async (locator: Locator) => (await locator.boundingBox())!

// The stage is the Canvas view, not the default one.
test.beforeEach(({ page }) => canvasMode(page))

const centre = async (locator: Locator) => {
  const b = await box(locator)

  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}

/** Presses on `from`, moves to `to` in steps, and leaves the button down so the drop state can be checked. */
const dragTo = async (page: Page, from: { x: number; y: number }, to: { x: number; y: number }) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 })
  await page.mouse.move(to.x, to.y, { steps: 5 })
}

const stored = (request: APIRequestContext, id: string) => request.get(`/v1/posts/${id}`).then((r) => json(r, Post))

test("a canvas item dragged onto the media row joins the post and keeps its place on the canvas; Enter and Add to post do the same", async ({ page, request }) => {
  const handle = unique("drag")
  await connectFake(request, handle)
  const asset = await upload(request, SQUARE_JPG, "image/jpeg")
  const created = await request.post("/v1/posts", { data: { body: "From the canvas", canvas: [{ assetId: asset, x: 100, y: 100, w: 320, h: 320, z: 0 }] } })
  expect(created.ok(), await created.text()).toBe(true)
  const { id } = await json(created, Post)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/posts/${id}`)
  await addAccounts(page, handle)
  // The previews now take the space above the composer; Fit shows the item in what is left.
  await page.getByRole("button", { name: "Fit" }).click()
  const item = page.getByTestId("canvas-item")
  const row = page.locator('[data-drop="post"]')
  const attached = page.locator('[aria-label="Media in the post"] li img')
  await expect(item).toHaveAccessibleName("Image 1 on the canvas")

  await dragTo(page, await centre(item), await centre(row))
  await expect(row).toHaveAttribute("data-over", "true")
  await page.screenshot({ path: test.info().outputPath("canvas-drag-to-post.png") })
  await page.mouse.up()
  await expect(attached).toHaveCount(1)
  await expect(item).toHaveAccessibleName("Image 1 on the canvas, in the post")
  await expect(row).toHaveAttribute("data-over", "false")
  // The item went back where it was, and the saved draft carries the attachment with the canvas untouched.
  expect(await item.evaluate((el) => [el.style.left, el.style.top])).toEqual(["100px", "100px"])
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  await expect.poll(() => stored(request, id)).toMatchObject({ media: [{ assetId: asset }], canvas: [{ assetId: asset, x: 100, y: 100 }] })
  // The open alt text made the composer taller; Fit brings the item back into what the previews leave.
  await page.getByRole("button", { name: "Fit" }).click()
  await expect(item).toBeInViewport()
  await page.screenshot({ path: test.info().outputPath("canvas-in-post.png") })

  // Dragging it again adds nothing. The card is shorter now, so its centre is the media row; the text is the post's own target.
  await dragTo(page, await centre(item), await centre(page.getByLabel("Text", { exact: true })))
  await page.mouse.up()
  await expect(attached).toHaveCount(1)
  expect(await item.evaluate((el) => [el.style.left, el.style.top])).toEqual(["100px", "100px"])

  // Removing the attachment clears the tick.
  await page.locator('[aria-label="Media in the post"] li').hover()
  await page.locator('[aria-label="Media in the post"] li').getByRole("button", { name: "Remove image 1" }).click()
  await expect(attached).toHaveCount(0)
  await expect(item).toHaveAccessibleName("Image 1 on the canvas")

  // Enter on the focused item is the keyboard drag.
  await item.click()
  await expect(item).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(attached).toHaveCount(1)
  await expect(item).toHaveAccessibleName("Image 1 on the canvas, in the post")
  await page.locator('[aria-label="Media in the post"] li').hover()
  await page.locator('[aria-label="Media in the post"] li').getByRole("button", { name: "Remove image 1" }).click()
  await expect(attached).toHaveCount(0)

  // So is the item's own button.
  await item.hover()
  await page.getByRole("button", { name: "Add image 1 to the post" }).click()
  await expect(attached).toHaveCount(1)
  await expect(page.getByRole("button", { name: "Add image 1 to the post" })).toHaveCount(0)
})

test("the post's media limit holds for the canvas path", async ({ page, request }) => {
  const handle = unique("drag-full")
  await connectFake(request, handle)

  const four = await Promise.all([
    upload(request, fixture("square.jpg"), "image/jpeg"),
    upload(request, fixture("tall.jpg"), "image/jpeg"),
    upload(request, fixture("landscape.png"), "image/png"),
    upload(request, fixture("location.webp"), "image/webp"),
  ])

  const fifth = await upload(request, fixture("location.png"), "image/png")

  const created = await request.post("/v1/posts", {
    data: { body: "Full", media: four.map((assetId) => ({ assetId, alt: "One of four" })), canvas: [{ assetId: fifth, x: 0, y: 0, w: 200, h: 200, z: 0 }] },
  })

  expect(created.ok(), await created.text()).toBe(true)
  const { id } = await json(created, Post)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/posts/${id}`)
  await addAccounts(page, handle)
  await page.getByRole("button", { name: "Fit" }).click()
  const item = page.getByTestId("canvas-item")
  await item.click()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("alert")).toHaveText("This post takes at most 4 attachments.")
  await expect(page.locator("li img")).toHaveCount(4)
  await expect(item).toHaveAccessibleName("Image 1 on the canvas")
})

test("a thumbnail dragged onto the stage becomes one canvas item under the pointer, and the drag is not a click", async ({ page, request }) => {
  const handle = unique("drag-out")
  await connectFake(request, handle)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await addAccounts(page, handle)
  await page.getByLabel("Text", { exact: true }).fill("Out to the canvas")
  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
  await page.getByRole("button", { name: "Use image" }).click()
  const badge = page.getByRole("button", { name: "Alt text for image 1" })
  const thumb = page.locator('[aria-label="Media in the post"] li').first()
  await expect(badge).toHaveAttribute("aria-pressed", "false")
  await badge.click()
  await expect(badge).toHaveAttribute("aria-pressed", "true")
  // The text and the attachment autosave on their own; the drop is the save under test.
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveValue("A fake description of the image.")
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  // With the drafts rail folded, the stage shows beside the composer's column whatever the composer's height.
  await page.getByRole("button", { name: "Hide drafts" }).click()
  const stage = await box(page.getByTestId("stage"))
  const target = { x: stage.x + 170, y: stage.y + stage.height / 2 }

  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && /^\/v1\/posts\/[0-9A-Z]{26}$/.test(new URL(r.url()).pathname))
  await dragTo(page, await centre(thumb), target)
  await expect(page.getByTestId("drag-ghost")).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("canvas-drag-to-stage.png") })
  await page.mouse.up()
  const item = page.getByTestId("canvas-item")
  await expect(item).toHaveCount(1)
  await expect(item).toHaveAccessibleName("Image 1 on the canvas, in the post")
  await expect(page.getByTestId("drag-ghost")).toHaveCount(0)
  // Centred where the pointer let go.
  const placed = await centre(item)
  expect(Math.abs(placed.x - target.x)).toBeLessThanOrEqual(2)
  expect(Math.abs(placed.y - target.y)).toBeLessThanOrEqual(2)
  // The alt text stayed open: the pointer lifting did not count as a click on the thumbnail.
  await expect(badge).toHaveAttribute("aria-pressed", "true")
  await expect(page.getByRole("textbox", { name: "Alt text" })).toBeVisible()
  expect((await saved).ok()).toBe(true)
  await expect(page).toHaveURL(/\/posts\/[0-9A-Z]{26}$/)
  const id = new URL(page.url()).pathname.split("/").pop()!
  await expect.poll(async () => (await stored(request, id)).canvas).toHaveLength(1)

  // The same asset is not placed twice.
  await dragTo(page, await centre(thumb), { x: target.x + 200, y: target.y })
  await page.mouse.up()
  await expect(item).toHaveCount(1)
})
