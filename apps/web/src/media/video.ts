import { VIDEO_MIME_TYPES, VIDEO_TARGET } from "@j-post/domain/networks"
import type { Input, QualityLevel } from "mediabunny"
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

/**
 * Re-encodes video and audio even when they could be copied: copying a trim
 * keeps a hidden lead-in behind an MP4 edit list that some networks ignore.
 */
const convert = async (
  file: Blob,
  edits: VideoEdits,
  size: { readonly width: number } | { readonly height: number },
  quality: QualityLevel,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<Blob> => {
  const { Conversion, Output, Mp4OutputFormat, BufferTarget, Quality } = await mediabunny()
  const input = await open(file)
  const target = new BufferTarget()
  try {
    const conversion = await Conversion.init({
      input,
      output: new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target }),
      tracks: "primary",
      trim: edits.trim,
      copy: false,
      video: { ...size, crop: edits.crop, codec: "avc", quality: new Quality(quality) },
      audio: { codec: "aac" },
      showWarnings: false,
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
    return new Blob([target.buffer!], { type: VIDEO_TARGET.mime })
  } finally {
    input.dispose()
  }
}

/**
 * Returns the file unchanged when it needs no edits and already fits
 * VIDEO_TARGET; that also covers HEVC phone videos the browser cannot decode,
 * which the networks transcode themselves. Otherwise trims, crops and scales
 * the long side down to VIDEO_TARGET.maxSide as H.264 and AAC in MP4, retrying
 * once at lower quality when the result is over VIDEO_TARGET.maxBytes.
 */
export const prepareVideo = async (
  file: Blob,
  edits: VideoEdits,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<PreparedVideo> => {
  const source = await probeVideo(file)
  const fits = VIDEO_MIME_TYPES.has(file.type) && Math.max(source.width, source.height) <= VIDEO_TARGET.maxSide && file.size <= VIDEO_TARGET.maxBytes
  if (fits && !edits.trim && !edits.crop) return { blob: file, width: source.width, height: source.height, durationMs: source.durationMs }
  if (!source.canDecode) {
    throw new Error(
      fits
        ? "This browser cannot edit this video's format. Post it without crop or trim."
        : `This browser cannot convert this video's format. Export it as an H.264 MP4 up to ${VIDEO_TARGET.maxSide} px on the long side, then post it.`,
    )
  }
  if (source.hasAudio) await ensureAac()
  const frame = edits.crop ?? source
  const scale = Math.min(1, VIDEO_TARGET.maxSide / Math.max(frame.width, frame.height))
  const size = frame.width >= frame.height ? { width: Math.round(frame.width * scale) } : { height: Math.round(frame.height * scale) }
  for (const quality of ["high", "medium"] as const) {
    const blob = await convert(file, edits, size, quality, onProgress, signal)
    if (blob.size > VIDEO_TARGET.maxBytes) continue
    const output = await probeVideo(blob)
    return { blob, width: output.width, height: output.height, durationMs: output.durationMs }
  }
  throw new Error(`This video is over ${VIDEO_TARGET.maxBytes / 1_000_000} MB even after compression. Trim it shorter.`)
}
