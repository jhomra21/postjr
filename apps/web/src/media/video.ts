import { VIDEO_MIME_TYPES, VIDEO_TARGET } from "@j-post/domain/networks"
import { stripVideoLocationBytes } from "@j-post/image/metadata"
import type { Conversion, ConversionOptions, EncodedPacket, Input, InputVideoTrack, Rotation } from "mediabunny"
import type { CropRect } from "./crop.ts"

export interface VideoProbe {
  readonly durationMs: number
  /** Display size, after rotation. */
  readonly width: number
  readonly height: number
  readonly codec: string | null
  readonly hasAudio: boolean
  /** False when this browser cannot decode the video, so it cannot edit it either. */
  readonly canDecode: boolean
}

export interface VideoEdits {
  /** Seconds into the source. */
  readonly trim?: { readonly start: number; readonly end: number }
  readonly crop?: CropRect
  readonly frameRate?: "original" | "30"
}

export interface PreparedVideo {
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly durationMs: number
}

// Loaded on first use so the main bundle does not carry the media toolkit.
const mediabunny = () => import("mediabunny")

const open = async (file: Blob) => {
  const { Input, BlobSource, ALL_FORMATS } = await mediabunny()

  return new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
}

/** Extracts one small mid-clip JPEG; undecodable formats simply have no frame. */
export const videoFrame = async (file: Blob): Promise<Blob | null> => {
  let input: Input | undefined

  try {
    const { CanvasSink } = await mediabunny()
    input = await open(file)
    const track = await input.getPrimaryVideoTrack()

    if (!track || !(await track.canDecode())) return null
    const sink = new CanvasSink(track, { width: Math.min(1024, await track.getDisplayWidth()) })
    const frame = await sink.getCanvas(Math.min(1, Math.max(0, (await input.computeDuration()) / 2)))

    if (!frame) return null
    const canvas = frame.canvas

    if ("convertToBlob" in canvas) return await canvas.convertToBlob({ type: "image/jpeg", quality: 0.75 })

    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.75))
  } catch {
    return null
  } finally {
    input?.dispose()
  }
}

const probe = async (input: Input): Promise<VideoProbe> => {
  const video = (await input.canRead()) ? await input.getPrimaryVideoTrack() : null

  if (!video) throw new Error("This file has no video J-Post can read.")

  const [seconds, width, height, codec, audio, canDecode] = await Promise.all([
    input.computeDuration(),
    video.getDisplayWidth(),
    video.getDisplayHeight(),
    video.getCodec(),
    input.getPrimaryAudioTrack(),
    video.canDecode(),
  ])

  return { durationMs: Math.round(seconds * 1000), width, height, codec, hasAudio: audio !== null, canDecode }
}

export const probeVideo = async (file: Blob): Promise<VideoProbe> => {
  const input = await open(file)

  try {
    return await probe(input)
  } finally {
    input.dispose()
  }
}

/**
 * Chromium has no native AAC encoder, so the WASM one loads on the first video
 * with sound. Memoized because registering adds to Mediabunny's global encoder
 * list; a failed load is forgotten so the next video can try again.
 */
let aac: Promise<void> | undefined

const ensureAac = () =>
  (aac ??= (async () => {
    const { canEncodeAudio } = await mediabunny()

    if (!(await canEncodeAudio("aac"))) (await import("@mediabunny/aac-encoder")).registerAacEncoder()
  })().catch((cause: unknown) => {
    aac = undefined
    throw cause
  }))

/** Transcode: video and audio re-encoded at explicit bitrates. Remux: packets copied as they are. */
type Transcode = { readonly edits: VideoEdits; readonly size: { readonly width: number; readonly height: number }; readonly videoBps: number; readonly frameRate?: number }

type Plan = Transcode | "remux"

const AUDIO_BPS = 128_000

/** About Mediabunny's 'high' for 1080p H.264, scaled by frame area for other sizes. */
const HD_VIDEO_BPS = 6_000_000

/** Below this a 1080p frame turns to mush; ask for a shorter clip instead. */
const MIN_VIDEO_BPS = 500_000

/** Output seconds per video segment: the most work one backgrounded page can lose. A multiple of 1/30 and 1/60 so frame-rate slots line up at every boundary. */
const SEGMENT_SECONDS = 5

/** Share of the progress bar given to the video segments; the audio pass takes the rest. */
const VIDEO_SHARE = 0.9

/** One encoded track, kept as packets so it can be muxed later without touching the encoder again. */
interface Part<Config> {
  readonly config: Config
  readonly packets: readonly EncodedPacket[]
  readonly rotation: Rotation
  readonly flip: boolean
}

/**
 * Finished work of one conversion, owned and mutated by `prepareVideo`; pass the same object to
 * a second call to resume. It is only valid for the same file and edits.
 */
export interface VideoCheckpoint {
  bounds?: readonly number[]
  segments: Part<VideoDecoderConfig>[]
  audio?: Part<AudioDecoderConfig>
  /** Highest fraction reported, so progress never moves back. */
  progress: number
  /** Fraction of the whole job the finished parts cover: where a resume continues. */
  saved: number
  /** Parts finished over the checkpoint's life, including any later discarded. */
  finished: number
}

export const newCheckpoint = (): VideoCheckpoint => ({ segments: [], progress: 0, saved: 0, finished: 0 })

/** Cancel from outside onProgress: Mediabunny rejects a cancel from inside it. */
const execute = async (conversion: Conversion, onProgress: (fraction: number) => void, signal: AbortSignal) => {
  conversion.onProgress = onProgress
  signal.throwIfAborted()
  const cancel = () => void conversion.cancel()
  signal.addEventListener("abort", cancel, { once: true })

  try {
    await conversion.execute()
  } finally {
    signal.removeEventListener("abort", cancel)
  }

  signal.throwIfAborted()
}

const outputBlob = (buffer: ArrayBuffer) => new Blob([stripVideoLocationBytes(new Uint8Array(buffer))], { type: VIDEO_TARGET.mime })

/** Writes an MP4 with no metadata tags (`tags: {}`), so a phone's recorded location never leaves the browser. */
const remux = async (file: Blob, onProgress: (fraction: number) => void, signal: AbortSignal): Promise<Blob> => {
  const { Conversion, Output, Mp4OutputFormat, BufferTarget } = await mediabunny()
  const input = await open(file)
  const target = new BufferTarget()

  try {
    const conversion = await Conversion.init({
      input,
      output: new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target }),
      tracks: "primary",
      tags: {},
      showWarnings: false,
    })

    const lost = conversion.discardedTracks[0]

    if (lost) throw new Error(`This browser cannot convert this video's ${lost.track.type} (${lost.reason.replaceAll("_", " ")}).`)
    await execute(conversion, onProgress, signal)

    return outputBlob(target.buffer!)
  } finally {
    input.dispose()
  }
}

/** An audio part is muxed as recorded; only a video part carries a rotation. */
const UPRIGHT: Rotation = 0

type PartOptions = Pick<ConversionOptions, "trim" | "video" | "audio">

type Progress = (fraction: number) => void

const noUsableOutput = () => new Error("The browser's encoder produced no usable output.")

/** Runs one conversion into a scratch MP4 and returns the packets it wrote. */
async function encodePart(input: Input, kind: "video", options: PartOptions, onProgress: Progress, signal: AbortSignal): Promise<Part<VideoDecoderConfig>>
async function encodePart(input: Input, kind: "audio", options: PartOptions, onProgress: Progress, signal: AbortSignal): Promise<Part<AudioDecoderConfig>>
async function encodePart(input: Input, kind: "video" | "audio", options: PartOptions, onProgress: Progress, signal: AbortSignal): Promise<Part<VideoDecoderConfig> | Part<AudioDecoderConfig>> {
  const { Conversion, Output, Mp4OutputFormat, BufferTarget, EncodedPacketSink } = await mediabunny()
  const target = new BufferTarget()
  const conversion = await Conversion.init({ ...options, input, output: new Output({ format: new Mp4OutputFormat(), target }), tracks: "primary", copy: false, tags: {}, showWarnings: false })
  const lost = conversion.discardedTracks.find((x) => x.reason !== "discarded_by_user")

  if (lost) throw new Error(`This browser cannot convert this video's ${lost.track.type} (${lost.reason.replaceAll("_", " ")}).`)
  await execute(conversion, onProgress, signal)
  const scratch = await open(new Blob([target.buffer!]))

  try {
    const track = kind === "video" ? await scratch.getPrimaryVideoTrack() : await scratch.getPrimaryAudioTrack()

    if (!track) throw noUsableOutput()
    const packets: EncodedPacket[] = []

    for await (const packet of new EncodedPacketSink(track).packets()) packets.push(packet)

    if (track.isVideoTrack()) {
      const config = await track.getDecoderConfig()

      if (!config) throw noUsableOutput()

      return { config, packets, rotation: await track.getRotation(), flip: await track.getFlip() }
    }

    const config = await track.getDecoderConfig()

    if (!config) throw noUsableOutput()

    return { config, packets, rotation: UPRIGHT, flip: false }
  } finally {
    scratch.dispose()
  }
}

/**
 * Segment start times (source seconds), ending with `end`. With a frame-rate
 * option the output grid restarts at each segment, so cuts sit on exact steps of
 * SEGMENT_SECONDS. Without one, a cut at mid-frame would encode that frame in
 * both segments, so each cut moves to the next source frame's start.
 */
const segmentBounds = async (track: InputVideoTrack, start: number, end: number, frameRate: number | undefined) => {
  const { EncodedPacketSink } = await mediabunny()
  const frames: number[] = []

  if (!frameRate) {
    for await (const packet of new EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true })) {
      if (packet.timestamp >= start && packet.timestamp < end) frames.push(packet.timestamp)
    }

    frames.sort((a, b) => a - b)
  }

  const bounds = [start]
  let next = 0

  // Stops half a segment early so the last segment is never a sliver.
  for (let i = 1; start + i * SEGMENT_SECONDS < end - SEGMENT_SECONDS / 2; i += 1) {
    const cut = start + i * SEGMENT_SECONDS
    let at = cut

    if (!frameRate) {
      while (next < frames.length && frames[next]! < cut) next += 1

      if (next >= frames.length) break
      at = frames[next]!
    }

    if (at > bounds[bounds.length - 1]! && at < end) bounds.push(at)
  }

  bounds.push(end)

  return bounds
}

const bytesOf = (data: AllowSharedBufferSource | undefined) =>
  !data ? new Uint8Array() : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)

const sameConfig = (a: VideoDecoderConfig, b: VideoDecoderConfig) => {
  const [x, y] = [bytesOf(a.description), bytesOf(b.description)]

  return a.codec === b.codec && a.codedWidth === b.codedWidth && a.codedHeight === b.codedHeight && x.length === y.length && x.every((byte, i) => byte === y[i])
}

/**
 * Encodes the video in SEGMENT_SECONDS parts and the audio in one pass, then
 * muxes them. iOS reclaims the encoder when the page is backgrounded, so every
 * finished part stays in the checkpoint and a later call continues after it.
 * Audio stays one pass because AAC encoders add priming silence at every start.
 * Encoded video is at most VIDEO_TARGET.maxBytes, so keeping it is bounded.
 * Explicit bitrates keep the size predictable; quality-driven encoding has no
 * size bound. A transcode re-encodes both tracks even when they could be
 * copied: copying a trim keeps a hidden lead-in behind an MP4 edit list that
 * some networks ignore.
 */
const transcode = async (file: Blob, plan: Transcode, checkpoint: VideoCheckpoint, onProgress: (fraction: number) => void, signal: AbortSignal): Promise<Blob> => {
  const { Output, Mp4OutputFormat, BufferTarget, EncodedVideoPacketSource, EncodedAudioPacketSource, Quality } = await mediabunny()
  const input = await open(file)

  try {
    const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()])
    const track = video!
    const trim = plan.edits.trim
    const start = trim?.start ?? Math.max(0, await track.getFirstTimestamp())
    const end = trim?.end ?? (await track.computeDuration())
    const videoShare = audio ? VIDEO_SHARE : 1

    const report = (fraction: number) => {
      checkpoint.progress = Math.max(checkpoint.progress, fraction)
      onProgress(checkpoint.progress)
    }

    const bounds = (checkpoint.bounds ??= await segmentBounds(track, start, end, plan.frameRate))
    const videoOptions = { ...plan.size, fit: "fill", crop: plan.edits.crop, frameRate: plan.frameRate, codec: "avc", quality: new Quality({ bitrate: plan.videoBps }) } as const

    let restarted = false

    for (let i = checkpoint.segments.length; i < bounds.length - 1; i += 1) {
      const [from, to] = [bounds[i]!, bounds[i + 1]!]

      const part = await encodePart(
        input,
        "video",
        // The last segment keeps the caller's open end, so no trailing frame is cut.
        { trim: { start: from, end: i === bounds.length - 2 ? trim?.end : to }, video: videoOptions, audio: { discard: true } },
        (fraction) => report((videoShare * (from - start + fraction * (to - from))) / (end - start)),
        signal,
      )

      const first = checkpoint.segments[0]

      // One MP4 holds one avcC. A resumed encoder that picks different settings cannot join the earlier parts, so start over once.
      if (first && !sameConfig(first.config, part.config)) {
        if (restarted) throw new Error("This browser's video encoder changed settings between parts. Try again.")
        restarted = true
        checkpoint.segments = []
        checkpoint.audio = undefined
        checkpoint.saved = 0
        i = -1
        continue
      }

      checkpoint.segments.push(part)
      checkpoint.finished += 1
      checkpoint.saved = (videoShare * (to - start)) / (end - start)
    }

    if (audio && !checkpoint.audio) {
      checkpoint.audio = await encodePart(
        input,
        "audio",
        { trim: { start, end: trim?.end }, video: { discard: true }, audio: { codec: "aac", quality: new Quality({ bitrate: AUDIO_BPS }) } },
        (fraction) => report(videoShare + (1 - videoShare) * fraction),
        signal,
      )
      checkpoint.finished += 1
      checkpoint.saved = 1
    }

    const target = new BufferTarget()
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target })
    output.setMetadataTags({})
    const videoSource = new EncodedVideoPacketSource("avc")
    const { rotation, flip, config } = checkpoint.segments[0]!
    output.addVideoTrack(videoSource, { rotation, flip, frameRate: plan.frameRate })
    const audioSource = checkpoint.audio ? new EncodedAudioPacketSource("aac") : undefined

    if (audioSource) output.addAudioTrack(audioSource)
    await output.start()

    for (const [i, segment] of checkpoint.segments.entries()) {
      const offset = bounds[i]! - start

      for (const packet of segment.packets) await videoSource.add(packet.clone({ timestamp: packet.timestamp + offset }), { decoderConfig: config })
    }

    if (audioSource) for (const packet of checkpoint.audio!.packets) await audioSource.add(packet, { decoderConfig: checkpoint.audio!.config })
    await output.finalize()
    report(1)

    return outputBlob(target.buffer!)
  } finally {
    input.dispose()
  }
}

/**
 * Without edits, a file that already fits VIDEO_TARGET is only remuxed, which
 * copies its packets (no quality loss, and HEVC the browser cannot decode
 * works) and drops its metadata. Otherwise trims, crops and scales the long
 * dimensions down to VIDEO_TARGET as H.264 and AAC in MP4, at a bitrate
 * that fits VIDEO_TARGET.maxBytes for the clip's length.
 */
export const prepareVideo = async (
  file: Blob,
  edits: VideoEdits,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
  checkpoint: VideoCheckpoint = newCheckpoint(),
): Promise<PreparedVideo> => {
  const source = await probeVideo(file)
  // The networks take an unedited file this size as it is, and a remux works even when this browser cannot decode it (HEVC in Firefox).
  const fits = VIDEO_MIME_TYPES.has(file.type) && Math.max(source.width, source.height) <= VIDEO_TARGET.maxSide && file.size <= VIDEO_TARGET.maxBytes
  let frameRate: number | undefined

  if (!fits || edits.trim || edits.crop || edits.frameRate === "30") {
    const rateInput = await open(file)

    try {
      const sourceRate = (await (await rateInput.getPrimaryVideoTrack())!.computePacketStats()).averagePacketRate
      frameRate = edits.frameRate === "30" ? (sourceRate > 30 ? 30 : undefined) : sourceRate > 60 ? 60 : undefined
    } finally {
      rateInput.dispose()
    }
  }

  let plan: Plan = "remux"

  if (!fits || edits.trim || edits.crop || frameRate !== undefined) {
    if (!source.canDecode) {
      throw new Error(
        fits
          ? "This browser cannot edit this video's format. Post it without crop or trim."
          : `This browser cannot convert this video's format. Export it as an H.264 MP4 up to ${VIDEO_TARGET.maxSide} px on the long side, then post it.`,
      )
    }

    const frame = edits.crop ?? source
    const scale = Math.min(1, VIDEO_TARGET.maxSide / Math.max(frame.width, frame.height), VIDEO_TARGET.maxShortSide / Math.min(frame.width, frame.height))
    const even = (value: number) => Math.max(2, Math.floor(value / 2) * 2)
    const size = { width: even(frame.width * scale), height: even(frame.height * scale) }
    const seconds = Math.max(1, edits.trim ? edits.trim.end - edits.trim.start : source.durationMs / 1000)
    // 10% headroom for the container and encoders that overshoot their target.
    const budget = (VIDEO_TARGET.maxBytes * 8 * 0.9) / seconds - AUDIO_BPS

    if (budget < MIN_VIDEO_BPS) {
      const minutes = Math.floor((VIDEO_TARGET.maxBytes * 8 * 0.9) / (MIN_VIDEO_BPS + AUDIO_BPS) / 60)
      throw new Error(`This video is too long to fit ${VIDEO_TARGET.maxBytes / 1_000_000} MB in good quality. Trim it to under ${minutes} minutes.`)
    }

    const area = frame.width * scale * frame.height * scale
    // Mediabunny takes whole bits per second.
    const videoBps = Math.round(Math.min(budget, Math.max(MIN_VIDEO_BPS, (HD_VIDEO_BPS * area) / (1920 * 1080))))

    if (source.hasAudio) await ensureAac()
    plan = { edits, size, videoBps, frameRate }
  }

  const blob = plan === "remux" ? await remux(file, onProgress, signal) : await transcode(file, plan, checkpoint, onProgress, signal)

  if (blob.size > VIDEO_TARGET.maxBytes) throw new Error(`This video came out over ${VIDEO_TARGET.maxBytes / 1_000_000} MB. Trim it shorter.`)
  const output = await probeVideo(blob)

  return { blob, width: output.width, height: output.height, durationMs: output.durationMs }
}
