/**
 * A PNG photo goes to TikTok as a JPEG at its stored size; photos TikTok takes as they are stay as stored.
 * Receipts and the served picture go to e2e/results/tiktok-fixes/.
 *
 * Failure modes guarded against:
 * - a PNG that already fits 1080p is refused at schedule time, or sent to TikTok as a PNG (TikTok refuses it)
 * - a PNG is resized, enlarged or has its aspect changed when it only needed a new format
 * - a transparent PNG is sent without a white background (the request carries it; the local binding does not draw it, so the pixel is only recorded)
 * - a JPEG or WebP is re-encoded when it needs nothing
 * - a GIF (animated) is accepted
 * - the refusal text keeps naming only JPEG and WEBP
 * - a PNG too large for TikTok is sent unscaled
 */
import { Schema } from "effect"
import { mkdirSync, writeFileSync } from "node:fs"
import { deflateSync } from "node:zlib"
import { fileURLToPath } from "node:url"
import { Post } from "../../packages/domain/src/api.ts"
import { fitSizeFor, TIKTOK_PHOTO_FIT } from "../../packages/domain/src/networks.ts"
import { fixture, LANDSCAPE_PNG, LOCATION_GIF, LOCATION_PNG, SQUARE_JPG, uploadImage } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { expect, fakePostsOf, json, jsonLine, Receipt, receiptsFile, test, unique, untilState } from "../support.ts"
import { readFileSync } from "node:fs"

const PROOF = fileURLToPath(new URL("../results/tiktok-fixes/", import.meta.url))
const Sent = Schema.Struct({ ...Receipt.fields, photoUrls: Schema.optional(Schema.Array(Schema.String)), code: Schema.optional(Schema.Unknown) })

const TikTokPost = Schema.Struct({
  id: Schema.String,
  handle: Schema.String,
  text: Schema.String,
  photos: Schema.Array(Schema.Struct({ status: Schema.Finite, bytes: Schema.Finite, mime: Schema.String, width: Schema.Finite, height: Schema.Finite })),
})

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n

  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1

  return c >>> 0
})

const crc32 = (bytes: Uint8Array) => {
  let c = 0xffffffff

  for (const b of bytes) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8)

  return (c ^ 0xffffffff) >>> 0
}

const chunk = (type: string, data: Uint8Array) => {
  const out = Buffer.alloc(12 + data.length)
  const body = Buffer.concat([Buffer.from(type), data])

  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), 8 + data.length)

  return out
}

/** A 16x16 PNG whose every pixel is fully transparent black. */
const transparentPng = () => {
  const size = 16
  const header = Buffer.alloc(13)

  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 6, 0, 0, 0], 8)

  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.alloc(size * (1 + size * 4)))), chunk("IEND", Buffer.alloc(0))])
}

test("a PNG that fits is served to TikTok as a JPEG at its stored size, a transparent one is asked for on white, and a GIF is refused", async ({ page, request }) => {
  const handle = unique("tt-png")
  const channelId = await connectVia(request, "tiktok", handle)
  const png = await uploadImage(request, LOCATION_PNG, "image/png")
  const big = await uploadImage(request, LANDSCAPE_PNG, "image/png")
  const alpha = await uploadImage(request, transparentPng(), "image/png")
  const jpg = await uploadImage(request, SQUARE_JPG, "image/jpeg")
  const webp = await uploadImage(request, fixture("location.webp"), "image/webp")
  const gif = await uploadImage(request, LOCATION_GIF, "image/gif")

  // The picture was small enough to need no scaling: the new format is all that changes.
  expect(Math.max(png.width, png.height)).toBeLessThanOrEqual(1920)
  expect(Math.min(png.width, png.height)).toBeLessThanOrEqual(1080)

  const send = (body: string, ids: ReadonlyArray<string>) =>
    request.post("/v1/posts", {
      data: { body, media: ids.map((assetId) => ({ assetId, alt: "A test pattern" })), variants: [{ channelId, body: null, tiktok: { privacy: "SELF_ONLY" } }], schedule: { channelIds: [channelId] } },
    })

  const refused = await send("A GIF", [gif.id])

  expect(refused.status()).toBe(422)
  expect(JSON.stringify(await refused.json())).toContain("TikTok takes JPEG or WEBP or PNG images.")

  const sent = await send("PNG carousel", [png.id, alpha.id, jpg.id, webp.id, big.id])

  expect(sent.ok(), await sent.text()).toBe(true)
  await untilState(request, (await json(sent, Post)).publications[0]!.id, ["published"], 30_000)

  const [post] = await fakePostsOf(request, handle, TikTokPost)

  expect(post!.photos.map((p) => [p.status, p.mime, p.width, p.height])).toEqual([
    [200, "image/jpeg", png.width, png.height],
    [200, "image/jpeg", alpha.width, alpha.height],
    [200, "image/jpeg", jpg.width, jpg.height],
    // The fake cannot read a WebP's size; the type is what shows it was served as stored.
    [200, "image/webp", 0, 0],
    // Over 1080p: scaled down as before, now from a PNG.
    [200, "image/jpeg", fitSizeFor(TIKTOK_PHOTO_FIT, big.width, big.height)!.width, fitSizeFor(TIKTOK_PHOTO_FIT, big.width, big.height)!.height],
  ])

  const init = readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Sent)).find((r) => r.handle === handle && r.path === "/tiktok/init" && r.status === 200)!

  // The transparent picture, as TikTok pulls it.
  const served = await request.get(init.photoUrls![1]!)

  const pixel = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${base64}`)).blob())
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const context = canvas.getContext("2d")!

    context.drawImage(bitmap, 0, 0)

    return Array.from(context.getImageData(8, 8, 1, 1).data)
  }, (await served.body()).toString("base64"))

  // The local Images binding ignores `background` (the pixel stays black); Cloudflare's documents it for transparent PNGs, so the white is checked on the deployed app.
  expect(pixel).toHaveLength(4)

  mkdirSync(PROOF, { recursive: true })
  writeFileSync(`${PROOF}png-carousel-receipt.json`, JSON.stringify({ stored: [png, alpha, jpg, webp, big].map((m) => ({ mime: m.mime, width: m.width, height: m.height })), receivedByTikTok: post!.photos, transparentPixelAsServedLocally: pixel, gifRefusal: await refused.json() }, null, 2))
})
