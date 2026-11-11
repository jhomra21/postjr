import { IMAGE_MIME_TYPES } from "@j-post/domain/networks"
import type { VideoFacts } from "../api.ts"
import type { Prepared } from "../components/MediaEditor.tsx"
import { describeFrame, prepareImage } from "../media/image.ts"
import { prepareVideo } from "../media/video.ts"

export type FileKind = "image" | "video" | "text" | "refused"

/** Classifies supported intake files identically for the post, canvas, and strip. */
export const classifyFile = (file: File): FileKind => {
  if (["text/plain", "text/markdown"].includes(file.type) || /\.(txt|md)$/i.test(file.name)) return "text"

  if (IMAGE_MIME_TYPES.has(file.type)) return "image"

  if (["video/mp4", "video/quicktime", "video/webm"].includes(file.type)) return "video"

  return "refused"
}

export const refusalMessage = (names: ReadonlyArray<string>) =>
  `J-Post can attach images, GIFs, videos and text files. ${names.join(", ")} ${names.length === 1 ? "is" : "are"} none of these.`

/** Prepares an accepted file for a direct upload, shared by bulk intake and canvas drops. */
export const prepareForUpload = async (file: File, signal: AbortSignal): Promise<Prepared> => {
  if (classifyFile(file) === "video") {
    const video = await prepareVideo(file, {}, () => {}, signal)

    return {
      blob: video.blob,
      video: { width: video.width, height: video.height, durationMs: video.durationMs } satisfies VideoFacts,
      caption: null,
      frame: null,
    }
  }

  const image = await prepareImage(file, null)

  return { ...image, video: null, caption: null, frame: await describeFrame(image.blob) }
}
