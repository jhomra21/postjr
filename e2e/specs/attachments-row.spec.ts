/**
 * Failure modes this spec guards against:
 * - an upload opens the alt editor without a deliberate badge click
 * - Escape closes the editor but steals focus from the badge
 * - Alt+Arrow reorders controls without changing the saved media order
 * - Alt+Arrow order changes exist only in the composer, not in persistence
 * - removal and note editing only update the page, not the saved draft
 * - a note edit does not reach its account preview
 * - the note editor ignores Escape, or accepts more text than a note may hold and then fails to save
 * - a description that failed leaves the same plain "ALT" as an empty one, with no way to ask again
 * - four images attached switch Attach off, so a note cannot be added either
 */
import { mkdir } from "node:fs/promises"
import { addAccounts, connectFake, describeArrived, designShot, expect, freshUser, holdDescribe, json, releaseDescribe, test, unique } from "../support.ts"
import { SQUARE_JPG, LANDSCAPE_PNG, LOCATION_JPG, TALL_JPG, uploadImage } from "../fixtures.ts"
import { createPost } from "../support.ts"
import { Post } from "../../packages/domain/src/api.ts"

test.beforeEach(async () => mkdir("../docs/design/round-2/built/attachments", { recursive: true }))

test("attachment badges, keyboard reorder, removal, and note editing", async ({ page, request }) => {
  await page.setViewportSize({ width: 1024, height: 576 })
  const handle = unique("attachments")
  await connectFake(request, handle)
  await page.goto("/compose")
  await addAccounts(page, handle)
  const input = page.locator('input[type="file"]')
  await input.setInputFiles([
    { name: "first.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG },
    { name: "second.png", mimeType: "image/png", buffer: LANDSCAPE_PNG },
  ])
  await page.getByLabel("Text", { exact: true }).fill(Array.from({ length: 12 }, (_, i) => `Tall composer line ${i + 1}`).join("\n"))
  await expect(page.getByRole("button", { name: "Alt text for image 1" })).toBeVisible()
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveCount(0)
  await designShot(page, "attachments", "row-two-images.png")

  await input.setInputFiles({ name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("Original note text") })
  await page.getByRole("button", { name: "notes.md", exact: true }).click()
  const editor = page.getByLabel("Text of notes.md")
  await expect(editor).toBeFocused()
  await editor.fill("Edited note text")
  await page.getByLabel("Text", { exact: true }).fill(Array.from({ length: 12 }, (_, i) => `Tall composer line ${i + 1}`).join("\n"))

  const badge = page.getByRole("button", { name: "Alt text for image 1" })
  await badge.click()
  await expect(page.getByRole("textbox", { name: "Alt text" })).toBeVisible()
  await designShot(page, "attachments", "panel-open.png")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveCount(0)
  await expect(badge).toBeFocused()

  await badge.focus()
  await badge.press("Alt+ArrowRight")
  await expect(page.getByRole("button", { name: "Alt text for image 2" })).toBeFocused()

  await expect(page.locator('[data-testid^="preview-"]').getByText("Edited note text")).toBeVisible()
  await designShot(page, "attachments", "row-with-note.png")
  await page.getByRole("button", { name: "Alt text for image 2" }).hover()
  await page.getByRole("button", { name: "Remove image 2" }).click()
  await expect(page.locator('[aria-label="Media in the post"] li')).toHaveCount(1)

  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page.getByText("Draft saved")).toBeVisible()
  const postId = new URL(page.url()).pathname.split("/").at(-1)!
  const saved = await json(await request.get(`/v1/posts/${postId}`), Post)
  expect(saved.media).toHaveLength(1)
  expect(saved.notes?.[0]?.text).toBe("Edited note text")
})

test("the note editor closes on Escape with focus back on its tile, and takes at most 10000 characters", async ({ page }) => {
  await page.goto("/compose")
  await page.locator('input[type="file"]').setInputFiles({ name: "limits.md", mimeType: "text/markdown", buffer: Buffer.from("Short") })
  await page.getByRole("button", { name: "limits.md", exact: true }).click()
  const editor = page.getByLabel("Text of limits.md")
  await expect(editor).toBeFocused()
  await expect(editor).toHaveAttribute("maxlength", "10000")
  await editor.fill("")
  await page.keyboard.insertText("x".repeat(12_000))
  expect((await editor.inputValue()).length).toBe(10_000)
  await page.keyboard.press("Escape")
  await expect(editor).toHaveCount(0)
  await expect(page.getByRole("button", { name: "limits.md", exact: true })).toBeFocused()
})

test("with four images attached a note can still be attached, and the picker offers text files only", async ({ page, request }) => {
  const assets = await Promise.all([
    { bytes: SQUARE_JPG, mime: "image/jpeg" }, { bytes: LANDSCAPE_PNG, mime: "image/png" },
    { bytes: TALL_JPG, mime: "image/jpeg" }, { bytes: LOCATION_JPG, mime: "image/jpeg" },
  ].map(({ bytes, mime }) => uploadImage(request, bytes, mime)))

  const post = await createPost(request, "Four images", assets.map((asset) => ({ assetId: asset.id, alt: "Picture" })))
  await page.goto(`/posts/${post.id}`)
  await expect(page.locator('[aria-label="Media in the post"] li')).toHaveCount(4)
  await expect(page.getByRole("button", { name: "Attach media" })).toBeEnabled()
  const input = page.locator('input[type="file"]')
  await expect(input).not.toHaveAttribute("accept", /image/)
  await input.setInputFiles({ name: "extra.md", mimeType: "text/markdown", buffer: Buffer.from("Still room for a note") })
  await expect(page.getByTestId("note-tile")).toHaveCount(1)
  await expect(page.locator('[aria-label="Media in the post"] li')).toHaveCount(4)
})

test("dragging media in the row changes the saved order", async ({ page, request }) => {
  const handle = unique("attachment-order")
  const channel = await connectFake(request, handle)
  const firstAsset = await uploadImage(request, SQUARE_JPG, "image/jpeg")
  const secondAsset = await uploadImage(request, LANDSCAPE_PNG, "image/png")
  const post = await createPost(request, "Order", [{ assetId: firstAsset.id, alt: "First" }, { assetId: secondAsset.id, alt: "Second" }])
  await page.goto("/compose")
  await addAccounts(page, handle)
  await page.goto(`/posts/${post.id}`)
  await expect(page.locator('[aria-label="Media in the post"] li')).toHaveCount(2)

  const tiles = page.locator('[aria-label="Media in the post"] li')
  const before = [firstAsset.id, secondAsset.id]
  const first = await tiles.nth(0).boundingBox()
  const second = await tiles.nth(1).boundingBox()
  expect(first).not.toBeNull()
  expect(second).not.toBeNull()
  await page.mouse.move(first!.x + first!.width / 2, first!.y + first!.height / 2)
  await page.mouse.down()
  await page.mouse.move(second!.x + second!.width, second!.y + second!.height / 2, { steps: 8 })
  await expect(page.getByTestId("reorder-indicator")).toHaveCount(1)
  await designShot(page, "attachments", "mid-reorder.png")
  await page.mouse.up()
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page.getByText("Draft saved")).toBeVisible()
  const postId = new URL(page.url()).pathname.split("/").at(-1)!
  const saved = await json(await request.get(`/v1/posts/${postId}`), Post)
  expect(saved.media.map((media) => media.assetId)).toEqual([...before].reverse())
  void channel
})

test("Alt+Arrow reorders media in the saved post", async ({ page, request }) => {
  const handle = unique("attachment-keyboard")
  await connectFake(request, handle)
  const first = await uploadImage(request, SQUARE_JPG, "image/jpeg")
  const second = await uploadImage(request, LANDSCAPE_PNG, "image/png")
  const post = await createPost(request, "Keyboard order", [{ assetId: first.id, alt: "First" }, { assetId: second.id, alt: "Second" }])
  await page.goto(`/posts/${post.id}`)
  await addAccounts(page, handle)
  await page.getByRole("button", { name: "Alt text for image 1" }).focus()
  await page.keyboard.press("Alt+ArrowRight")
  await expect(page.getByText("Image 2 of 2")).toBeAttached()
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page.getByText("Draft saved")).toBeVisible()
  const saved = await json(await request.get(`/v1/posts/${post.id}`), Post)
  expect(saved.media.map((media) => media.assetId)).toEqual([second.id, first.id])
})

test("a failed description shows on the badge, and Retry in the editor asks again", async ({ page, request }) => {
  const handle = unique("attachment-failed")
  await connectFake(request, handle)
  let failing = true
  await page.route(/\/v1\/media\/[^/]+\/describe$/, (route) => failing ? route.fulfill({ status: 500, body: "{}" }) : route.continue())
  await page.goto("/compose")
  await addAccounts(page, handle)
  await page.locator('input[type="file"]').setInputFiles({ name: "failing.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
  await page.getByRole("button", { name: "Use image" }).click()
  const badge = page.getByRole("button", { name: "Alt text for image 1" })
  await expect(badge).toHaveText("Alt failed")
  await badge.click()
  await expect(page.getByRole("status").filter({ hasText: "could not be written" })).toBeVisible()
  await designShot(page, "attachments", "badge-failed-state.png")
  failing = false
  await page.getByRole("button", { name: "Retry", exact: true }).click()
  await expect(badge).toHaveText("Alt text")
  await expect(page.getByRole("textbox", { name: "Alt text" })).not.toHaveValue("")
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0)
})

test("an uploading image shows its describing badge without opening the editor", async ({ browser, baseURL }) => {
  // A workspace of its own: one that already has this image reuses its description and asks the model for none.
  const { context, page, request } = await freshUser(browser, baseURL!, { width: 1280, height: 720 })
  const handle = unique("attachment-describing")
  await connectFake(request, handle)
  // Hold the model until the badge is captured; a fixed delay can expire on a busy worker.
  const hold = unique("attachment-describe")
  await holdDescribe(request, hold)
  await page.goto("/compose")

  try {
    await addAccounts(page, handle)
    await page.locator('input[type="file"]').setInputFiles({ name: "describing.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
    await page.getByRole("button", { name: "Use image" }).click()
    await describeArrived(request, hold)
    const badge = page.getByRole("button", { name: "Alt text for image 1" })
    await expect(badge).toHaveText("Alt text…")
    await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveCount(0)
    await expect(page.locator('[aria-label="Media in the post"] img')).toHaveJSProperty("complete", true)
    await designShot(page, "attachments", "badge-describing-state.png")
  } finally {
    await releaseDescribe(request, hold)
    await holdDescribe(request, "")
    await context.close()
  }
})
