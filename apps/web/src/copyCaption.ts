import type { Publication } from "@postjr/domain/api"
import { messageWithProblems } from "./api.ts"
import { toast } from "./ui/toast.tsx"

/** The label of the action that copies a TikTok video draft's caption; a copy of several adds its handle after it. */
export const COPY_CAPTION = "Copy caption"

/** The copies that have a caption to paste and are still to be, or have been, sent: a cancelled or failed one has no draft in TikTok. */
export const captionCopies = (copies: ReadonlyArray<Publication>) => copies.filter((c) => c.captionToPaste !== null && (c.state === "scheduled" || c.state === "published"))

/** Puts the caption TikTok took no text for on the clipboard, and says so. */
export const copyCaption = async (caption: string) => {
  try {
    await navigator.clipboard.writeText(caption)
    toast({ title: "Caption copied" })
  } catch (e) {
    toast({ title: "Could not copy the caption", description: messageWithProblems(e) })
  }
}
