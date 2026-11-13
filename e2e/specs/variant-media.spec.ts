/**
 * Different media per account: a post's variant for one channel can carry its own media list (null or omitted =
 * the shared media, [] = no media for that account).
 *
 * Failure modes guarded against:
 * - the publisher sends the shared media to an account that has its own, or nothing to one that has none
 * - the account on the shared media loses it when a neighbour overrides
 * - a variant's media comes back from GET with the wrong shape (null kept, an empty list turned into "shared")
 * - network limits are judged on the shared media, not on what the account will get: an own list over the
 *   limit passes, or shared media over a limit blocks an account that overrides it
 * - an unknown asset in a variant list is accepted
 * - the composer posts the shared media to an account whose tab holds its own, or its preview shows the shared media
 * - an account's own media is not saved with the draft, or is lost when the draft is reopened
 */
import { mkdir } from "node:fs/promises"
import { Post } from "../../packages/domain/src/api.ts"
import { LANDSCAPE_PNG, SQUARE_JPG, uploadImage } from "../fixtures.ts"
import { addAccounts, connectFake, expect, fakePosts, json, later, postNow, test, unique, untilState } from "../support.ts"

const SHOTS = "results/variant-media"

test.beforeAll(async () => mkdir(SHOTS, { recursive: true }))

test("the publisher sends each account its own media, and the shared media where it has none", async ({ request }) => {
  const [a, b, c] = await Promise.all([connectFake(request, unique("vm-a")), connectFake(request, unique("vm-b")), connectFake(request, unique("vm-c"))])
  const landscape = await uploadImage(request, LANDSCAPE_PNG, "image/png")
  const square = await uploadImage(request, SQUARE_JPG, "image/jpeg")

  const created = await request.post("/v1/posts", {
    data: {
      body: "Different pictures",
      media: [{ assetId: landscape.id, alt: "Wide" }],
      variants: [
        { channelId: a.id, body: null, media: [{ assetId: square.id, alt: "Square" }] },
        { channelId: b.id, body: null, media: [] },
      ],
      schedule: { channelIds: [a.id, b.id, c.id] },
    },
  })

  expect(created.ok(), await created.text()).toBe(true)
  const post = await json(created, Post)
  expect([...post.variants].sort((x, y) => x.channelId.localeCompare(y.channelId))).toEqual([
    { channelId: a.id, body: null, media: [{ assetId: square.id, alt: "Square" }] },
    { channelId: b.id, body: null, media: [] },
  ].sort((x, y) => x.channelId.localeCompare(y.channelId)))

  for (const publication of post.publications) await untilState(request, publication.id, ["published"])

  const sent = { a: await fakePosts(request, a.handle), b: await fakePosts(request, b.handle), c: await fakePosts(request, c.handle) }
  expect(sent.a[0]?.images.map((i) => [i.width, i.height, i.alt])).toEqual([[square.width, square.height, "Square"]])
  expect(sent.b[0]?.images).toEqual([])
  expect(sent.c[0]?.images.map((i) => [i.width, i.height, i.alt])).toEqual([[landscape.width, landscape.height, "Wide"]])
  await test.info().attach("variant-media-receipts.json", { body: JSON.stringify(sent, null, 2), contentType: "application/json" })

  // Saving again without a variant's media (media: null) puts that account back on the shared media.
  const reset = await request.patch(`/v1/posts/${post.id}`, {
    data: { body: post.body, media: post.media, variants: [{ channelId: a.id, body: null, media: null }], expectedRevision: post.revision },
  })

  expect(reset.ok(), await reset.text()).toBe(true)
  expect((await json(reset, Post)).variants).toEqual([])
})

test("an account's limits are judged on the media it will get", async ({ request }) => {
  const [a, c] = await Promise.all([connectFake(request, unique("vm-limit-a")), connectFake(request, unique("vm-limit-c"))])
  const landscape = await uploadImage(request, LANDSCAPE_PNG, "image/png")
  const five = Array.from({ length: 5 }, () => ({ assetId: landscape.id, alt: "Wide" }))
  const one = [{ assetId: landscape.id, alt: "Wide" }]

  // Five images of its own are over the account's four.
  const over = await request.post("/v1/posts", { data: { body: "Too many own", media: one, variants: [{ channelId: a.id, body: null, media: five }], schedule: { channelIds: [a.id], dueAt: later() } } })
  expect(over.status()).toBe(422)
  expect((await over.json()).problems[a.id]).toEqual([expect.stringContaining("allows 4 images")])

  // Shared media over the limit does not block the account that has its own; it blocks the one that does not.
  const data = { body: "Own media saves it", media: five, variants: [{ channelId: a.id, body: null, media: one }] }
  const fine = await request.post("/v1/posts", { data: { ...data, schedule: { channelIds: [a.id], dueAt: later() } } })
  expect(fine.status(), await fine.text()).toBe(200)
  const blocked = await request.post("/v1/posts", { data: { ...data, schedule: { channelIds: [c.id], dueAt: later() } } })
  expect(blocked.status()).toBe(422)
  expect((await blocked.json()).problems[c.id]).toEqual([expect.stringContaining("allows 4 images")])

  const unknown = await request.post("/v1/posts", { data: { body: "Unknown", variants: [{ channelId: a.id, body: null, media: [{ assetId: "nope", alt: "x" }] }] } })
  expect(unknown.status()).toBe(422)
})

test("the composer gives one account its own media, previews it and publishes it", async ({ page, request }) => {
  const a = unique("vmui-a")
  const b = unique("vmui-b")
  const first = await connectFake(request, a)
  const second = await connectFake(request, b)
  // Both previews whole, so each one's picture can be read at once.
  await page.addInitScript(() => localStorage.setItem("j-post.previews-compare", "1"))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("One post, two pictures")
  await addAccounts(page, a, b)
  await page.locator('input[type="file"]').setInputFiles({ name: "landscape.png", mimeType: "image/png", buffer: LANDSCAPE_PNG })
  await page.getByRole("button", { name: "Use image" }).click()
  await expect(page.locator('[aria-label="Media in the post"] li img')).toHaveCount(1)

  await page.getByRole("button", { name: "Customize per account" }).click()
  await page.getByRole("menuitem", { name: new RegExp(b) }).click()
  await page.getByTestId(`variant-media-${second.id}`).getByRole("button", { name: "Use different media" }).click()
  const own = page.getByRole("list", { name: "Media for this account" })
  await expect(own.locator("img")).toHaveCount(1)
  await own.locator("li").first().hover()
  await page.getByRole("button", { name: "Remove image 1" }).click()
  await expect(page.getByTestId(`variant-media-${second.id}`)).toContainText("No media for this account")
  await expect(page.getByTestId(`preview-${second.id}`).locator("img")).toHaveCount(0)
  await expect(page.getByTestId(`preview-${first.id}`).locator("img")).toHaveCount(1)
  await page.screenshot({ path: `${SHOTS}/no-media-1440.png` })

  // A file attached on this account's tab goes to this account only.
  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
  await page.getByRole("button", { name: "Use image" }).click()
  await expect(own.locator("img")).toHaveCount(1)
  await expect(page.getByTestId(`preview-${second.id}`).locator("img")).toHaveCount(1)
  const srcs = await Promise.all([first.id, second.id].map((id) => page.getByTestId(`preview-${id}`).locator("img").getAttribute("src")))
  expect(srcs[0]).not.toBe(srcs[1])
  await page.screenshot({ path: `${SHOTS}/own-media-1440.png` })
  await page.getByRole("tab", { name: "Shared" }).click()
  await expect(page.locator('[aria-label="Media in the post"] li img')).toHaveCount(1)

  // Saved with the draft and back when it is reopened.
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  await expect(page).toHaveURL(/\/posts\/[0-9A-Z]{26}$/)
  const id = new URL(page.url()).pathname.split("/").pop()!
  const saved = await json(await request.get(`/v1/posts/${id}`), Post)
  expect(saved.media).toHaveLength(1)
  // "Customize per account" starts the account's own text as a copy of the shared text, so the variant has a body too.
  expect(saved.variants).toEqual([{ channelId: second.id, body: "One post, two pictures", media: [{ assetId: expect.any(String), alt: expect.any(String) }] }])
  expect(saved.variants[0]?.media?.[0]?.assetId).not.toBe(saved.media[0]?.assetId)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.getByRole("tab", { name: new RegExp(b) }).click()
  await expect(page.getByRole("list", { name: "Media for this account" }).locator("img")).toHaveCount(1)
  await page.screenshot({ path: `${SHOTS}/own-media-390.png`, fullPage: true })

  await page.setViewportSize({ width: 1440, height: 900 })
  await postNow(page)
  await page.getByRole("button", { name: "Publish" }).click()
  await expect.poll(async () => (await fakePosts(request, a))[0]?.images.length).toBe(1)
  await expect.poll(async () => (await fakePosts(request, b))[0]?.images.length).toBe(1)
  const [sentA, sentB] = [(await fakePosts(request, a))[0]!.images[0]!, (await fakePosts(request, b))[0]!.images[0]!]
  expect([sentA.width, sentA.height]).not.toEqual([sentB.width, sentB.height])
  await test.info().attach("variant-media-composer.json", { body: JSON.stringify({ a: sentA, b: sentB }, null, 2), contentType: "application/json" })
})
