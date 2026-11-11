import { postNow, addAccounts, expect, test } from "../support.ts"
import { connectFake, createPost, fakePosts, schedule, unique, untilState } from "../support.ts"
import { LANDSCAPE_PNG, uploadImage, uploadRaw } from "../fixtures.ts"

const upload = (request: Parameters<typeof connectFake>[0]) => uploadImage(request, LANDSCAPE_PNG, "image/png")

// J-Post does not resize: an API upload reaches the network as sent. The composer resizes in the browser (last test).
test("an uploaded image reaches the network unchanged with its alt text", async ({ request }) => {
  const handle = unique("img")
  const channel = await connectFake(request, handle)
  const media = await upload(request)
  expect([media.width, media.height]).toEqual([2400, 1200])
  const post = await createPost(request, "With a picture", [{ assetId: media.id, alt: "A colour gradient" }])
  const { publications } = await schedule(request, post.id, [channel.id])
  await untilState(request, publications[0]!.id, ["published"])
  const [sent] = await fakePosts(request, handle)
  expect(sent?.images).toEqual([{ alt: "A colour gradient", mime: "image/png", width: 2400, height: 1200, bytes: LANDSCAPE_PNG.length }])
})

test("an image without alt text gets a server description when the post is scheduled", async ({ request }) => {
  const channel = await connectFake(request, unique("imgalt"))
  const media = await upload(request)
  const response = await request.post("/v1/posts", { data: { body: "No alt", media: [{ assetId: media.id, alt: " " }], schedule: { channelIds: [channel.id], dueAt: Date.now() + 2 * 60 * 60_000 } } })
  expect(response.ok(), await response.text()).toBe(true)
  expect((await response.json()).media).toEqual([{ assetId: media.id, alt: "A fake description of the image." }])
})

test("a file that is not an image is refused", async ({ request }) => {
  const response = await uploadRaw(request, Buffer.from("not an image"), { "content-type": "image/png" })
  expect(response.status()).toBe(422)
})

test("the composer resizes an image and fills an empty alt field automatically", async ({ page, request }) => {
  const handle = unique("imgui")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Picture post")
  await addAccounts(page, handle)
  await page.locator('input[type="file"]').setInputFiles({ name: "landscape.png", mimeType: "image/png", buffer: LANDSCAPE_PNG })
  await page.getByRole("button", { name: "Use image" }).click()
  await expect(page.locator('[aria-label="Media in the post"] li img')).toHaveCount(1)
  await page.getByRole("button", { name: "Alt text for image 1" }).click()
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveValue("A fake description of the image.")
  await page.screenshot({ path: test.info().outputPath("compose-image.png"), fullPage: true })
  await postNow(page)
  await page.getByRole("button", { name: "Publish" }).click()
  await expect.poll(async () => (await fakePosts(request, handle))[0]?.images[0]?.alt).toBe("A fake description of the image.")
  // 2400x1200 PNG in, JPEG with the long side capped at IMAGE_TARGET.maxSide (2048) out.
  expect((await fakePosts(request, handle))[0]?.images[0]).toMatchObject({ mime: "image/jpeg", width: 2048, height: 1024 })

  const croppedHandle = unique("imgcrop")
  await connectFake(request, croppedHandle)
  await page.goto("/compose")
  await addAccounts(page, croppedHandle)

  const transparent = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(40, 20)
    const context = canvas.getContext("2d")!
    context.fillStyle = "#f00"
    context.fillRect(15, 5, 10, 10)

    return Array.from(new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer()))
  })

  await page.locator('input[type="file"]').setInputFiles({ name: "transparent.png", mimeType: "image/png", buffer: Buffer.from(transparent) })
  await page.getByRole("combobox", { name: "Crop" }).selectOption({ label: "Square (1:1)" })
  await page.getByRole("button", { name: "Use image" }).click()
  const image = page.locator('[aria-label="Media in the post"] li img')
  await expect(image).toHaveCount(1)

  const pixels = await image.evaluate(async (element: HTMLImageElement) => {
    const bitmap = await createImageBitmap(await (await fetch(element.src)).blob())

    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const context = canvas.getContext("2d")!
      context.drawImage(bitmap, 0, 0)

      // The red square shares JPEG blocks with the top-left corner, so sample the opposite one.
      return { width: bitmap.width, height: bitmap.height, corner: Array.from(context.getImageData(bitmap.width - 1, bitmap.height - 1, 1, 1).data) }
    } finally {
      bitmap.close()
    }
  })

  expect([pixels.width, pixels.height]).toEqual([20, 20])
  expect(pixels.corner.slice(0, 3).every((value) => value >= 240)).toBe(true)
  expect(pixels.corner[3]).toBe(255)
  await page.getByRole("button", { name: "Alt text for image 1" }).click()
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveValue("A fake description of the image.")
  await page.screenshot({ path: test.info().outputPath("cropped-image.png"), fullPage: true })
  await postNow(page)
  await page.getByRole("button", { name: "Publish" }).click()
  await expect.poll(async () => (await fakePosts(request, croppedHandle))[0]?.images[0]).toMatchObject({ mime: "image/jpeg", width: 20, height: 20 })
  await test.info().attach("cropped-image.json", { body: JSON.stringify(pixels), contentType: "application/json" })
})
