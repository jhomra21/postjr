import { VIDEO_MIME_TYPES, VIDEO_TARGET } from "@j-post/domain/networks"
import { stripVideoLocationBytes } from "@j-post/image/metadata"
import type { Input } from "mediabunny"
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
  })().catch((error: unknown) => {
    aac = undefined
    throw error
  }))

/** Transcode: video and audio re-encoded at explicit bitrates. Remux: packets copied as they are. */
type Plan = { readonly edits: VideoEdits; readonly size: { readonly width: number; readonly height: number }; readonly videoBps: number; readonly frameRate?: number } | "remux"

const AUDIO_BPS = 128_000
/** About Mediabunny's 'high' for 1080p H.264, scaled by frame area for other sizes. */
const HD_VIDEO_BPS = 6_000_000
/** Below this a 1080p frame turns to mush; ask for a shorter clip instead. */
const MIN_VIDEO_BPS = 500_000

/**
 * Writes an MP4 with no metadata tags (`tags: {}`), so a phone's recorded
 * location never leaves the browser. A transcode re-encodes both tracks even
 * when they could be copied: copying a trim keeps a hidden lead-in behind an
 * MP4 edit list that some networks ignore. Explicit bitrates keep the size
 * predictable; quality-driven encoding has no size bound.
 */
const convert = async (file: Blob, plan: Plan, onProgress: (fraction: number) => void, signal: AbortSignal): Promise<Blob> => {
  const { Conversion, Output, Mp4OutputFormat, BufferTarget, Quality } = await mediabunny()
  const input = await open(file)
  const target = new BufferTarget()
  try {
    const conversion = await Conversion.init({
      input,
      output: new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target }),
      tracks: "primary",
      tags: {},
      showWarnings: false,
      ...(plan === "remux"
        ? {}
        : {
            trim: plan.edits.trim,
            copy: false,
            video: { ...plan.size, fit: "fill", crop: plan.edits.crop, ...(plan.frameRate ? { frameRate: plan.frameRate } : {}), codec: "avc", quality: new Quality({ bitrate: plan.videoBps }) },
            audio: { codec: "aac", quality: new Quality({ bitrate: AUDIO_BPS }) },
          }),
    })
    const lost = conversion.discardedTracks[0]
    if (lost) throw new Error(`This browser cannot convert this video's ${lost.track.type} (${lost.reason.replaceAll("_", " ")}).`)
    conversion.onProgress = onProgress
    signal.throwIfAborted()
    // Cancel from outside onProgress: Mediabunny rejects a cancel from inside it.
    const cancel = () => void conversion.cancel()
    signal.addEventListener("abort", cancel, { once: true })
    try {
      await conversion.execute()
    } finally {
      signal.removeEventListener("abort", cancel)
    }
    // execute() resolves only after the output is finalized, which fills the buffer.
    const bytes = stripVideoLocationBytes(new Uint8Array(target.buffer!))
    return new Blob([bytes], { type: VIDEO_TARGET.mime })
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
  const blob = await convert(file, plan, onProgress, signal)
  if (blob.size > VIDEO_TARGET.maxBytes) throw new Error(`This video came out over ${VIDEO_TARGET.maxBytes / 1_000_000} MB. Trim it shorter.`)
  const output = await probeVideo(blob)
  return { blob, width: output.width, height: output.height, durationMs: output.durationMs }
}
