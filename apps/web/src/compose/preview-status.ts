import type { Channel } from "@j-post/domain/api"
import { copyOf, type Draft, issuesOf, rulesOf } from "./draft.ts"

/** What a preview or a row says about its account when something is wrong; a healthy version says nothing. */
export interface PreviewStatus {
  readonly level: "error" | "warning"
  readonly text: string
}

/** How far the account's text runs past its network's limit; 0 while it fits. */
export const overBy = (channel: Channel, draft: Draft) => {
  const rules = rulesOf(channel)

  return Math.max(0, rules.length(copyOf(draft, channel.id)) - rules.maxChars)
}

/** Characters the account's text has left; the tightest account has the fewest. */
export const roomLeft = (channel: Channel, draft: Draft) => {
  const rules = rulesOf(channel)

  return rules.maxChars - rules.length(copyOf(draft, channel.id))
}

/** Instagram frames the first image between 4:5 and 1.91:1; anything else is cropped to the nearer shape. */
const cropWarning = (channel: Channel, draft: Draft) => {
  const first = draft.media[0]

  if (channel.network !== "instagram" || first?.kind !== "image") return null
  const ratio = first.width / first.height

  return ratio < 0.8 ? "Image cropped to 4:5" : ratio > 1.91 ? "Image cropped to 1.91:1" : null
}

export const statusOf = (channel: Channel, draft: Draft): PreviewStatus | null => {
  // Nothing written yet is not a fault to flag on a fresh composer.
  if (copyOf(draft, channel.id).trim() === "" && draft.media.length === 0) return null
  const over = overBy(channel, draft)

  if (over > 0) return { level: "error", text: `Over by ${over}` }

  if (issuesOf(channel, draft).length > 0) return { level: "error", text: "Needs a fix" }
  const crop = cropWarning(channel, draft)

  return crop ? { level: "warning", text: crop } : null
}

/** Where the text stops fitting: the length, in code points, of its longest prefix the network accepts. */
export const fittingLength = (channel: Channel, text: string) => {
  const rules = rulesOf(channel)
  const points = Array.from(text)
  let low = 0
  let high = points.length

  while (low < high) {
    const middle = Math.ceil((low + high) / 2)

    if (rules.length(points.slice(0, middle).join("")) <= rules.maxChars) low = middle
    else high = middle - 1
  }

  return low
}
