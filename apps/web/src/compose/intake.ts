import { IMAGE_MIME_TYPES } from "@postjr/domain/networks"
import { NO_EDITS, type Prepared, probeSource, processSource } from "./media-jobs.ts"

export type FileKind = "image" | "video" | "text" | "refused"

/** Classifies supported intake files identically for the post, canvas, and strip. */
export const classifyFile = (file: File): FileKind => {
  if (["text/plain", "text/markdown"].includes(file.type) || /\.(txt|md)$/i.test(file.name)) return "text"

  if (IMAGE_MIME_TYPES.has(file.type)) return "image"

  if (["video/mp4", "video/quicktime", "video/webm"].includes(file.type)) return "video"

  return "refused"
}

export const refusalMessage = (names: ReadonlyArray<string>) =>
  `PostJr can attach images, GIFs, videos and text files. ${names.join(", ")} ${names.length === 1 ? "is" : "are"} none of these.`

/** Prepares an accepted file for a direct upload, as the networks take it: canvas drops use it, with no edits to ask for. */
export const prepareForUpload = async (file: File, signal: AbortSignal): Promise<Prepared> =>
  processSource(await probeSource(file), NO_EDITS, () => {}, () => {}, signal)
