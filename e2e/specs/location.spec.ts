/**
 * Failure modes:
 * - API-key uploads bypass browser stripping and store or publish GPS.
 * - Old image originals are not stripped on publication.
 * - Removing EXIF rotates pixels, changes video length, offsets or playback.
 * - Fragmented, 64-bit, tail-moov, malformed or oversized boxes break streaming.
 * - The composer's unedited video or animated GIF retains metadata.
 * - A sanitizer-only assertion misses metadata recognized by ExifTool.
 */
import { expect, test, FAKE, stateDir } from "../support.ts"
import { Schema } from "effect"
import { readFileSync, mkdirSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { Media } from "../../packages/domain/src/api.ts"
import { hasLocation } from "../../packages/image/src/metadata.ts"
import { connectFake, CreatedKey, createPost, json, schedule, SIGNED_OUT, unique, untilState } from "../support.ts"
import { locationVideo } from "../location-video-fixtures.ts"

/** The window of a page whose init script below captures the upload's body. */
type Instrumented = Window & { captured?: { bytes: number[]; mime: string } }

const fixtures = [
  ["jpg", "image/jpeg"], ["png", "image/png"], ["webp", "image/webp"],
  ["gif", "image/gif"], ["mp4", "video/mp4"], ["mov", "video/quicktime"],
] as const

const META = { "x-media-width": "640", "x-media-height": "360", "x-media-duration-ms": "3000" }
const output = new URL("../results/location/", import.meta.url)
const source = (extension: string) => readFileSync(new URL(`../fixtures/location.${extension}`, import.meta.url))

const orientation = (b: Buffer) => {
  const marker = b.indexOf(Buffer.from("Exif\0\0"))
  expect(marker).toBeGreaterThanOrEqual(0)
  const start = marker + 6
  const little = b.toString("ascii", start, start + 2) === "II"
  const u16 = (p: number) => little ? b.readUInt16LE(p) : b.readUInt16BE(p)
  const u32 = (p: number) => little ? b.readUInt32LE(p) : b.readUInt32BE(p)
  const ifd = start + u32(start + 4)

  for (let i = 0; i < u16(ifd); i++) {
    const p = ifd + 2 + i * 12

    if (u16(p) === 0x112) return u16(p + 8)
  }

  return null
}

for (const variant of ["tail", "large", "©xyz", "loci"] as const) {
  test(`${variant} video location boxes are removed through the API`, async ({ request, page }) => {
    const bytes = locationVideo(variant)
    expect(hasLocation(bytes, "video/mp4")).toBe(true)
    const response = await request.post("/v1/media", { data: bytes, headers: { "content-type": "video/mp4", ...META } })
    expect(response.ok(), await response.text()).toBe(true)
    const asset = await json(response, Media)
    const clean = await (await request.get(asset.url)).body()
    expect(clean.length).toBe(bytes.length)
    expect(hasLocation(clean, "video/mp4")).toBe(false)
    expect(clean.includes(Buffer.from("+48.8584"))).toBe(false)
    mkdirSync(output, { recursive: true })
    writeFileSync(new URL(`stored-${variant}.mp4`, output), clean)
    await page.goto("/compose")
    expect(await page.evaluate(async (url) => {
      const video = document.createElement("video")
      video.src = url
      await new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => resolve()
        video.onerror = () => reject(new Error("Variant video cannot play"))
      })

      return video.duration
    }, asset.url)).toBeGreaterThan(0)
    await test.info().attach(`${variant}-video.json`, { body: JSON.stringify({ bytes: clean.length, location: false, playback: true }), contentType: "application/json" })
  })
}

test("malformed and oversized metadata keep uploads usable and preserve their byte count", async ({ request }) => {
  const clip = readFileSync(new URL("../fixtures/clip.mp4", import.meta.url))
  const oversized = Buffer.alloc(16 * 1024 * 1024 + 1)
  oversized.writeUInt32BE(oversized.length)
  oversized.write("udta", 4)
  const oversizedEof = Buffer.from(oversized)
  oversizedEof.writeUInt32BE(0)
  const broken = Buffer.alloc(19)
  broken.writeUInt32BE(64)
  broken.write("moov", 4)

  for (const metadata of [oversized, oversizedEof, broken, Buffer.from([0, 0, 0, 1, 109, 111, 111])]) {
    const input = Buffer.concat([clip, metadata])
    const response = await request.post("/v1/media", { data: input, headers: { "content-type": "video/mp4", ...META } })
    expect(response.ok(), await response.text()).toBe(true)
    const asset = await json(response, Media)
    const received = await (await request.get(asset.url)).body()
    expect(received.length).toBe(input.length)
    expect(Buffer.compare(received, input)).toBe(0)
  }
})

for (const [extension, mime] of fixtures) {
  test(`API-key ${extension} upload and publication remove location without damaging media`, async ({ request, playwright, baseURL, page }) => {
    const bytes = source(extension)
    expect(hasLocation(bytes, mime)).toBe(true)
    const created = await request.post("/v1/api-keys", { data: { name: unique("location") } })
    const { key } = await json(created, CreatedKey)
    const client = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { authorization: `Bearer ${key}` } })

    try {
      const handle = unique(`location-${extension}`)
      const channel = await connectFake(client, handle)
      const headers = mime.startsWith("video/") ? { "content-type": mime, ...META } : { "content-type": mime }
      const response = await client.post("/v1/media", { data: bytes, headers })
      expect(response.ok(), await response.text()).toBe(true)
      const asset = await json(response, Media)
      const fetched = await client.get(asset.url)
      expect(fetched.ok()).toBe(true)
      const clean = await fetched.body()
      expect(hasLocation(clean, mime)).toBe(false)

      if (mime.startsWith("video/")) expect(clean.length).toBe(bytes.length)

      if (extension === "jpg") expect(orientation(clean)).toBe(6)
      mkdirSync(output, { recursive: true })
      writeFileSync(new URL(`stored.${extension}`, output), clean)

      if (mime.startsWith("video/")) {
        await page.goto("/compose")

        const duration = await page.evaluate(async (url) => {
          const video = document.createElement("video")
          video.muted = true
          video.src = url
          await new Promise<void>((resolve, reject) => {
            video.onloadeddata = () => resolve()
            video.onerror = () => reject(new Error("Stored video cannot play"))
          })

          return video.duration
        }, asset.url)

        expect(duration).toBeGreaterThan(0)
      }

      // Only images were stored before upload stripping; PNG fixtures cannot be restored byte for byte.
      const legacy = !mime.startsWith("video/") && extension !== "png"
      const restore = (mode: string) => execFileSync("bun", ["--no-env-file", "restore-location-original.ts", asset.id, extension, mode], { cwd: `${import.meta.dirname}/..`, encoding: "utf8", env: { ...process.env, E2E_STATE_DIR: stateDir() } })

      if (legacy) {
        expect(restore("original")).toContain("GPS-bearing legacy original")
        expect(hasLocation(await (await client.get(asset.url)).body(), mime)).toBe(true)
      }

      try {
        const post = await createPost(client, `Clean ${extension}`, [{ assetId: asset.id, alt: "Synthetic public landmark coordinates" }])
        const { publications } = await schedule(client, post.id, [channel.id])
        await untilState(client, publications[0]!.id, ["published"])
        const { uploads } = await json(await request.get(`${FAKE()}/__media?handle=${handle}`), Schema.Struct({ uploads: Schema.Array(Schema.Struct({ id: Schema.String })) }))
        expect(uploads).toHaveLength(1)
        const received = await (await request.get(`${FAKE()}/__media/${uploads[0]!.id}`)).body()
        expect(hasLocation(received, mime)).toBe(false)
        expect(received.length).toBe(clean.length)
        expect(Buffer.compare(received, clean)).toBe(0)
        writeFileSync(new URL(`published.${extension}`, output), received)
        await test.info().attach(`location-${extension}.json`, {
          body: JSON.stringify({ extension, mime, inputBytes: bytes.length, storedBytes: clean.length, publishedBytes: received.length, inputLocation: true, storedLocation: false, publishedLocation: false, legacyOriginalRestored: legacy, orientation: extension === "jpg" ? orientation(clean) : null }, null, 2),
          contentType: "application/json",
        })
      } finally { if (legacy) restore("clean") }
    } finally { await client.dispose() }
  })
}

for (const [extension, mime] of [fixtures[0], fixtures[3], fixtures[4]]) {
  test(`composer ${extension} is already clean before the upload leaves the browser`, async ({ page, request }) => {
    // Chromium does not expose Blob upload bodies through postDataBuffer. Observe
    // the original Blob at fetch, before native networking or server stripping.
    await page.addInitScript(() => {
      const original = window.fetch
      window.fetch = Object.assign(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        // The client calls fetch with the whole URL.
        if (new URL(input instanceof Request ? input.url : String(input), location.href).pathname === "/v1/media" && init?.body instanceof Blob) {
          const instrumented: Instrumented = window
          instrumented.captured = { bytes: Array.from(new Uint8Array(await init.body.arrayBuffer())), mime: init.body.type }
        }

        return original(input, init)
      }, original)
    })
    await page.goto("/compose")
    await page.locator('input[type="file"]').setInputFiles({ name: `location.${extension}`, mimeType: mime, buffer: source(extension) })
    const upload = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/v1/media")
    await page.getByRole("button", { name: mime.startsWith("video/") ? "Use video" : "Use image" }).click()
    const sent = await upload
    expect(sent.ok()).toBe(true)

    const captured = await page.evaluate(() => {
      const instrumented: Instrumented = window

      return instrumented.captured!
    })

    const bytes = Buffer.from(captured.bytes)
    expect(bytes.length).toBeGreaterThan(0)
    expect(hasLocation(bytes, captured.mime)).toBe(false)
    const asset = await json(sent, Media)
    expect(hasLocation(await (await request.get(asset.url)).body(), captured.mime)).toBe(false)
    await expect(page.locator(mime.startsWith("video/") ? "li video" : "li img")).toHaveCount(1)

    if (extension === "jpg") expect(await page.locator("li img").evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([64, 96])
    await test.info().attach(`browser-${extension}.json`, { body: JSON.stringify({ bytes: bytes.length, location: false }), contentType: "application/json" })
  })
}
