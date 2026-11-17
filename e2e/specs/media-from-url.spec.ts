/**
 * Failure modes, written before implementation:
 * - Non-HTTPS schemes, credentials, non-default ports or private destinations reach fetch.
 * - URL normalization hides decimal, octal, hex, mapped IPv6 or reserved addresses.
 * - Local HTTP/port exceptions or short deadlines escape the prod-guard's local-only gate.
 * - A redirect bypasses destination checks, follows automatically or exceeds three hops.
 * - A declared or streaming oversized body exhausts memory, including absent or false lengths.
 * - A slow header/body or redirect chain gets a fresh deadline instead of one overall budget.
 * - URL suffixes or Content-Type smuggle HTML, SVG, PDF or invalid media into storage.
 * - Network errors disclose response bodies, credentials or more than a short host error.
 * - URL uploads bypass image decode/format checks, GPS stripping, SHA-256 dedupe or video checks.
 * - Images/videos cannot attach and publish, or adapters change stored bytes or alt text.
 * - REST, MCP and CLI drift or expose a new endpoint without a parity decision.
 * - Deduped URL images overwrite existing AI descriptions or never fill an empty description.
 * - Movie/track v0/v1 offsets, audio-first tracks, rotation or bounded R2 moov reads give wrong facts.
 */
import { Invalid, Media } from "@postjr/domain/api"
import { Schema } from "effect"
import { createHash } from "node:crypto"
import { hasLocation } from "../../packages/image/src/metadata.ts"
import { CLIP_MP4, LOCATION_PNG, SQUARE_JPG, uploadImage } from "../fixtures.ts"
import { instance } from "../instance.ts"
import { connectFake, createPost, expect, FAKE, fakePostsOf, freshUser, json, OWNER, passwordAccount, schedule, SIGNED_OUT, test, unique, untilState } from "../support.ts"

const remote = (path: string) => `${FAKE()}/__url/${path}`

// A workspace of its own: images are deduped by their bytes, so the shared one may already hold these with a description of its own.
test("URL images and video use raw storage, strip location, dedupe and publish with supplied alt text", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  const receipts: Array<unknown> = []

  for (const [path, source, mime] of [["jpeg", SQUARE_JPG, "image/jpeg"], ["png", LOCATION_PNG, "image/png"], ["mp4", CLIP_MP4, "video/mp4"]] as const) {
    const response = await request.post("/v1/media/from-url", { data: { url: remote(path), alt: `URL ${path}` } })
    expect(response.ok(), await response.text()).toBe(true)
    const media = await json(response, Media)
    expect(media.mime).toBe(mime)
    const stored = await (await request.get(media.url)).body()
    expect(hasLocation(stored, mime)).toBe(false)

    if (path !== "png") expect(stored.equals(source)).toBe(true)

    if (path === "png") {
      expect(hasLocation(source, mime)).toBe(true)
      const raw = await uploadImage(request, source, mime)
      expect(raw).toEqual(media)
    }

    if (path === "jpeg") expect((await uploadImage(request, source, mime)).id).toBe(media.id)

    if (path === "mp4") expect(media).toMatchObject({ width: 640, height: 360, durationMs: 3000, bytes: CLIP_MP4.length })
    const handle = unique(`url-${path}`)
    const channel = await connectFake(request, handle)
    // No per-post alt: the URL input is kept as the asset's description and reused on scheduling.
    const post = await createPost(request, `From URL ${path}`, [{ assetId: media.id, alt: "" }])
    const scheduled = await schedule(request, post.id, [channel.id])
    await untilState(request, scheduled.publications[0]!.id, ["published"])

    const sent = (await fakePostsOf(request, handle, Schema.Struct({
      handle: Schema.String,
      images: Schema.Array(Schema.Struct({ alt: Schema.String })),
      video: Schema.optional(Schema.Struct({ alt: Schema.String, received: Schema.Struct({ sha256: Schema.String, bytes: Schema.Finite, contentLength: Schema.Finite }) })),
    })))[0]!

    expect(path === "mp4" ? sent.video?.alt : sent.images[0]?.alt).toBe(`URL ${path}`)

    if (path === "mp4") expect(sent.video?.received).toEqual({ bytes: stored.length, contentLength: stored.length, sha256: createHash("sha256").update(stored).digest("hex") })
    receipts.push({ path, media, publication: scheduled.publications[0]!.id, location: false, storedSha256: createHash("sha256").update(stored).digest("hex") })
  }

  await test.info().attach("url-media-publication.json", { body: JSON.stringify(receipts, null, 2), contentType: "application/json" })
  await context.close()
})

test("schemes, userinfo, ports, private names and normalized private IP literals are refused", async ({ request }) => {
  const urls = [
    "not a URL", "file:///etc/passwd", "ftp://example.com/image.jpg", "data:image/png;base64,AA==",
    "http://example.com/image.jpg", "http://169.254.169.254/", "https://user:pass@example.com/x",
    `${FAKE().replace("://", "://user:pass@")}/__url/jpeg`, "https://example.com:8443/x",
    ...["localhost", "localhost.", "a.localhost", "a.local", "a.internal", "a.INTERNAL.", "0.1.2.3", "127.0.0.1", "127.1",
      "2130706433", "0177.0.0.1", "0x7f000001", "0x7f.0.0.1", "10.1.2.3", "167772161", "012.0.0.1",
      "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "100.127.255.255",
      "224.0.0.1", "239.255.255.255", "255.255.255.255", "[::]", "[::1]", "[::ffff:127.0.0.1]", "[::ffff:a00:1]",
      "[fe80::1]", "[febf::1]", "[fc00::1]", "[fdff::1]", "[ff02::1]"].map((host) => `https://${host}/x`),
  ]

  const receipts: Array<unknown> = []

  for (const url of urls) {
    const response = await request.post("/v1/media/from-url", { data: { url } })
    expect(response.status(), url).toBe(422)
    const error = await json(response, Invalid)
    expect(error.message).toContain("public host")
    expect(error.message).not.toContain("pass@")
    receipts.push({ url, status: response.status() })
  }

  await test.info().attach("url-destination-refusals.json", { body: JSON.stringify(receipts), contentType: "application/json" })
})

test("redirects are manual, allow three hops and recheck every destination", async ({ request }) => {
  const accepted = await request.post("/v1/media/from-url", { data: { url: remote("redirect/3") } })
  expect(accepted.ok(), await accepted.text()).toBe(true)

  for (const path of ["redirect/4", "private-redirect", "credential-redirect", "missing-location", "port-redirect", "scheme-redirect"]) {
    const response = await request.post("/v1/media/from-url", { data: { url: remote(path) } })
    expect(response.status(), path).toBe(422)
  }
})

test("URL suffix and response type cannot smuggle HTML, SVG, PDF or broken media", async ({ request }) => {
  for (const path of ["html.jpg", "svg", "pdf", "broken-image", "broken-video"]) {
    const response = await request.post("/v1/media/from-url", { data: { url: remote(path) } })
    expect(response.status(), path).toBe(422)
    const error = await json(response, Invalid)
    expect(error.message).not.toContain("private fetched body marker")

    if (["html.jpg", "svg", "pdf"].includes(path)) expect(error.message).toBe(`PostJr can attach images, GIFs and videos. ${remote(path)} is none of these.`)
  }
})

test("image caps count streams and videos require a bounded declared length", async ({ request }) => {
  const started = Date.now()

  for (const path of ["large-image-length", "large-image-stream", "large-video-length"]) {
    const response = await request.post("/v1/media/from-url", { data: { url: remote(path) } })
    expect(response.status(), `${path}: ${await response.text()}`).toBe(413)
  }

  for (const path of ["large-video-stream", "video-no-length"]) {
    const response = await request.post("/v1/media/from-url", { data: { url: remote(path) } })
    expect(response.status(), await response.text()).toBe(422)
    expect((await json(response, Invalid)).message).toBe("The video server must send its size (Content-Length).")
  }

  const atLimit = await request.post("/v1/media/from-url", { data: { url: remote("image-limit") } })
  expect(atLimit.ok(), await atLimit.text()).toBe(true)
  expect((await json(atLimit, Media)).bytes).toBe(20 * 1024 * 1024)
  const videoLimit = await request.post("/v1/media/from-url", { data: { url: remote("video-limit") } })
  expect(videoLimit.ok(), await videoLimit.text()).toBe(true)
  const video = await json(videoLimit, Media)
  expect(video).toMatchObject({ bytes: 95_000_000, width: 640, height: 360, durationMs: 3000 })
  const range = await request.get(video.url, { headers: { range: "bytes=0-15" } })
  expect(range.status()).toBe(206)
  expect(range.headers()["content-range"]).toBe("bytes 0-15/95000000")
  expect((await range.body()).equals(CLIP_MP4.subarray(0, 16))).toBe(true)
  await test.info().attach("url-size-boundaries.json", { body: JSON.stringify({ imageLimit: 20 * 1024 * 1024, videoLimit: video.bytes, overLimitRefusals: 3, missingLengthRefusals: 2, elapsedMs: Date.now() - started }), contentType: "application/json" })
})

test("URL video facts use bounded movie boxes, video handlers and only quarter-turn rotation", async ({ request }) => {
  const receipts: Array<unknown> = []

  for (const variant of ["v0", "v1", "rotate90", "rotate270", "rotate180", "shear", "large", "eof", "metadata-limit", "tail-video", "large-header-video"]) {
    const path = variant.endsWith("video") ? variant : `facts/${variant}`
    const response = await request.post("/v1/media/from-url", { data: { url: remote(path) } })
    expect(response.ok(), `${variant}: ${await response.text()}`).toBe(true)
    const media = await json(response, Media)
    const rotated = variant === "rotate90" || variant === "rotate270"
    expect(media).toMatchObject({ width: rotated ? 360 : 640, height: rotated ? 640 : 360, durationMs: 3000 })
    expect(hasLocation(await (await request.get(media.url)).body(), media.mime)).toBe(false)
    receipts.push({ variant, media })
  }

  for (const variant of ["zero-timescale", "unknown-duration", "no-video", "truncated", "bad-version", "oversize"]) {
    const response = await request.post("/v1/media/from-url", { data: { url: remote(`facts/${variant}`) } })
    expect(response.status(), `${variant}: ${await response.text()}`).toBe(422)
    receipts.push({ variant, status: response.status() })
  }

  await test.info().attach("url-video-facts.json", { body: JSON.stringify(receipts), contentType: "application/json" })
})

test("URL alt fills empty descriptions but preserves a deduped asset's AI description", async ({ request }) => {
  const empty = await uploadImage(request, Buffer.concat([SQUARE_JPG, Buffer.from("dedupe-empty")]), "image/jpeg")
  const filled = await json(await request.post("/v1/media/from-url", { data: { url: remote("dedupe-empty"), alt: "Fill empty description" } }), Media)
  expect(filled.id).toBe(empty.id)
  const image = await uploadImage(request, Buffer.concat([SQUARE_JPG, Buffer.from("dedupe-ai")]), "image/jpeg")
  const described = await request.post(`/v1/media/${image.id}/describe`)
  expect(described.ok(), await described.text()).toBe(true)
  const { alt } = await described.json()
  expect(alt).toBe("A fake description of the image.")
  const uploaded = await json(await request.post("/v1/media/from-url", { data: { url: remote("dedupe-ai"), alt: "Do not overwrite AI" } }), Media)
  expect(uploaded.id).toBe(image.id)
  const channel = await connectFake(request, unique("url-dedupe-alt"))
  const post = await createPost(request, "Keep existing description", [{ assetId: uploaded.id, alt: "" }])
  const scheduled = await schedule(request, post.id, [channel.id])
  expect(scheduled.media[0]?.alt).toBe(alt)
  const emptyPost = await createPost(request, "Fill empty description", [{ assetId: filled.id, alt: "" }])
  const filledSchedule = await schedule(request, emptyPost.id, [channel.id])
  expect(filledSchedule.media[0]?.alt).toBe("Fill empty description")
  await test.info().attach("url-dedupe-description.json", { body: JSON.stringify({ assetId: uploaded.id, preservedAlt: alt, emptyAssetId: filled.id, filledAlt: filledSchedule.media[0]?.alt }), contentType: "application/json" })
})

test("slow headers, bodies and redirects share one short local deadline and errors name only the host", async ({ request }) => {
  for (const path of ["slow", "slow-headers", "slow-redirect/2"]) {
    const start = Date.now()
    const slow = await request.post("/v1/media/from-url", { data: { url: remote(path) } })
    expect(slow.status(), await slow.text()).toBe(422)
    expect((await json(slow, Invalid)).message).toBe("Could not fetch media from 127.0.0.1.")
    expect(Date.now() - start).toBeLessThan(7200)
  }

  for (const url of [remote("error"), "https://media-from-url.invalid/image"]) {
    const response = await request.post("/v1/media/from-url", { data: { url } })
    expect(response.status()).toBe(422)
    expect((await json(response, Invalid)).message).toBe(`Could not fetch media from ${new URL(url).hostname}.`)
  }
})

test("without the guarded fake setting HTTP, private hosts and non-default ports remain refused", async ({ playwright }) => {
  test.setTimeout(120_000)
  const inst = instance("url-production-gate", 7)
  const child = await inst.start({ stage: "prod", env: { FAKE_PROVIDER_URL: "", FAKE_PROVIDER_TIMEOUT_MS: "", FAKE_CHANNEL_LEASE_MS: "" } })
  const client = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })

  try {
    const signup = await client.post("/api/auth/sign-up/email", { headers: { origin: inst.base }, data: await passwordAccount(OWNER, inst.base) })
    expect(signup.ok(), await signup.text()).toBe(true)

    for (const url of [remote("jpeg"), "http://example.com/x", "https://example.com:8443/x", "https://127.0.0.1/x"]) {
      const response = await client.post("/v1/media/from-url", { data: { url } })
      expect(response.status(), url).toBe(422)
      expect((await json(response, Invalid)).message).toContain("public host")
    }
  } finally {
    await client.dispose()
    await inst.stop(child)
  }
})
