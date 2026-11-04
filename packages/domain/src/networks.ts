import { graphemes, mastodonLength, utf8Bytes } from "./text.ts"

export const Networks = ["fake", "bluesky", "mastodon", "threads", "instagram", "x"] as const
export type Network = (typeof Networks)[number]

export interface MastodonInstanceLimits {
  readonly maxChars: number
  readonly maxImages: number
  readonly urlLength: number
  readonly imageBytes: number
}

export interface NetworkRules {
  readonly label: string
  readonly maxChars: number
  /** Length in the unit the network limits, compared against maxChars. */
  readonly length: (text: string) => number
  /** Extra check beyond length, e.g. Bluesky's byte cap. Returns a message or undefined. */
  readonly extra?: (text: string) => string | undefined
  readonly maxImages: number
  readonly requiresImage: boolean
  readonly imageBytes: number
  /** Rendition profile used for this network's images. */
  readonly profile: RenditionProfile
}

export type RenditionProfile = "bsky" | "masto" | "fake"

export const MASTODON_DEFAULTS: MastodonInstanceLimits = { maxChars: 500, maxImages: 4, urlLength: 23, imageBytes: 16 * 1024 * 1024 }

export const rulesFor = (network: Network, mastodon: MastodonInstanceLimits = MASTODON_DEFAULTS): NetworkRules => {
  switch (network) {
    case "bluesky":
      return {
        label: "Bluesky",
        maxChars: 300,
        length: graphemes,
        extra: (text) => (utf8Bytes(text) > 3000 ? "Bluesky allows at most 3000 bytes." : undefined),
        maxImages: 4,
        requiresImage: false,
        imageBytes: 976 * 1024,
        profile: "bsky",
      }
    case "mastodon":
      return {
        label: "Mastodon",
        maxChars: mastodon.maxChars,
        length: (text) => mastodonLength(text, mastodon.urlLength),
        maxImages: mastodon.maxImages,
        requiresImage: false,
        imageBytes: mastodon.imageBytes,
        profile: "masto",
      }
    case "fake":
      return { label: "Test network", maxChars: 500, length: graphemes, maxImages: 4, requiresImage: false, imageBytes: 5 * 1024 * 1024, profile: "fake" }
    case "threads":
    case "instagram":
    case "x":
      throw new Error(`${network} is not supported yet`)
  }
}

/** Every problem that blocks publishing this text and image count to the network. */
export const validateVariant = (rules: NetworkRules, text: string, imageCount: number): ReadonlyArray<string> => {
  const problems: Array<string> = []
  const length = rules.length(text)
  if (text.trim().length === 0 && imageCount === 0) problems.push("Write something or attach an image.")
  if (length > rules.maxChars) problems.push(`${rules.label} allows ${rules.maxChars} characters; this has ${length}.`)
  const extra = rules.extra?.(text)
  if (extra) problems.push(extra)
  if (imageCount > rules.maxImages) problems.push(`${rules.label} allows ${rules.maxImages} images.`)
  if (rules.requiresImage && imageCount === 0) problems.push(`${rules.label} needs an image.`)
  return problems
}
