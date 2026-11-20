/**
 * The compose canvas: a pannable, zoomable stage behind the docked composer,
 * where dropped media is kept with the draft.
 *
 * Failure modes guarded against:
 * - a file dropped on the stage is ignored, lands in the post's media instead, or is not uploaded
 * - a file pasted outside the composer is ignored, or one pasted into the composer's text box goes to the canvas
 * - the first drop on a new draft creates no post row, or creating it remounts the composer and loses the selected accounts (text autosaves too, so the drop comes first here)
 * - after that first save, "New post" (the same route with no id) keeps showing the draft instead of a fresh composer
 * - a reload shows the item elsewhere, or not at all (the position was not saved, or the camera does not fit the content)
 * - the same image attached to the post is not marked on the canvas, or removing an item leaves it in the saved canvas
 * - Ctrl+wheel zooms around the viewport centre (or the browser zooms the page) instead of the point under the pointer
 * - dragging the background does not pan, or pans by another distance than the pointer moved
 * - dragging an item moves the view instead, or moves it without saving the new position
 * - the arrow keys do nothing for a focused item, so a drag has no keyboard equivalent
 * - double-clicking the background does not fit the content back into view
 * - the composer's own buttons leave the screen on a desktop viewport once it is docked
 * - Fit leaves items (notes too) off the stage, under the previews column or under the docked editor, or stops at a zoom floor that cannot hold a full canvas
 * - the preview row takes the pointer from the items under its empty space
 * - a dropped note, or a dragged item, ends up outside the stage or behind the composer where it cannot be grabbed
 * - a note cannot take focus or move with the arrow keys as media does
 * - the zoom readout announces every tick of a wheel zoom
 */
import { Post } from "../../packages/domain/src/api.ts"
import { addAccounts, connectFake, expect, json, test, unique, type APIRequestContext, type Locator, type Page } from "../support.ts"
import { SQUARE_JPG, uploadImage } from "../fixtures.ts"

const upload = (request: APIRequestContext) => uploadImage(request, SQUARE_JPG, "image/jpeg")

const box = async (locator: Locator) => (await locator.boundingBox())!

/** Drops `bytes` as a file on the stage at a point of the viewport. */
const dropOnStage = async (page: Page, at: { x: number; y: number }) => {
  const data = await page.evaluateHandle((bytes) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([new Uint8Array(bytes)], "dropped.jpg", { type: "image/jpeg" }))

    return transfer
  }, [...SQUARE_JPG])

  await page.getByTestId("stage").dispatchEvent("drop", { dataTransfer: data, clientX: at.x, clientY: at.y })
}

/** An item's saved world position, as the stage draws it. */
const worldPosition = (item: Locator) => item.evaluate((el) => [el.style.left, el.style.top])

test("a file dropped on the stage is kept with the draft, survives a reload, and shows a tick once attached", async ({ page, request }) => {
  const handle = unique("canvas")
  await connectFake(request, handle)
  // A laptop-sized viewport, so the screenshots show the stage around the docked composer.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await addAccounts(page, handle)
  const stage = await box(page.getByTestId("stage"))
  const saved = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/v1/posts")
  await dropOnStage(page, { x: stage.x + stage.width / 2, y: stage.y + 160 })
  const item = page.getByTestId("canvas-item")
  await expect(item).toHaveCount(1)
  // The drop goes to the canvas, not the post's media.
  await expect(page.locator('[aria-label="Media in the post"] li img')).toHaveCount(0)
  expect((await saved).ok()).toBe(true)
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  await expect(page).toHaveURL(/\/posts\/[0-9A-Z]{26}$/)
  // The composer kept running through the first save: the account chosen before the drop is still chosen.
  await expect(page.getByTestId("to-row").getByRole("button", { name: `Remove ${handle}` })).toBeVisible()
  const postId = new URL(page.url()).pathname.split("/").pop()!
  await page.getByLabel("Text", { exact: true }).fill("Three shots from the harbour walk")
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  const position = await worldPosition(item)
  const stored = await json(await request.get(`/v1/posts/${postId}`), Post)
  expect(stored.canvas).toHaveLength(1)
  expect(position).toEqual([`${stored.canvas[0]!.x}px`, `${stored.canvas[0]!.y}px`])
  await page.screenshot({ path: test.info().outputPath("canvas-dropped.png") })

  await page.reload()
  await expect(item).toHaveCount(1)
  expect(await worldPosition(item)).toEqual(position)
  await expect(item).toBeInViewport()
  await expect(item).toHaveAccessibleName("Image 1 on the canvas")

  // A file pasted with nothing editable focused lands on the canvas too; the same bytes are the same asset, so the canvas holds it twice.
  await page.evaluate((bytes) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(bytes)], "pasted.jpg", { type: "image/jpeg" }))
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
  }, [...SQUARE_JPG])
  await expect(item).toHaveCount(2)
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  await page.getByRole("button", { name: "Remove image 2 from the canvas" }).click()
  await expect(item).toHaveCount(1)

  // Attaching the same picture to the post marks the canvas item as in the post.
  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
  await expect(page.locator('[aria-label="Media in the post"] li img')).toHaveCount(1)
  await expect(item).toHaveAccessibleName("Image 1 on the canvas, in the post")
  await page.screenshot({ path: test.info().outputPath("canvas-ticked.png") })

  // New post from an autosaved draft opens a fresh composer on the same route; back returns to the draft.
  await page.getByRole("link", { name: "New post" }).click()
  await expect(page).toHaveURL(/\/compose$/)
  await expect(item).toHaveCount(0)
  await expect(page.locator('[aria-label="Media in the post"] li img')).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`/posts/${postId}$`))
  await expect(item).toHaveCount(1)

  await item.hover()
  await page.getByRole("button", { name: "Remove image 1 from the canvas" }).click()
  await expect(item).toHaveCount(0)
  await expect.poll(async () => (await json(await request.get(`/v1/posts/${postId}`), Post)).canvas).toEqual([])
})

test("Ctrl+wheel zooms around the pointer, dragging the background pans, a double-click fits again, and dragging an item saves it", async ({ page, request }) => {
  const media = await upload(request)
  const created = await request.post("/v1/posts", { data: { body: "Stage", canvas: [{ assetId: media.id, x: 100, y: 100, w: 320, h: 320, z: 0 }] } })
  expect(created.ok(), await created.text()).toBe(true)
  const { id } = await json(created, Post)
  await page.goto(`/posts/${id}`)
  const item = page.getByTestId("canvas-item")
  await expect(item).toBeVisible()
  const before = await box(item)
  // A point inside the item, a quarter of the way in: what is under it must stay under it.
  const pointer = { x: before.x + before.width / 4, y: before.y + before.height / 4 }
  await page.mouse.move(pointer.x, pointer.y)
  await page.keyboard.down("Control")
  await page.mouse.wheel(0, -100)
  await page.keyboard.up("Control")
  await expect.poll(async () => (await box(item)).width).toBeGreaterThan(before.width * 1.5)
  const zoomed = await box(item)
  expect(Math.abs(zoomed.x + zoomed.width / 4 - pointer.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(zoomed.y + zoomed.height / 4 - pointer.y)).toBeLessThanOrEqual(1)
  // The page itself did not zoom.
  expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1)

  const stage = await box(page.getByTestId("stage"))
  const empty = { x: stage.x + 40, y: stage.y + 40 }
  await page.mouse.move(empty.x, empty.y)
  await page.mouse.down()
  await page.mouse.move(empty.x + 60, empty.y + 40, { steps: 4 })
  await page.mouse.move(empty.x + 120, empty.y + 80, { steps: 4 })
  await page.mouse.up()
  const panned = await box(item)
  expect(Math.abs(panned.x - zoomed.x - 120)).toBeLessThanOrEqual(1)
  expect(Math.abs(panned.y - zoomed.y - 80)).toBeLessThanOrEqual(1)
  await page.screenshot({ path: test.info().outputPath("canvas-panned.png") })

  await page.mouse.dblclick(empty.x, empty.y)
  // Fit shows every item whole; the first view keeps a readable scale instead, so it is not the same view.
  await expect.poll(async () => {
    const fitted = await box(item)

    return fitted.x >= stage.x - 1 && fitted.y >= stage.y - 1 && fitted.x + fitted.width <= stage.x + stage.width + 1 && fitted.y + fitted.height <= stage.y + stage.height + 1
  }).toBe(true)
  // Moving the view never touched the saved position.
  const canvasOf = async () => (await json(await request.get(`/v1/posts/${id}`), Post)).canvas[0]
  expect(await canvasOf()).toMatchObject({ x: 100, y: 100 })

  // Dragging the item itself moves it in world pixels (screen pixels over the fitted zoom) and saves after the pointer lifts.
  const zoom = Number(await page.getByTestId("stage").getAttribute("data-zoom"))
  expect(zoom).toBeGreaterThan(0)
  const fitted = await box(item)
  await page.mouse.move(fitted.x + fitted.width / 2, fitted.y + fitted.height / 2)
  await page.mouse.down()
  await page.mouse.move(fitted.x + fitted.width / 2 - 25, fitted.y + fitted.height / 2 - 15, { steps: 3 })
  await page.mouse.move(fitted.x + fitted.width / 2 - 50, fitted.y + fitted.height / 2 - 30, { steps: 3 })
  await page.mouse.up()
  const dragged = { x: Math.round(100 - 50 / zoom), y: Math.round(100 - 30 / zoom) }
  await expect.poll(canvasOf).toMatchObject(dragged)
  // Rearranging is not an edit of the post: the save goes out without the "Saving…" indicator.
  await expect(page.getByTestId("save-state")).toHaveCount(0)

  // The keyboard moves the focused item by 8 world pixels, 64 with Shift, and saves once the keys pause.
  await item.click()
  await expect(item).toBeFocused()
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("Shift+ArrowDown")
  await expect.poll(canvasOf).toMatchObject({ x: dragged.x + 8, y: dragged.y + 64 })

  await expect(page.getByTestId("send-control")).toBeInViewport()
  await expect(page.getByRole("button", { name: "Save draft" })).toBeInViewport()
})

test("moving or removing one of two copies of the same asset acts on the copy touched", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const media = await upload(request)

  const created = await request.post("/v1/posts", {
    data: { body: "Twice", canvas: [{ assetId: media.id, x: 100, y: 100, w: 320, h: 320, z: 0 }, { assetId: media.id, x: 700, y: 100, w: 320, h: 320, z: 1 }] },
  })

  const { id } = await json(created, Post)
  await page.goto(`/posts/${id}`)
  const item = page.getByTestId("canvas-item")
  await expect(item).toHaveCount(2)
  const canvasOf = async () => (await json(await request.get(`/v1/posts/${id}`), Post)).canvas

  await item.nth(1).click()
  await expect(item.nth(1)).toBeFocused()
  await page.keyboard.press("ArrowRight")
  await expect.poll(canvasOf).toMatchObject([{ x: 100 }, { x: 708 }])

  await item.nth(1).hover()
  await page.getByRole("button", { name: "Remove image 2 from the canvas" }).click()
  await expect(item).toHaveCount(1)
  await expect.poll(canvasOf).toMatchObject([{ x: 100 }])
  expect(await canvasOf()).toHaveLength(1)
})

const SHOTS = "results/round3-compose"

/** A saved post whose canvas holds `media` copies of one picture on a 6-column grid, plus a note off to the right. */
const crowdedPost = async (request: APIRequestContext, media: number) => {
  const asset = await upload(request)
  const grid = Array.from({ length: media }, (_, i) => ({ assetId: asset.id, x: (i % 6) * 340, y: Math.floor(i / 6) * 340, w: 320, h: 320, z: i }))
  const note = { noteId: "far-note", x: 2200, y: 0, w: 300, h: 220, z: media }

  const created = await request.post("/v1/posts", {
    data: { body: "Crowded", canvas: [...grid, note], notes: [{ id: "far-note", name: "far.md", text: "Far right" }] },
  })

  expect(created.ok(), await created.text()).toBe(true)

  return (await json(created, Post)).id
}

test("Fit shows all 24 items, the note too, clear of the previews column and the docked editor, and the zoom readout is not live", async ({ page, request }) => {
  const handles = [unique("fit-a"), unique("fit-b"), unique("fit-c")]
  await Promise.all(handles.map((handle) => connectFake(request, handle)))
  const id = await crowdedPost(request, 23)
  await page.addInitScript(() => localStorage.setItem("j-post.drafts-rail", "0"))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/posts/${id}`)
  await addAccounts(page, ...handles)
  await expect(page.getByTestId("previews")).toBeVisible()
  await page.getByRole("button", { name: "Fit", exact: true }).click()

  const stage = await box(page.getByTestId("stage"))
  const column = await box(page.getByRole("complementary", { name: "Previews" }))
  const dock = await box(page.locator("[data-composer]"))

  const clear = (b: { left: number; right: number; top: number; bottom: number }, over: { x: number; y: number; width: number; height: number }) =>
    b.right <= over.x + 1 || b.left >= over.x + over.width - 1 || b.bottom <= over.y + 1 || b.top >= over.y + over.height - 1

  await expect.poll(() => page.locator('[data-testid="canvas-item"], [data-testid="canvas-note"]').evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect()

    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
  })).then((boxes) => boxes.length === 24 && boxes.every((b) => b.left >= stage.x - 1 && b.right <= stage.x + stage.width + 1 && b.top >= stage.y - 1 && b.bottom <= stage.y + stage.height + 1 && clear(b, dock) && clear(b, column)))).toBe(true)
  await page.screenshot({ path: `${SHOTS}/fit-1024.png` })
  await expect(page.getByTestId("stage").locator("[aria-live]")).toHaveCount(0)
})

test("the stage beside the previews column stays reachable and the cards take the pointer", async ({ page, request }) => {
  const handles = [unique("through-a"), unique("through-b")]
  await Promise.all(handles.map((handle) => connectFake(request, handle)))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto("/compose")
  await addAccounts(page, ...handles)
  const column = await box(page.getByRole("complementary", { name: "Previews" }))
  const card = await box(page.getByRole("article", { name: /^Preview for / }).first())

  const under = (x: number, y: number) => page.evaluate(([px, py]) => {
    const hit = document.elementFromPoint(px!, py!)

    return { stage: hit?.closest("[data-testid=stage]") !== null, card: hit?.closest("article") !== null }
  }, [x, y])

  expect(await under(column.x - 6, column.y + column.height / 2)).toEqual({ stage: true, card: false })
  expect(await under(card.x + card.width / 2, card.y + card.height / 2)).toEqual({ stage: false, card: true })
})

test("a note dropped at the right edge lands inside the stage", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  const stage = await box(page.getByTestId("stage"))

  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer()
    data.items.add(new File(["Edge"], "edge.md", { type: "text/markdown" }))

    return data
  })

  await page.getByTestId("stage").dispatchEvent("drop", { dataTransfer: transfer, clientX: stage.x + stage.width - 20, clientY: stage.y + 100 })
  const note = await box(page.getByTestId("canvas-note"))
  expect(note.x + note.width).toBeLessThanOrEqual(stage.x + stage.width + 1)
  expect(note.x).toBeGreaterThanOrEqual(stage.x)
  await page.screenshot({ path: `${SHOTS}/note-right-edge-1440.png` })
})

test("a canvas note takes focus and moves with the arrow keys, saving once the keys pause", async ({ page, request }) => {
  const id = await crowdedPost(request, 0)
  await page.goto(`/posts/${id}`)
  const note = page.getByTestId("canvas-note")
  await note.focus()
  await expect(note).toBeFocused()
  await page.keyboard.press("ArrowRight")
  // Up, not down: the first view is a readable scale, so the free band's foot is near and would stop a move down.
  await page.keyboard.press("Shift+ArrowUp")
  await expect.poll(async () => (await json(await request.get(`/v1/posts/${id}`), Post)).canvas[0]).toMatchObject({ x: 2208, y: -64 })
  // Typing in the note's text box is typing, not moving.
  await page.getByLabel("Text in far.md").press("ArrowLeft")
  expect((await json(await request.get(`/v1/posts/${id}`), Post)).canvas[0]).toMatchObject({ x: 2208, y: -64 })
})

test("an item dragged past the stage's foot stays in reach", async ({ page, request }) => {
  const media = await upload(request)
  const created = await request.post("/v1/posts", { data: { body: "Drag down", canvas: [{ assetId: media.id, x: 100, y: 100, w: 320, h: 320, z: 0 }] } })
  const { id } = await json(created, Post)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/posts/${id}`)
  const item = page.getByTestId("canvas-item")
  const start = await box(item)
  const stage = await box(page.getByTestId("stage"))
  await page.mouse.move(start.x + 40, start.y + 40)
  await page.mouse.down()
  await page.mouse.move(start.x + 40, start.y + 400, { steps: 6 })
  await page.mouse.move(start.x + 40, 880, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => (await json(await request.get(`/v1/posts/${id}`), Post)).canvas[0]!.y).toBeGreaterThan(100)
  const dragged = await box(item)
  expect(dragged.y).toBeLessThanOrEqual(stage.y + stage.height - 90)
  await page.screenshot({ path: `${SHOTS}/drag-clamped-1440.png` })
})
