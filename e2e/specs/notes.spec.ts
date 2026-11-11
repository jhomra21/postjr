/**
 * Failure modes this spec guards against:
 * - a .md file with an empty MIME type is mistaken for media or ignored instead of becoming a note tile
 * - notes and their attachment order disappear on autosave/reload
 * - preview counters omit appended note text or previews let edits replace the shared copy incorrectly
 * - a canvas note is not editable, persisted, or marked as attached when added to the post
 * - an unsupported document is uploaded as an image instead of refused clearly
 */
import { addAccounts, canvasMode, connectFake, designShot, expect, fakePosts, json, test, unique, untilState } from "../support.ts"
import { LANDSCAPE_PNG, SQUARE_JPG } from "../fixtures.ts"
import { Post } from "@j-post/domain/api"

test("markdown attachments persist and appear beneath the account copy", async ({ page, request }) => {
  const handle = unique("notes")
  const channel = await connectFake(request, handle)
  await page.goto("/compose")
  await addAccounts(page, handle)
  await page.getByLabel("Text", { exact: true }).fill("Shared body")
  await page.locator('input[type="file"]').setInputFiles({ name: "notes.md", mimeType: "", buffer: Buffer.from("A note from a file.") })
  await expect(page.getByTestId("note-tile")).toBeVisible()
  await expect(page.getByText("From notes.md")).toBeVisible()
  await expect(page.locator('[data-testid="preview-counter"]')).toBeVisible()
  await designShot(page, "notes", "composer-tile.png")
  await page.getByTestId(`preview-${channel.id}`).screenshot({ path: "../docs/design/round-2/built/notes/preview-appended-text.png" })
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page.getByText("Draft saved")).toBeVisible()
  const url = new URL(page.url())
  const postId = url.pathname.split("/").at(-1)!
  const saved = await (await request.get(`/v1/posts/${postId}`)).json()
  expect(saved.notes).toEqual([{ id: saved.attachedNotes[0], name: "notes.md", text: "A note from a file." }])
  expect(saved.attachedNotes).toEqual([saved.notes[0].id])
  const scheduled = await json(await request.post(`/v1/posts/${postId}/schedule`, { data: { channelIds: [channel.id] } }), Post)
  await untilState(request, scheduled.publications[0]!.id, ["published"])
  expect((await fakePosts(request, handle)).map((post) => post.text)).toEqual(["Shared body\n\nA note from a file."])
})

test("a PDF is refused on the composer with a useful message", async ({ page }) => {
  await page.goto("/compose")
  await page.locator('input[type="file"]').setInputFiles({ name: "report.pdf", mimeType: "application/pdf", buffer: Buffer.from("not an image") })
  await expect(page.getByRole("alert")).toContainText("report.pdf is none of these")
  await expect(page.getByTestId("note-tile")).toHaveCount(0)
  await designShot(page, "notes", "refusal.png")
})

test("two images dropped together both attach", async ({ page, request }) => {
  await connectFake(request, unique("manyfiles"))
  await page.goto("/compose")

  const transfer = await page.evaluateHandle(([png, jpg]) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(png)], "one.png", { type: "image/png" }))
    data.items.add(new File([new Uint8Array(jpg)], "two.jpg", { type: "image/jpeg" }))

    return data
  }, [[...LANDSCAPE_PNG], [...SQUARE_JPG]] as const)

  await page.locator('[data-drop="post"]').dispatchEvent("drop", { dataTransfer: transfer })
  await expect(page.locator('[aria-label^="Alt text for "]')).toHaveCount(2)
})

test("publication appends notes after both shared and overridden account text", async ({ request }) => {
  const [shared, overridden] = await Promise.all([connectFake(request, unique("note-shared")), connectFake(request, unique("note-override"))])

  const response = await request.post("/v1/posts", { data: {
    body: "Shared copy",
    variants: [{ channelId: overridden.id, body: "Account copy" }],
    notes: [{ id: "ordered-note", name: "appendix.md", text: "Note text" }],
    attachedNotes: ["ordered-note"],
    schedule: { channelIds: [shared.id, overridden.id] },
  } })

  expect(response.ok(), await response.text()).toBe(true)
  const post = await json(response, Post)

  for (const publication of post.publications) await untilState(request, publication.id, ["published"])
  expect((await fakePosts(request, shared.handle)).map((copy) => copy.text)).toEqual(["Shared copy\n\nNote text"])
  expect((await fakePosts(request, overridden.handle)).map((copy) => copy.text)).toEqual(["Account copy\n\nNote text"])
})

test("text dropped on the canvas is editable and can be attached by dragging", async ({ page, request }) => {
  const handle = unique("canvasnote")
  await connectFake(request, handle)
  await canvasMode(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await addAccounts(page, handle)

  const transfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(["Original canvas note"], "canvas.txt", { type: "text/plain" }))

    return transfer
  })

  await page.getByTestId("stage").dispatchEvent("drop", { dataTransfer: transfer, clientX: 640, clientY: 320 })
  const card = page.getByTestId("canvas-note")
  await expect(card).toBeVisible()
  await expect(page.getByLabel("Text in canvas.txt")).toHaveValue("Original canvas note")
  await designShot(page, "notes", "canvas-note.png")
  await page.getByLabel("Text in canvas.txt").fill("Edited on the canvas")
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved", { timeout: 20_000 })

  const head = await card.locator("header").boundingBox()
  const composer = await page.locator('[data-drop="post"]').boundingBox()
  expect(head).not.toBeNull()
  expect(composer).not.toBeNull()
  await page.mouse.move(head!.x + head!.width / 2, head!.y + 14)
  await page.mouse.down()
  await page.mouse.move(composer!.x + composer!.width / 2, composer!.y + 30, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByTestId("note-tile")).toBeVisible()
  await expect(card.getByText("✓")).toBeVisible()
  await expect(page.getByText("From canvas.txt")).toBeVisible()
  await page.getByTestId("note-tile").hover()
  await page.getByTestId("note-tile").getByRole("button", { name: "Remove canvas.txt" }).click()
  await expect(page.getByTestId("note-tile")).toHaveCount(0)
  await expect(card.getByText("Add to post")).toBeVisible()

  const currentUrl = page.url()
  await page.reload()
  await page.waitForURL(currentUrl)
  await expect(page.getByLabel("Text in canvas.txt")).toHaveValue("Edited on the canvas")

  const pdfTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(["pdf"], "report.pdf", { type: "application/pdf" }))

    return transfer
  })

  await page.getByTestId("stage").dispatchEvent("drop", { dataTransfer: pdfTransfer, clientX: 640, clientY: 320 })
  await expect(page.getByRole("alert")).toContainText("report.pdf is none of these")
  await expect(page.getByTestId("canvas-note")).toHaveCount(1)
})
