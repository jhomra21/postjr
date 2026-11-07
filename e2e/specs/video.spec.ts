/**
 * Video, through the API (the composer's editing is covered with the UI below).
 * fixtures/clip.mp4 is 3 s of 640x360 H.264 and AAC, made with:
 *   ffmpeg -f lavfi -i testsrc2=size=640x360:rate=30:duration=3 -f lavfi -i sine=frequency=440:sample_rate=48000:duration=3 \
 *     -c:v libx264 -profile:v main -pix_fmt yuv420p -g 30 -c:a aac -b:a 64k -movflags +faststart clip.mp4
 *
 * Failure modes guarded against:
 * - a video is buffered or altered on its way to the network (bytes or hash differ, no Content-Length)
 * - a file that is not video, or a video without its size and duration, is stored
 * - a post mixes a video with images, or exceeds a network's video limits, and still schedules
 * - a network that processes video later never gets the post created
 * - <video> cannot seek because the file endpoint ignores Range
 * - the composer uploads the original instead of its edit, or reports the wrong size or duration
 * - a square transcode exceeds the social-network short-side cap
 * - frame-rate options encode at the selected rate or keep the capped original rate
 * - hiding the page during a failed transcode does not restart it when visible
 * - a visible-page conversion failure is not hidden or retried
 * - segmented encoding changes the result: a frame is duplicated or dropped at a cut, the duration drifts
 *   by a frame per cut, audio is offset from video, or the output does not play
 * - a failure in the middle of segment 2 or later restarts at 0%, resumes at the wrong place, shows an
 *   error, or yields a file whose duration or frame count differs from an uninterrupted run
 * - progress moves backwards after a resume
 * - a run that keeps finishing segments gives up after two failures
 * - failures that finish no segment retry forever or never show the error
 * - splitting makes ordinary processing noticeably slower (timings are attached)
 * The 22 s clip is made in the page with Mediabunny's CanvasSource and AudioBufferSource (H.264 and Opus
 * in MP4), because Chromium is the only encoder available to the suite and Node has no WebCodecs.
 */
import { expect, test, type APIRequestContext, type Page, FAKE } from "../support.ts"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { ALL_FORMATS, BlobSource, BufferTarget, EncodedPacketSink, EncodedVideoPacketSource, Input, Mp4OutputFormat, Output } from "mediabunny"
import { connectFake, createPost, fakeFor, schedule, unique, untilState } from "../support.ts"

const CLIP = readFileSync(new URL("../fixtures/clip.mp4", import.meta.url))
const PNG = readFileSync(new URL("../fixtures/landscape.png", import.meta.url))
const META = { "x-media-width": "640", "x-media-height": "360", "x-media-duration-ms": "3000" }

const uploadVideo = async (request: APIRequestContext, headers: Record<string, string> = META, data: Buffer = CLIP) =>
  request.post("/v1/media", { data, headers: { "content-type": "video/mp4", ...headers } })

const video = async (request: APIRequestContext, headers: Record<string, string> = META) => {
  const response = await uploadVideo(request, headers)
  expect(response.ok(), await response.text()).toBe(true)
  return (await response.json()) as { id: string; kind: string; bytes: number; width: number; height: number; durationMs: number; url: string }
}

interface SentVideo {
  mime: string
  alt: string
  width: number
  height: number
  durationMs: number
  bytes: number
  received: { bytes: number; sha256: string; contentLength: number | null }
}

const sentVideo = async (request: APIRequestContext, handle: string) => {
  const { posts } = (await (await request.get(`${FAKE()}/__posts`)).json()) as { posts: Array<{ handle: string; video?: SentVideo }> }
  return posts.find((p) => p.handle === handle)?.video
}

test("a video streams to the network unchanged, with its size, duration and alt text", async ({ request }) => {
  const handle = unique("video")
  const channel = await connectFake(request, handle)
  const media = await video(request)
  expect(media).toMatchObject({ kind: "video", bytes: CLIP.length, width: 640, height: 360, durationMs: 3000 })

  const post = await createPost(request, "A short clip", [{ assetId: media.id, alt: "A test pattern with a tone" }])
  const { publications } = await schedule(request, post.id, [channel.id])
  await untilState(request, publications[0]!.id, ["published"])
  const sent = await sentVideo(request, handle)
  expect(sent).toMatchObject({ mime: "video/mp4", alt: "A test pattern with a tone", width: 640, height: 360, durationMs: 3000, bytes: CLIP.length })
  expect(sent!.received).toEqual({ bytes: CLIP.length, sha256: createHash("sha256").update(CLIP).digest("hex"), contentLength: CLIP.length })
})

test("a network that processes the video first creates the post once it is ready", async ({ request }) => {
  const handle = unique("video-async")
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, { processMs: 2000 })
  const media = await video(request)
  const post = await createPost(request, "Processed later", [{ assetId: media.id, alt: "A test pattern" }])
  const { publications } = await schedule(request, post.id, [channel.id])
  await untilState(request, publications[0]!.id, ["processing"])
  await untilState(request, publications[0]!.id, ["published"], 30_000)
  expect((await sentVideo(request, handle))?.received.bytes).toBe(CLIP.length)
})

test("files that are not usable video are refused", async ({ request }) => {
  const { "x-media-duration-ms": _, ...noDuration } = META
  expect((await uploadVideo(request, noDuration)).status()).toBe(422)
  expect((await uploadVideo(request, { ...META, "x-media-width": "-5" })).status()).toBe(422)
  expect((await uploadVideo(request, META, Buffer.from("x".repeat(64)))).status()).toBe(422)
  const webm = await request.post("/v1/media", { data: CLIP, headers: { "content-type": "video/webm", ...META } })
  expect(webm.status()).toBe(422)
})

test("a video on its own and within the network's limits is the only video that schedules", async ({ request }) => {
  const channel = await connectFake(request, unique("video-rules"))
  const clip = await video(request)
  const image = (await (await request.post("/v1/media", { data: PNG, headers: { "content-type": "image/png" } })).json()) as { id: string }

  const mixed = await createPost(request, "Clip and picture", [{ assetId: clip.id, alt: "Clip" }, { assetId: image.id, alt: "Picture" }])
  const refused = await request.post(`/v1/posts/${mixed.id}/schedule`, { data: { channelIds: [channel.id] } })
  expect(refused.status()).toBe(422)
  expect(JSON.stringify(await refused.json())).toContain("takes one video on its own")

  // The test network allows a minute; the declared duration is what the rules see.
  const long = await video(request, { ...META, "x-media-duration-ms": "120000" })
  const tooLong = await createPost(request, "Long clip", [{ assetId: long.id, alt: "Clip" }])
  const response = await request.post(`/v1/posts/${tooLong.id}/schedule`, { data: { channelIds: [channel.id] } })
  expect(response.status()).toBe(422)
  expect(JSON.stringify(await response.json())).toContain("allows videos up to 1 minute")
})

test("the file endpoint serves byte ranges so a video can seek", async ({ request }) => {
  const media = await video(request)
  const whole = await request.get(media.url)
  expect(whole.headers()["accept-ranges"]).toBe("bytes")
  expect((await whole.body()).length).toBe(CLIP.length)
  const part = await request.get(media.url, { headers: { range: "bytes=100-199" } })
  expect(part.status()).toBe(206)
  expect(part.headers()["content-range"]).toBe(`bytes 100-199/${CLIP.length}`)
  expect(Buffer.compare(await part.body(), CLIP.subarray(100, 200))).toBe(0)
  const tail = await request.get(media.url, { headers: { range: "bytes=-10" } })
  expect(tail.headers()["content-range"]).toBe(`bytes ${CLIP.length - 10}-${CLIP.length - 1}/${CLIP.length}`)
})

test("the composer trims and crops a video in the browser before it uploads", async ({ page, request }) => {
  const handle = unique("video-ui")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Edited clip")
  await page.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await page.locator('input[type="file"]').setInputFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: CLIP })
  const editor = page.getByTestId("media-editor")
  await editor.getByRole("combobox", { name: "Crop" }).selectOption({ label: "Square (1:1)" })
  await editor.getByLabel("Trim start (seconds)").fill("0.5")
  await editor.getByLabel("Trim end (seconds)").fill("2")
  await editor.getByRole("button", { name: "Use video" }).click()
  await expect(page.locator("li video")).toHaveCount(1, { timeout: 60_000 })
  await expect(page.getByLabel("Alt text")).toHaveValue("A fake description of the image.", { timeout: 60_000 })
  await page.screenshot({ path: test.info().outputPath("compose-video.png"), fullPage: true })
  await page.getByRole("button", { name: "Publish" }).click()

  await expect.poll(() => sentVideo(request, handle), { timeout: 30_000 }).toBeTruthy()
  const sent = (await sentVideo(request, handle))!
  // The 640x360 source cropped square is 360x360; trimming 0.5-2 s leaves about 1.5 s.
  expect(sent).toMatchObject({ mime: "video/mp4", alt: "A fake description of the image.", width: 360, height: 360 })
  expect(sent.durationMs).toBeGreaterThanOrEqual(1400)
  expect(sent.durationMs).toBeLessThanOrEqual(1600)
  expect(sent.received.bytes).toBe(sent.bytes)
  expect(sent.bytes).not.toBe(CLIP.length)
})

test("a square transcode from a large source is limited to 1080 pixels", async ({ page, request }) => {
  const handle = unique("video-square-size")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByRole("checkbox", { name: new RegExp(handle) }).check()
  const { bytes, seconds } = await page.evaluate(async () => {
    const canvas = document.createElement("canvas")
    canvas.width = 2160
    canvas.height = 2160
    const context = canvas.getContext("2d")!
    context.fillStyle = "#357"
    context.fillRect(0, 0, canvas.width, canvas.height)
    const stream = canvas.captureStream(0)
    const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8" })
    const chunks: Blob[] = []
    recorder.ondataavailable = (event) => chunks.push(event.data)
    const stopped = new Promise<void>((resolve) => (recorder.onstop = () => resolve()))
    recorder.start()
    for (let frame = 0; frame < 12; frame += 1) {
      context.fillStyle = `rgb(${frame * 20}, 80, 120)`
      context.fillRect(0, 0, canvas.width, canvas.height)
      track.requestFrame()
      // The software VP8 encoder needs this long per 2160 px frame on a busy
      // machine; animation frames came faster and it dropped all but one.
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    // The clip ends at the last frame the encoder kept, and a busy encoder
    // (parallel workers) drops the last ones. Once it is idle, one more frame
    // is always kept, so the clip lasts past 1.2 s however loaded the machine is.
    await new Promise((resolve) => setTimeout(resolve, 600))
    track.requestFrame()
    await new Promise((resolve) => setTimeout(resolve, 400))
    recorder.stop()
    await stopped
    const blob = new Blob(chunks, { type: recorder.mimeType })
    const video = document.createElement("video")
    video.src = URL.createObjectURL(blob)
    const seconds = await new Promise<number>((resolve) => {
      video.onloadedmetadata = () => resolve(video.duration)
      video.onerror = () => resolve(0)
    })
    return { bytes: Array.from(new Uint8Array(await blob.arrayBuffer())), seconds }
  })
  expect(seconds, "the recorded source video").toBeGreaterThan(0.5)
  await page.locator('input[type="file"]').setInputFiles({ name: "large-square.webm", mimeType: "video/webm", buffer: Buffer.from(bytes) })
  const editor = page.getByTestId("media-editor")
  await editor.getByRole("combobox", { name: "Crop" }).selectOption({ label: "Square (1:1)" })
  await editor.getByRole("button", { name: "Use video" }).click()
  const attached = page.locator("li video")
  await expect(attached).toHaveCount(1, { timeout: 60_000 })
  await expect.poll(() => attached.evaluate((element: HTMLVideoElement) => [element.videoWidth, element.videoHeight])).toEqual([1080, 1080])
  await test.info().attach("video-square-size.json", {
    body: JSON.stringify({ source: [2160, 2160], output: [1080, 1080] }),
    contentType: "application/json",
  })
})

test("frame-rate choices produce 30 fps or preserve 60 fps", async ({ page, request }) => {
  const handle = unique("video-frame-rate")
  await connectFake(request, handle)
  await page.goto("/compose")
  const sourceInput = new Input({ source: new BlobSource(new Blob([CLIP])), formats: ALL_FORMATS })
  let source: number[]
  try {
    const track = (await sourceInput.getPrimaryVideoTrack())!
    const packets = new EncodedVideoPacketSource((await track.getCodec())!)
    const target = new BufferTarget()
    const output = new Output({ format: new Mp4OutputFormat(), target })
    output.addVideoTrack(packets, { frameRate: 60 })
    await output.start()
    const decoderConfig = (await track.getDecoderConfig())!
    for await (const packet of new EncodedPacketSink(track).packets()) {
      await packets.add(packet.clone({ timestamp: packet.timestamp / 2, duration: packet.duration / 2 }), { decoderConfig })
    }
    await output.finalize()
    source = Array.from(new Uint8Array(target.buffer!))
  } finally {
    sourceInput.dispose()
  }
  const outputRate = async (bytes: number[]) => {
    const input = new Input({ source: new BlobSource(new Blob([new Uint8Array(bytes)])), formats: ALL_FORMATS })
    try {
      return (await (await input.getPrimaryVideoTrack())!.computePacketStats()).averagePacketRate
    } finally {
      input.dispose()
    }
  }
  const sourceRate = await outputRate(source)
  const attachAndRead = async (choice: "Original" | "30 fps (faster)") => {
    await page.goto("/compose")
    await page.getByRole("checkbox", { name: new RegExp(handle) }).check()
    await page.locator('input[type="file"]').setInputFiles({ name: "source-60fps.mp4", mimeType: "video/mp4", buffer: Buffer.from(source) })
    const editor = page.getByTestId("media-editor")
    await editor.getByRole("combobox", { name: "Crop" }).selectOption({ label: "Square (1:1)" })
    await editor.getByRole("combobox", { name: "Frame rate" }).selectOption({ label: choice })
    await editor.getByRole("button", { name: "Use video" }).click()
    const attached = page.locator("li video")
    await expect(attached).toBeVisible({ timeout: 60_000 })
    const bytes = await attached.evaluate(async (element: HTMLVideoElement) => Array.from(new Uint8Array(await (await fetch(element.src)).arrayBuffer())))
    return outputRate(bytes)
  }
  const thirty = await attachAndRead("30 fps (faster)")
  const original = await attachAndRead("Original")
  expect(sourceRate).toBeGreaterThanOrEqual(55)
  expect(sourceRate).toBeLessThanOrEqual(62)
  expect(thirty).toBeGreaterThanOrEqual(28)
  expect(thirty).toBeLessThanOrEqual(32)
  expect(original).toBeGreaterThanOrEqual(55)
  expect(original).toBeLessThanOrEqual(61)
  await test.info().attach("video-frame-rate.json", {
    body: JSON.stringify({ sourceFps: sourceRate, thirtyFpsOutput: thirty, originalOutput: original }),
    contentType: "application/json",
  })
})

test("a failed transcode hidden in the background restarts after the page is visible", async ({ page, request }) => {
  const handle = unique("video-background")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await page.locator('input[type="file"]').setInputFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: CLIP })
  await page.evaluate(() => {
    let state = "hidden"
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state })
    Object.defineProperty(window, "__setVisibility", {
      configurable: true,
      value: (next: string) => {
        state = next
        document.dispatchEvent(new Event("visibilitychange"))
      },
    })
    // oxlint-disable-next-line typescript/unbound-method -- saved to monkeypatch, then called with apply(this, args)
    const decode = VideoDecoder.prototype.decode
    let fail = true
    VideoDecoder.prototype.decode = function (...args) {
      if (fail) {
        fail = false
        throw new Error("injected decoder failure")
      }
      return decode.apply(this, args)
    }
  })
  const editor = page.getByTestId("media-editor")
  await editor.getByRole("combobox", { name: "Crop" }).selectOption({ label: "Square (1:1)" })
  await editor.getByRole("button", { name: "Use video" }).click()
  await expect(editor.getByRole("status")).toContainText("J-Post was in the background")
  await page.evaluate(() => (window as unknown as { __setVisibility: (next: string) => void }).__setVisibility("visible"))
  await expect(page.locator("li video")).toHaveCount(1, { timeout: 60_000 })
  await expect(page.getByRole("alert")).toHaveCount(0)
  await test.info().attach("video-background-restart.json", {
    body: JSON.stringify({ hiddenFailureRestarted: true, attachedVideo: true, errorShown: false }),
    contentType: "application/json",
  })
})

test("a visible-page transcode failure remains an error", async ({ page, request }) => {
  const handle = unique("video-visible-failure")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await page.locator('input[type="file"]').setInputFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: CLIP })
  await page.evaluate(() => {
    // oxlint-disable-next-line typescript/unbound-method -- saved to monkeypatch, then called with apply(this, args)
    const decode = VideoDecoder.prototype.decode
    let fail = true
    VideoDecoder.prototype.decode = function (...args) {
      if (fail) {
        fail = false
        throw new Error("injected decoder failure")
      }
      return decode.apply(this, args)
    }
  })
  const editor = page.getByTestId("media-editor")
  await editor.getByRole("combobox", { name: "Crop" }).selectOption({ label: "Square (1:1)" })
  await editor.getByRole("button", { name: "Use video" }).click()
  await expect(page.getByRole("alert")).toContainText("injected decoder failure")
  await test.info().attach("video-visible-failure.json", {
    body: JSON.stringify({ hidden: false, errorShown: true, message: "injected decoder failure" }),
    contentType: "application/json",
  })
})

// ---- Long clips: segmented encoding and resuming ----

const MEDIABUNNY_ESM = readFileSync(new URL("../node_modules/mediabunny/dist/bundles/mediabunny.min.mjs", import.meta.url), "utf8")
const SECONDS = 22
const TRIM = { start: 0.5, end: 21.5 }

/** 22 s of numbered 640x360 frames and a sine tone, as H.264 and Opus in MP4. */
const generateClip = async (page: Page, fps: number) => {
  const base64 = await page.evaluate(
    async ({ source, seconds, fps }) => {
      // oxlint-disable-next-line typescript/no-implied-eval -- page.evaluate code cannot use import(); this loads the bundled Mediabunny from a blob URL
      const mb = await new Function("url", "return import(url)")(URL.createObjectURL(new Blob([source], { type: "text/javascript" })))
      const canvas = new OffscreenCanvas(640, 360)
      const context = canvas.getContext("2d")!
      const target = new mb.BufferTarget()
      const output = new mb.Output({ format: new mb.Mp4OutputFormat(), target })
      const video = new mb.CanvasSource(canvas, { codec: "avc", bitrate: 1_500_000 })
      const audio = new mb.AudioBufferSource({ codec: "opus", bitrate: 64_000 })
      output.addVideoTrack(video, { frameRate: fps })
      output.addAudioTrack(audio)
      await output.start()
      const tone = new AudioBuffer({ length: 48_000 * seconds, sampleRate: 48_000, numberOfChannels: 1 })
      const samples = tone.getChannelData(0)
      for (let i = 0; i < samples.length; i += 1) samples[i] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / 48_000)
      await Promise.all([
        audio.add(tone),
        (async () => {
          for (let frame = 0; frame < seconds * fps; frame += 1) {
            context.fillStyle = `hsl(${(frame * 3) % 360}, 60%, 40%)`
            context.fillRect(0, 0, 640, 360)
            context.fillStyle = "#fff"
            context.fillRect((frame * 7) % 600, 150, 40, 60)
            context.font = "48px sans-serif"
            context.fillText(String(frame), 20, 60)
            await video.add(frame / fps, 1 / fps)
          }
        })(),
      ])
      video.close()
      audio.close()
      await output.finalize()
      return await new Promise<string>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve((reader.result as string).split(",")[1]!)
        reader.readAsDataURL(new Blob([target.buffer!]))
      })
    },
    { source: MEDIABUNNY_ESM, seconds: SECONDS, fps },
  )
  return Buffer.from(base64, "base64")
}

interface Analysis {
  durationMs: number
  frames: number
  audioDurationMs: number
  firstVideoMs: number
  firstAudioMs: number
  bytes: number
}

const analyze = async (bytes: Buffer): Promise<Analysis> => {
  const input = new Input({ source: new BlobSource(new Blob([new Uint8Array(bytes)])), formats: ALL_FORMATS })
  try {
    const video = (await input.getPrimaryVideoTrack())!
    const audio = (await input.getPrimaryAudioTrack())!
    return {
      durationMs: Math.round((await video.computeDuration()) * 1000),
      frames: (await video.computePacketStats()).packetCount,
      audioDurationMs: Math.round((await audio.computeDuration()) * 1000),
      firstVideoMs: Math.round((await video.getFirstTimestamp()) * 1000),
      firstAudioMs: Math.round((await audio.getFirstTimestamp()) * 1000),
      bytes: bytes.length,
    }
  } finally {
    input.dispose()
  }
}

/** Fakes a hidden page; the composer treats a failure after this as a background failure. */
const fakeVisibility = (page: Page, initial: "hidden" | "visible") =>
  page.evaluate((initial) => {
    let state = initial
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state })
    Object.defineProperty(window, "__setVisibility", {
      configurable: true,
      value: (next: string) => {
        state = next as typeof initial
        document.dispatchEvent(new Event("visibilitychange"))
      },
    })
  }, initial)

const setVisibility = (page: Page, next: "hidden" | "visible") =>
  page.evaluate((next) => (window as unknown as { __setVisibility: (next: string) => void }).__setVisibility(next), next)

/** Throws from VideoEncoder.encode on the numbered calls (counted from page load), or on every call. */
const failEncoder = (page: Page, calls: number[] | "always") =>
  page.evaluate((calls) => {
    // oxlint-disable-next-line typescript/unbound-method -- saved to monkeypatch, then called with apply(this, args)
    const encode = VideoEncoder.prototype.encode
    let count = 0
    VideoEncoder.prototype.encode = function (...args) {
      count += 1
      if (calls === "always" || calls.includes(count)) throw new Error(`injected encoder failure at call ${count}`)
      return encode.apply(this, args)
    }
  }, calls)

/** Records every distinct status text the editor shows. */
const recordStatus = (page: Page) =>
  page.evaluate(() => {
    const seen: string[] = []
    ;(window as unknown as { __status: string[] }).__status = seen
    new MutationObserver(() => {
      const text = document.querySelector('[data-testid="media-editor"] [role="status"]')?.textContent
      if (text && text !== seen[seen.length - 1]) seen.push(text)
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  })

const statusLog = (page: Page) => page.evaluate(() => (window as unknown as { __status: string[] }).__status.slice())
const percentOf = (text: string) => Number(/(\d+)%/.exec(text)?.[1])

interface LongRun {
  clip: Buffer
  analysis: Analysis
  elapsedMs: number
  status: string[]
  output: Buffer
}

/** Crops to a square, trims, optionally fails the encoder, and returns what the composer attached. */
const processLong = async (
  page: Page,
  request: APIRequestContext,
  options: { fps: number; rate: "Original" | "30 fps (faster)"; failures?: number[] | "always"; hidden?: boolean; resumes?: number },
) => {
  const handle = unique("video-long")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByRole("checkbox", { name: new RegExp(handle) }).check()
  const clip = await generateClip(page, options.fps)
  await page.locator('input[type="file"]').setInputFiles({ name: "long.mp4", mimeType: "video/mp4", buffer: clip })
  if (options.hidden) await fakeVisibility(page, "hidden")
  if (options.failures) await failEncoder(page, options.failures)
  await recordStatus(page)
  const editor = page.getByTestId("media-editor")
  await editor.getByRole("combobox", { name: "Crop" }).selectOption({ label: "Square (1:1)" })
  await editor.getByRole("combobox", { name: "Frame rate" }).selectOption({ label: options.rate })
  await editor.getByLabel("Trim start (seconds)").fill(String(TRIM.start))
  await editor.getByLabel("Trim end (seconds)").fill(String(TRIM.end))
  const started = Date.now()
  await editor.getByRole("button", { name: "Use video" }).click()
  for (let resume = 1; resume <= (options.resumes ?? 0); resume += 1) {
    await expect.poll(async () => (await statusLog(page)).filter((text) => text.includes("resumed at")).length, { timeout: 60_000 }).toBe(resume)
    await setVisibility(page, "visible")
    await setVisibility(page, "hidden")
  }
  if (options.hidden) await setVisibility(page, "visible")
  const attached = page.locator("li video")
  await expect(attached).toHaveCount(1, { timeout: 80_000 })
  const elapsedMs = Date.now() - started
  const base64 = await attached.evaluate(
    async (element: HTMLVideoElement) => {
      const blob = await (await fetch(element.src)).blob()
      return new Promise<string>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve((reader.result as string).split(",")[1]!)
        reader.readAsDataURL(blob)
      })
    },
  )
  const output = Buffer.from(base64, "base64")
  return { clip, analysis: await analyze(output), elapsedMs, status: await statusLog(page), output } satisfies LongRun
}

const expectLongOutput = (analysis: Analysis, fps: number) => {
  const frame = 1000 / fps
  const trimmedMs = (TRIM.end - TRIM.start) * 1000
  expect(Math.abs(analysis.durationMs - trimmedMs)).toBeLessThanOrEqual(frame)
  expect(Math.abs(analysis.frames - (trimmedMs / 1000) * fps)).toBeLessThanOrEqual(1)
  expect(Math.abs(analysis.audioDurationMs - trimmedMs)).toBeLessThanOrEqual(60)
  expect(Math.abs(analysis.firstVideoMs - analysis.firstAudioMs)).toBeLessThan(50)
  expect(analysis.bytes).toBeLessThanOrEqual(95_000_000)
}

for (const { fps, rate, outFps } of [
  { fps: 30, rate: "Original", outFps: 30 },
  { fps: 60, rate: "30 fps (faster)", outFps: 30 },
] as const) {
  test(`a 22 s ${fps} fps clip cropped and trimmed in segments keeps duration, frames and sound (${rate})`, async ({ page, request }) => {
    const run = await processLong(page, request, { fps, rate })
    expectLongOutput(run.analysis, outFps)
    const percents = run.status.filter((text) => text.startsWith("Processing video") && text.includes("%")).map(percentOf)
    expect(percents).toEqual([...percents].sort((a, b) => a - b))
    expect(percents.at(-1)).toBeGreaterThanOrEqual(95)
    // The output plays: it decodes frames and advances.
    await expect(page.locator("li video")).toBeVisible()
    const played = await page.locator("li video").evaluate(async (element: HTMLVideoElement) => {
      element.muted = true
      await element.play()
      await new Promise((resolve) => setTimeout(resolve, 1000))
      return { videoWidth: element.videoWidth, currentTime: element.currentTime, duration: element.duration }
    })
    expect(played.videoWidth).toBe(360)
    expect(played.currentTime).toBeGreaterThan(0.5)
    await test.info().attach(`video-segmented-${fps}fps.json`, {
      body: JSON.stringify({ source: { seconds: SECONDS, fps }, trim: TRIM, rate, expectedFrames: (TRIM.end - TRIM.start) * outFps, elapsedMs: run.elapsedMs, analysis: run.analysis, progressSamples: percents, played }),
      contentType: "application/json",
    })
  })
}

test("a failure in the middle of segment 2, 3 and 4 resumes at the last finished segment", async ({ page, request }) => {
  const fps = 30
  const reference = await processLong(page, request, { fps, rate: "Original" })
  // 150 frames per segment; each retry re-encodes its interrupted segment, so the numbered calls fall in segments 2, 3 and 4.
  const run = await processLong(page, request, { fps, rate: "Original", hidden: true, failures: [200, 410, 600], resumes: 3 })
  await expect(page.getByRole("alert")).toHaveCount(0)
  const resumes = run.status.filter((text) => text.includes("resumed at"))
  const saved = resumes.map(percentOf)
  expect(resumes).toHaveLength(3)
  expect(resumes.every((text) => text.startsWith("J-Post was in the background, so processing resumed at "))).toBe(true)
  // 90% of the bar is video; a finished 5 s segment of 21 s is 21%.
  expect(saved[0]).toBeGreaterThanOrEqual(20)
  expect(saved).toEqual([...saved].sort((a, b) => a - b))
  expect(new Set(saved).size).toBe(3)
  // Progress samples never drop, across the failures too, and never return to 0 after the first finished segment.
  const percents = run.status.filter((text) => text.startsWith("Processing video") && text.includes("%")).map(percentOf)
  expect(percents).toEqual([...percents].sort((a, b) => a - b))
  const firstResume = run.status.findIndex((text) => text.includes("resumed at"))
  expect(Math.min(...run.status.slice(firstResume).filter((text) => text.startsWith("Processing video") && text.includes("%")).map(percentOf))).toBeGreaterThanOrEqual(saved[0]!)
  expectLongOutput(run.analysis, fps)
  expect(Math.abs(run.analysis.durationMs - reference.analysis.durationMs)).toBeLessThanOrEqual(1000 / fps)
  expect(Math.abs(run.analysis.frames - reference.analysis.frames)).toBeLessThanOrEqual(1)
  await test.info().attach("video-resume.json", {
    body: JSON.stringify({ reference: reference.analysis, interrupted: run.analysis, resumedAtPercent: saved, progressSamples: percents, statusLog: run.status }),
    contentType: "application/json",
  })
})

test("three failures in a row without a finished segment show the error", async ({ page, request }) => {
  const handle = unique("video-stalled")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await page.locator('input[type="file"]').setInputFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: CLIP })
  await fakeVisibility(page, "hidden")
  await failEncoder(page, "always")
  await recordStatus(page)
  const editor = page.getByTestId("media-editor")
  await editor.getByRole("combobox", { name: "Crop" }).selectOption({ label: "Square (1:1)" })
  await editor.getByRole("button", { name: "Use video" }).click()
  for (let retry = 1; retry <= 2; retry += 1) {
    await expect.poll(async () => (await statusLog(page)).filter((text) => text.includes("started again")).length).toBe(retry)
    await setVisibility(page, "visible")
    await setVisibility(page, "hidden")
  }
  await expect(page.getByRole("alert")).toContainText("injected encoder failure")
  await expect(page.locator("li video")).toHaveCount(0)
  await test.info().attach("video-stalled.json", {
    body: JSON.stringify({ retries: 2, errorShown: true, statusLog: await statusLog(page) }),
    contentType: "application/json",
  })
})
