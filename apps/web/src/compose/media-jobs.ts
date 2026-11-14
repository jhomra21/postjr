import { IMAGE_MIME_TYPES } from "@postjr/domain/networks"
import { readImageCaption } from "@postjr/image/metadata"
import type { VideoFacts } from "../api.ts"
import { cropFor, type CropPreset } from "../media/crop.ts"
import { describeFrame, prepareImage, probeImage } from "../media/image.ts"
import { newCheckpoint, prepareVideo, probeVideo, videoFrame } from "../media/video.ts"

/** A file as chosen, with what editing needs to know of it. The file stays held, so every edit starts from the whole of it, never from an earlier edit. */
export interface Source {
  readonly file: File
  readonly kind: "image" | "video"
  /** Display size, after orientation. */
  readonly width: number
  readonly height: number
  readonly durationMs: number
  /** False when this browser cannot decode the video, so it cannot trim or crop it. */
  readonly canDecode: boolean
  /** An image's own description, read from its metadata. */
  readonly caption: string | null
  /** A video's still, a small JPEG; null for an image or an undecodable video. */
  readonly poster: Blob | null
}

/** What the person asked of a file. Nothing set means it goes up as the networks take it. */
export interface Edits {
  readonly crop: CropPreset
  readonly trim?: { readonly start: number; readonly end: number } | undefined
  readonly frameRate: "original" | "30"
}

export const NO_EDITS: Edits = { crop: "original", frameRate: "original" }

export const sameEdits = (a: Edits, b: Edits) =>
  a.crop === b.crop && a.frameRate === b.frameRate && a.trim?.start === b.trim?.start && a.trim?.end === b.trim?.end

/** A processed file, ready for upload. The API reads an image's facts from the file itself. */
export interface Prepared {
  readonly blob: Blob
  readonly video: VideoFacts | null
  readonly frame: Blob | null
}

export const probeSource = async (file: File): Promise<Source> => {
  if (file.type.startsWith("video/")) {
    const [probe, poster] = await Promise.all([probeVideo(file), videoFrame(file)])

    return { file, kind: "video", width: probe.width, height: probe.height, durationMs: probe.durationMs, canDecode: probe.canDecode, caption: null, poster }
  }

  // Chrome and Firefox cannot decode HEIC, the iPhone's default photo format; a dropped HEIC file would only get the browser's decode error.
  if (!IMAGE_MIME_TYPES.has(file.type)) {
    throw new Error("Use a JPEG, PNG, WebP or GIF image. Export an iPhone HEIC photo as JPEG first, or set Settings, Camera, Formats to Most Compatible.")
  }

  const size = await probeImage(file)

  return { file, kind: "image", ...size, durationMs: 0, canDecode: true, caption: readImageCaption(new Uint8Array(await file.arrayBuffer()), file.type), poster: null }
}

/**
 * Waits until the page is visible again. iOS reclaims the video encoder while the page is in the
 * background, so a conversion that failed there is retried, not reported.
 */
const untilVisible = (signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const visible = () => {
      if (document.visibilityState !== "visible") return
      document.removeEventListener("visibilitychange", visible)
      signal.removeEventListener("abort", abort)
      resolve()
    }

    const abort = () => {
      document.removeEventListener("visibilitychange", visible)
      reject(signal.reason)
    }

    document.addEventListener("visibilitychange", visible)
    signal.addEventListener("abort", abort, { once: true })
    visible()
  })

/** Holds the screen awake while a video is converted; the browser may refuse, which only costs the guarantee. */
const keepAwake = async () => {
  if (document.visibilityState !== "visible" || !("wakeLock" in navigator)) return undefined

  try {
    return await navigator.wakeLock.request("screen")
  } catch {
    return undefined
  }
}

const processVideo = async (source: Source, edits: Edits, onProgress: (fraction: number) => void, onNote: (note: string | null) => void, signal: AbortSignal): Promise<Prepared> => {
  let wasHidden = document.visibilityState === "hidden"
  let wakeLock: WakeLockSentinel | undefined

  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") wasHidden = true
    else void keepAwake().then((lock) => (wakeLock = lock))
  }

  document.addEventListener("visibilitychange", onVisibilityChange)
  wakeLock = await keepAwake()

  try {
    const checkpoint = newCheckpoint()
    // Consecutive failed attempts that finished no new video part.
    let stalled = 0

    for (;;) {
      const finishedBefore = checkpoint.finished
      onNote(null)

      try {
        const video = await prepareVideo(source.file, { trim: edits.trim, crop: cropFor(source.width, source.height, edits.crop) ?? undefined, frameRate: edits.frameRate }, onProgress, signal, checkpoint)
        signal.throwIfAborted()
        const { blob, ...facts } = video

        return { blob, video: facts, frame: source.poster }
      } catch (e) {
        stalled = checkpoint.finished > finishedBefore ? 0 : stalled + 1

        if (signal.aborted || !wasHidden || stalled >= 3) throw e
        onNote(
          checkpoint.saved > 0
            ? `PostJr was in the background, so processing resumed at ${Math.round(checkpoint.saved * 100)}%.`
            : "PostJr was in the background, so processing started again.",
        )

        if (document.visibilityState === "hidden") await untilVisible(signal)
        signal.throwIfAborted()
      }
    }
  } finally {
    document.removeEventListener("visibilitychange", onVisibilityChange)
    void wakeLock?.release()
  }
}

/** Crops, trims and shrinks the file the way the networks take it. `onProgress` is the share of processing done. */
export const processSource = async (source: Source, edits: Edits, onProgress: (fraction: number) => void, onNote: (note: string | null) => void, signal: AbortSignal): Promise<Prepared> => {
  if (source.kind === "video") return processVideo(source, edits, onProgress, onNote, signal)

  const image = await prepareImage(source.file, cropFor(source.width, source.height, edits.crop))

  return { blob: image.blob, video: null, frame: await describeFrame(image.blob) }
}
