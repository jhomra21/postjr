const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" })
const encoder = new TextEncoder()

/** URLs as Bluesky and Mastodon detect them: http(s) links, trailing punctuation excluded. */
const URL_RE = /https?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]}]/g
const TAG_RE = /(^|\s)#([\p{L}\p{N}_]*[\p{L}_][\p{L}\p{N}_]*)/gu
const BSKY_MENTION_RE = /(^|\s|\()@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g
const MASTO_MENTION_RE = /(^|\s)@([a-zA-Z0-9_]+)@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
/** Instagram usernames: up to 30 letters, digits, periods and underscores. The lead-in keeps email addresses out. */
const IG_MENTION_RE = /(^|[^\w.@])@([A-Za-z0-9._]{1,30})/g

export const graphemes = (text: string): number => {
  let n = 0
  for (const _ of segmenter.segment(text)) n++
  return n
}

export const utf8Bytes = (text: string): number => encoder.encode(text).length

/** Distinct links in the text. The regex runs only when there may be one. */
export const linkCount = (text: string): number => (text.includes("http") ? new Set(text.match(URL_RE)).size : 0)

// As in bskyFacets below, each count skips a regex the text cannot match.
export const hashtagCount = (text: string): number => (text.includes("#") ? (text.match(TAG_RE) ?? []).length : 0)
export const instagramMentionCount = (text: string): number => (text.includes("@") ? (text.match(IG_MENTION_RE) ?? []).length : 0)

/** Mastodon counts every URL as `urlLength` characters and a remote mention as its local part. */
export const mastodonLength = (text: string, urlLength = 23): number =>
  graphemes(text.replace(URL_RE, "x".repeat(urlLength)).replace(MASTO_MENTION_RE, "$1@$2"))

export interface Facet {
  readonly byteStart: number
  readonly byteEnd: number
  readonly feature:
    | { readonly kind: "link"; readonly uri: string }
    | { readonly kind: "tag"; readonly tag: string }
    | { readonly kind: "mention"; readonly handle: string }
}

const byteIndex = (text: string, charIndex: number) => utf8Bytes(text.slice(0, charIndex))

/** Bluesky rich-text facets with UTF-8 byte offsets. Mentions carry the handle; the adapter resolves it to a DID. */
export const bskyFacets = (text: string): ReadonlyArray<Facet> => {
  const facets: Array<Facet> = []
  // Each check skips a regex the text cannot match. The Unicode tag regex costs about 2 ms to compile in a fresh isolate.
  if (text.includes("http")) for (const m of text.matchAll(URL_RE)) {
    facets.push({ byteStart: byteIndex(text, m.index), byteEnd: byteIndex(text, m.index + m[0].length), feature: { kind: "link", uri: m[0] } })
  }
  if (text.includes("#")) for (const m of text.matchAll(TAG_RE)) {
    const start = m.index + m[1]!.length
    facets.push({ byteStart: byteIndex(text, start), byteEnd: byteIndex(text, start + 1 + m[2]!.length), feature: { kind: "tag", tag: m[2]! } })
  }
  if (text.includes("@")) for (const m of text.matchAll(BSKY_MENTION_RE)) {
    const start = m.index + m[1]!.length
    facets.push({ byteStart: byteIndex(text, start), byteEnd: byteIndex(text, start + 1 + m[2]!.length), feature: { kind: "mention", handle: m[2]!.toLowerCase() } })
  }
  return facets.sort((a, b) => a.byteStart - b.byteStart)
}
