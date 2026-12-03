import { TLDS } from "./tlds.ts"
import type { Note } from "./api.ts"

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

/** The start of a text on one line, at most `length` characters, cut on a word with an ellipsis; "" for no words. */
export const excerpt = (text: string, length = 80): string => {
  const flat = text.trim().replace(/\s+/g, " ")

  if (flat.length <= length) return flat
  const head = flat.slice(0, length)
  // Slicing between a surrogate pair leaves a lone half; a cut that lands on a space is already clean.
  const clean = /[\uD800-\uDBFF]$/.test(head) ? head.slice(0, -1) : head
  const space = flat[length] === " " ? length : clean.lastIndexOf(" ")

  // Trailing punctuation before the ellipsis reads as ".…" or "....".
  return `${(space > 0 ? clean.slice(0, space) : clean).replace(/[\s.,;:!?-]+$/, "")}…`
}

/** Distinct links in the text. The regex runs only when there may be one. */
export const linkCount = (text: string): number => (text.includes("http") ? new Set(text.match(URL_RE)).size : 0)

// As in bskyFacets below, each count skips a regex the text cannot match.
export const hashtagCount = (text: string): number => (text.includes("#") ? (text.match(TAG_RE) ?? []).length : 0)
export const instagramMentionCount = (text: string): number => (text.includes("@") ? (text.match(IG_MENTION_RE) ?? []).length : 0)

const LINKEDIN_RESERVED_RE = /[\\|{}@[\]()<>#*_~]/g
const LINKEDIN_TAG_WORD_RE = /[\p{L}\p{N}]/u

/**
 * A post's text as LinkedIn's Posts API reads it, in its "little" text format (learn.microsoft.com, little-text-format):
 * every reserved character, the backslash first, takes a backslash, even where it is no element. The one exception
 * is a "#" that starts a word and is followed by a letter or digit: little reads that as a hashtag element, so tags
 * link. A tag ends at its first "_" or other reserved character, which is escaped and so stays plain text.
 */
export const linkedinCommentary = (text: string): string =>
  text.replace(LINKEDIN_RESERVED_RE, (char, at: number) =>
    char === "#" && (at === 0 || /\s/.test(text[at - 1]!)) && LINKEDIN_TAG_WORD_RE.test(text[at + 1] ?? "") ? char : `\\${char}`,
  )

/** LinkedIn limits the commentary it receives, escapes included, so the escaped text is what counts (the docs say neither way). */
export const linkedinLength = (text: string): number => linkedinCommentary(text).length

/** Mastodon counts every URL as `urlLength` characters and a remote mention as its local part. */
export const mastodonLength = (text: string, urlLength = 23): number =>
  graphemes(text.replace(URL_RE, "x".repeat(urlLength)).replace(MASTO_MENTION_RE, "$1@$2"))

/**
 * URLs as X finds them (twitter-text 3.1, extractUrlsWithIndices). A URL is
 * an optional http(s) scheme, then a run of labels in any script ending in a
 * top-level domain, not after a letter, digit, @, $ or #; twitter-text takes
 * that character as part of its match, which the lookahead for a Latin
 * letter at the start and the loop's lastIndex reproduce. Without a scheme
 * the run must not follow - _ . or /, and only its ASCII and Latin domains
 * count, each a URL of its own; the last one takes the path. A path or query
 * ends on twitter-text's ending characters, so trailing punctuation stays
 * text. Top-level domains here are ASCII; X also links internationalized
 * ones (such as .рф) after a scheme, which this counts as text.
 */
const LATIN = String.raw`\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f\u1e00-\u1eff`

/** Anything but ASCII punctuation, spaces, and the characters X refuses or treats as direction marks. */
const DOMAIN_CHAR = String.raw`[^!'#%&()*+,\\\-./:;<=>?@\[\]^_{|}~$\s\ufffe\ufeff\uffff\u202a-\u202e\u061c\u200e\u200f\u2066-\u2069]`

/** twitter-text checks what follows a listed top-level domain, but not what follows an xn-- one. */
const TLD = String.raw`([a-z]{2,63}(?![a-z0-9@+-])|xn--[a-z0-9-]+)`
const TLD_START_RE = new RegExp(`^${TLD}`, "i")
const PATH_CHAR = String.raw`[a-z0-9!*';:=+,.$/%#\[\]\-\u2013_~@|&${LATIN}\u0400-\u04ff]`
const PATH_END = String.raw`[a-z0-9+\-=_#/${LATIN}\u0400-\u04ff]`
const PARENS = String.raw`\((?:${PATH_CHAR}+|${PATH_CHAR}*\(${PATH_CHAR}+\)${PATH_CHAR}*)\)`
const QUERY = String.raw`\?[a-z0-9!?*'@();:&=+$/%#\[\]\-_.,~|]*[a-z0-9\-_&=#/]`

// Labels are capped at 63 characters, the DNS maximum: without the cap, text with no spaces (CJK prose)
// and one dot makes every start position scan to that dot, quadratic in the text's length.
const X_URL_RE = new RegExp(
  String.raw`(?<![A-Za-z0-9@＠$#＃\ufffe\ufeff\uffff])(?!^[${LATIN}]${DOMAIN_CHAR})(https?:\/\/)?((?:${DOMAIN_CHAR}(?:[_-]*${DOMAIN_CHAR}){0,62}\.)*${DOMAIN_CHAR}(?:-*${DOMAIN_CHAR}){0,62}\.)${TLD}(?::\d+)?` +
    // A path segment, as twitter-text's regex reads once its pieces are pasted together: chars ending on an ending char, balanced parentheses alone, or @chars/.
    String.raw`(\/(?:${PATH_CHAR}*(?:${PARENS}${PATH_CHAR}*)*${PATH_END}|${PARENS}|@${PATH_CHAR}+\/)*)?(?:${QUERY})?`,
  "gi",
)

const TCO_RE = new RegExp(String.raw`^https?:\/\/t\.co\/([a-z0-9]+)(?:${QUERY})?`, "i")

/** The domains inside a run that X links without a scheme (twitter-text's validAsciiDomain). */
const ASCII_DOMAIN_RE = new RegExp(String.raw`(?:[\-a-z0-9${LATIN}]+\.)+${TLD}`, "gi")

let tlds: ReadonlySet<string> | undefined

/** The set is built on first use, since most texts never name a domain. */
const isTld = (label: string) => label.startsWith("xn--") || (tlds ??= new Set(TLDS.split(" "))).has(label.toLowerCase())

/**
 * How long `domain` is up to its last top-level domain, or 0 if it has none.
 * Like twitter-text's regex backtracking, this backs off to an earlier
 * top-level domain, which may end inside a label (co.uk in "co.uk日x"), and
 * what followed it stays text.
 */
const domainLength = (domain: string) => {
  for (let dot = domain.lastIndexOf("."); dot > 0; dot = domain.lastIndexOf(".", dot - 1)) {
    const tld = TLD_START_RE.exec(domain.slice(dot + 1))?.[0]

    // Subdomains may hold an underscore; the label before the top-level domain may not.
    if (tld && isTld(tld) && !domain.slice(domain.lastIndexOf(".", dot - 1) + 1, dot).includes("_")) return dot + 1 + tld.length
  }

  return 0
}

/** Where each URL starts and ends in NFC text, as X finds them. */
const xUrlSpans = (text: string): ReadonlyArray<readonly [number, number]> => {
  // Every URL has a dot, and most texts have none.
  if (!text.includes(".")) return []
  const spans: Array<readonly [number, number]> = []
  const re = new RegExp(X_URL_RE)

  for (let m = re.exec(text); m; m = re.exec(text)) {
    const [whole, scheme = "", labels = "", last = "", path] = m
    const domain = domainLength(labels + last)

    if (domain === 0) {
      // No top-level domain here: twitter-text's regex fails at this start and tries the next.
      re.lastIndex = m.index + 1
      continue
    }

    const backedOff = domain < labels.length + last.length
    const end = backedOff ? m.index + scheme.length + domain : m.index + whole.length
    // twitter-text consumes the character before a URL, so the next one starts no sooner than one character after this match.
    re.lastIndex = end + 1

    if (scheme) {
      // A t.co link ends with its slug, and one with a slug over 40 characters is no link.
      const tco = TCO_RE.exec(whole)

      if (!tco) spans.push([m.index, end])
      else if (tco[1]!.length <= 40) spans.push([m.index, m.index + tco[0].length])
      continue
    }

    if (/[-_./]/.test(text[m.index - 1] ?? "")) continue
    let found: [number, number] | undefined

    for (const a of text.slice(m.index, m.index + domain).matchAll(ASCII_DOMAIN_RE)) {
      const length = domainLength(a[0])

      if (length === 0) continue
      found = [m.index + a.index, m.index + a.index + length]
      spans.push(found)
    }

    // Only a path extends the last domain; a query alone stays text.
    if (found && path && !backedOff) found[1] = end
  }

  return spans
}

/** X weighs these code points 1 and all others 2 (twitter-text's config v3). */
const xLight = (cp: number) => cp <= 0x10ff || (cp >= 0x2000 && cp <= 0x200d) || (cp >= 0x2010 && cp <= 0x201f) || (cp >= 0x2032 && cp <= 0x2037)
const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u

/** Printable ASCII and line breaks, which weigh 1 a character. */
const PLAIN_RE = /^[\t\n\r -~]*$/

const xWeight = (text: string) => {
  // Most text is plain ASCII; the Unicode regex below compiles only for other text.
  if (PLAIN_RE.test(text)) return text.length
  let n = 0

  for (const { segment } of segmenter.segment(text)) {
    let weight = 0
    let count = 0

    for (const c of segment) {
      weight += xLight(c.codePointAt(0)!) ? 1 : 2
      count++
    }

    // An emoji sequence (skin tone, ZWJ, keycap, flag, VS16) weighs 2 as a whole. A lone © or ® keeps its weight of 1, as on X.
    n += count > 1 && EMOJI_RE.test(segment) ? 2 : weight
  }

  return n
}

/**
 * X's weighted length (docs.x.com, counting characters): NFC text, each URL
 * 23, code points by xLight, and each emoji sequence 2.
 */
export const xLength = (text: string): number => {
  const normalized = text.normalize("NFC")
  const spans = xUrlSpans(normalized)
  let n = spans.length * 23
  let from = 0

  for (const [start, end] of spans) {
    n += xWeight(normalized.slice(from, start))
    from = end
  }

  return n + xWeight(normalized.slice(from))
}

/** twitter-text's cashtag: $ and 1 to 6 letters, optionally . or _ and 1 or 2 more, after a space and before a space, punctuation or the end. */
const CASHTAG_RE = /(?:^|\s)\$[a-z]{1,6}(?:[._][a-z]{1,2})?(?=$|\s|[!'#%&()*+,\\\-./:;<=>?@[\]^_{|}~$])/gi
export const cashtagCount = (text: string): number => (text.includes("$") ? (text.match(CASHTAG_RE) ?? []).length : 0)

/** NFC text with every URL X finds replaced by one marker, to compare a post with X's copy, whose links are t.co links. */
export const xWithoutLinks = (text: string): string => {
  const normalized = text.normalize("NFC")
  let out = ""
  let from = 0

  for (const [start, end] of xUrlSpans(normalized)) {
    out += `${normalized.slice(from, start)}<link>`
    from = end
  }

  return out + normalized.slice(from)
}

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

/** Characters in a short link's code. Every code has this length, so a copy's shortened length is known before any code exists. */
export const SHORT_CODE_LENGTH = 7

/** The distinct http(s) links in the text, in order of appearance. */
export const linksIn = (text: string): ReadonlyArray<string> => (text.includes("http") ? [...new Set(text.match(URL_RE))] : [])

/** The short link for a code on an instance whose public address is `appUrl`. */
export const shortUrl = (appUrl: string, code: string) => `${new URL(appUrl).origin}/l/${code}`

/** Whether the text holds an http(s) link. `search` because the regex is global and `test` would keep its position. */
export const hasLinks = (text: string): boolean => text.includes("http") && text.search(URL_RE) >= 0

/** The text with each http(s) link replaced by `to(link)`. */
export const mapLinks = (text: string, to: (url: string) => string): string => (text.includes("http") ? text.replace(URL_RE, to) : text)

/** The text as it will read once its links are shortened: a stand-in code of the real length, for counters and previews. */
export const withShortLinks = (text: string, appUrl: string): string => mapLinks(text, () => shortUrl(appUrl, "0".repeat(SHORT_CODE_LENGTH)))

/** The published copy: its own text followed by attached notes in tile order. */
export const withNotes = (text: string, notes: ReadonlyArray<typeof Note.Type>, attachedNotes: ReadonlyArray<string>) => {
  const byId = new Map(notes.map((note) => [note.id, note]))

  return [text, ...attachedNotes.map((id) => byId.get(id)?.text ?? "")]
    .flatMap((part) => {
      const trimmed = part.trim()

      return trimmed ? [trimmed] : []
    })
    .join("\n\n")
}
