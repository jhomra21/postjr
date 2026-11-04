import { expect, test } from "@playwright/test"
import { readFileSync } from "node:fs"
import { connectFake, createPost, fakePosts, schedule, unique, untilState } from "../support.ts"

const PNG = readFileSync(new URL("../fixtures/landscape.png", import.meta.url))

const upload = async (request: Parameters<typeof connectFake>[0]) => {
  const response = await request.post("/v1/media", { data: PNG, headers: { "content-type": "image/png" } })
  expect(response.ok(), await response.text()).toBe(true)
  return (await response.json()) as { id: string; width: number; height: number }
}

test("an uploaded image reaches the network as a resized JPEG with its alt text", async ({ request }) => {
  const handle = unique("img")
  const channel = await connectFake(request, handle)
  const media = await upload(request)
  expect([media.width, media.height]).toEqual([2400, 1200])
  const post = await createPost(request, "With a picture", [{ assetId: media.id, alt: "A colour gradient" }])
  const { publications } = await schedule(request, post.id, [channel.id])
  await untilState(request, publications[0]!.id, ["published"])
  const [sent] = await fakePosts(request, handle)
  expect(sent?.images).toEqual([{ alt: "A colour gradient", mime: "image/jpeg", width: 1600, height: 800, bytes: expect.any(Number) }])
})

test("an image without alt text is refused", async ({ request }) => {
  const media = await upload(request)
  const response = await request.post("/v1/posts", { data: { body: "No alt", media: [{ assetId: media.id, alt: " " }] } })
  expect(response.status()).toBe(422)
})

test("a file that is not an image is refused", async ({ request }) => {
  const response = await request.post("/v1/media", { data: Buffer.from("not an image"), headers: { "content-type": "image/png" } })
  expect(response.status()).toBe(422)
})

test("the composer uploads an image and blocks publishing until it has alt text", async ({ page, request }) => {
  const handle = unique("imgui")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Picture post")
  await page.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await page.locator('input[type="file"]').setInputFiles({ name: "landscape.png", mimeType: "image/png", buffer: PNG })
  await expect(page.locator("li img")).toHaveCount(1)
  await expect(page.getByRole("button", { name: "Publish" })).toBeDisabled()
  await page.getByLabel("Alt text").fill("A colour gradient")
  await page.screenshot({ path: test.info().outputPath("compose-image.png"), fullPage: true })
  await page.getByRole("button", { name: "Publish" }).click()
  await expect.poll(async () => (await fakePosts(request, handle))[0]?.images[0]?.alt).toBe("A colour gradient")
})
