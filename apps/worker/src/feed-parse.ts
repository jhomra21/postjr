/**
 * RSS 2.0, RSS 1.0 and Atom, read without a DOM (Workers have none). The
 * tokenizer is forgiving about what real feeds get wrong (unclosed tags,
 * stray ampersands) and strict about what could hurt us: it never expands
 * entities a DOCTYPE defines, and bounds depth and element count.
 */

interface El {
  readonly name: string
  readonly attrs: Record<string, string>
  readonly children: Array<El>
  text: string
}

const MAX_DEPTH = 64
const MAX_ELEMENTS = 50_000

export const MAX_FEED_ITEMS = 100

const NAMED = new Map([["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"], ["nbsp", " "], ["mdash", "—"], ["ndash", "–"], ["hellip", "…"], ["rsquo", "’"], ["lsquo", "‘"], ["rdquo", "”"], ["ldquo", "“"]])

const decodeEntities = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] !== "#") return NAMED.get(entity.toLowerCase()) ?? whole
    const code = entity[1] === "x" || entity[1] === "X" ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1))

    return Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole
  })

/** Index just past the `>` that ends a tag starting at `from`, skipping quoted attribute values; -1 when it never ends. */
const tagEnd = (xml: string, from: number) => {
  let quote = ""

  for (let i = from; i < xml.length; i++) {
    const c = xml[i]!

    if (quote) quote = c === quote ? "" : quote
    else if (c === '"' || c === "'") quote = c
    else if (c === ">") return i + 1
  }

  return -1
}

const attributes = (source: string) => {
  const attrs: Record<string, string> = {}

  for (const m of source.matchAll(/([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[m[1]!.toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? "")

  return attrs
}

/** The document's top-level elements, or null when it is nested deeper or larger than a feed has any reason to be. */
const parseXml = (xml: string): Array<El> | null => {
  const root: El = { name: "", attrs: {}, children: [], text: "" }
  const stack = [root]
  let elements = 0
  let i = 0

  while (i < xml.length) {
    const open = xml.indexOf("<", i)
    const current = stack[stack.length - 1]!

    if (open === -1) {
      current.text += decodeEntities(xml.slice(i))
      break
    }

    if (open > i) current.text += decodeEntities(xml.slice(i, open))

    if (xml.startsWith("<!--", open)) {
      const end = xml.indexOf("-->", open + 4)
      i = end === -1 ? xml.length : end + 3
    } else if (xml.startsWith("<![CDATA[", open)) {
      const end = xml.indexOf("]]>", open + 9)
      current.text += xml.slice(open + 9, end === -1 ? xml.length : end)
      i = end === -1 ? xml.length : end + 3
    } else if (xml.startsWith("<?", open)) {
      const end = xml.indexOf("?>", open + 2)
      i = end === -1 ? xml.length : end + 2
    } else if (xml.startsWith("<!", open)) {
      // A DOCTYPE may hold an internal subset in brackets, with `>` inside it. Nothing in it is used.
      const subset = xml.indexOf("[", open)
      const plain = xml.indexOf(">", open)
      const end = subset !== -1 && (plain === -1 || subset < plain) ? xml.indexOf("]", subset) : plain
      const close = end === -1 ? -1 : xml.indexOf(">", end)
      i = close === -1 ? xml.length : close + 1
    } else if (xml[open + 1] === "/") {
      const end = xml.indexOf(">", open)
      const name = xml.slice(open + 2, end === -1 ? xml.length : end).trim().toLowerCase()
      // A close tag ends the nearest open element of its name; one with no match is stray.
      const at = stack.findLastIndex((el) => el.name === name)

      if (at > 0) stack.length = at
      i = end === -1 ? xml.length : end + 1
    } else {
      const end = tagEnd(xml, open + 1)

      if (end === -1) break
      const inner = xml.slice(open + 1, end - 1)
      const selfClosing = inner.endsWith("/")
      const [, name = "", rest = ""] = /^([^\s/]+)([\s\S]*)$/.exec(selfClosing ? inner.slice(0, -1) : inner) ?? []

      if (++elements > MAX_ELEMENTS || stack.length > MAX_DEPTH) return null
      const el: El = { name: name.toLowerCase(), attrs: attributes(rest), children: [], text: "" }
      current.children.push(el)

      if (!selfClosing) stack.push(el)
      i = end
    }
  }

  return root.children
}

const child = (el: El, ...names: ReadonlyArray<string>) => el.children.find((c) => names.includes(c.name))

/** Text with markup removed and entities decoded, on one line: descriptions arrive as HTML. */
export const plainText = (value: string) =>
  decodeEntities(value.replace(/<\s*(br|\/p|\/div|\/li)\b[^>]*>/gi, " ").replace(/<[^>]*>/g, ""))
    .replace(/\s+/g, " ")
    .trim()

const textOf = (el: El | undefined) => (el ? plainText(el.text) : "")

const publicLink = (value: string | undefined) => {
  const link = value?.trim()

  if (!link || link.length > 2048) return null

  try {
    const url = new URL(link)

    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null
  } catch {
    return null
  }
}

const dateOf = (value: string) => {
  const time = value ? Date.parse(value) : Number.NaN

  return Number.isFinite(time) ? time : null
}

export interface ParsedItem {
  /** guid or Atom id, else the link: what keeps an item from becoming a draft twice. */
  readonly key: string
  readonly title: string
  readonly link: string | null
  readonly summary: string
  readonly author: string
  readonly publishedAt: number | null
}

export interface ParsedFeed {
  readonly title: string
  /** Newest first. */
  readonly items: ReadonlyArray<ParsedItem>
}

const atomLink = (entry: El) => {
  const links = entry.children.filter((c) => c.name === "link" || c.name === "atom:link")
  const chosen = links.find((l) => !l.attrs.rel || l.attrs.rel === "alternate") ?? links[0]

  return publicLink(chosen?.attrs.href ?? chosen?.text)
}

const toItem = (el: El): ParsedItem | null => {
  const link = atomLink(el)
  const key = (textOf(child(el, "guid", "id")) || el.attrs["rdf:about"] || link || "").slice(0, 2048)

  if (!key) return null
  const summary = textOf(child(el, "description", "summary", "content:encoded", "content"))
  const title = textOf(child(el, "title")) || summary.slice(0, 120) || link || key
  const author = child(el, "dc:creator") ?? child(el, "author")

  return {
    key, title: title.slice(0, 500), link, summary: summary.slice(0, 1000),
    author: textOf(author && (child(author, "name") ?? author)),
    publishedAt: dateOf(textOf(child(el, "pubdate", "published", "dc:date", "updated"))),
  }
}

const collect = (el: El, into: Array<El>) => {
  for (const c of el.children) {
    if (into.length >= MAX_FEED_ITEMS) return

    if (c.name === "item" || c.name === "entry") into.push(c)
    else collect(c, into)
  }
}

/** Null when the document is not RSS or Atom. */
export const parseFeed = (xml: string): ParsedFeed | null => {
  const top = parseXml(xml)?.find((el) => ["rss", "feed", "rdf:rdf"].includes(el.name))

  if (!top) return null
  const elements: Array<El> = []
  collect(top, elements)
  const items = elements.flatMap((el) => toItem(el) ?? [])
  const seen = new Set<string>()
  const unique = items.filter((item) => !seen.has(item.key) && seen.add(item.key))
  // Feeds list newest first; a feed whose items all carry dates is ordered by them.
  const dated = unique.every((item) => item.publishedAt !== null)
  const title = textOf(child(child(top, "channel") ?? top, "title"))

  return { title: title.slice(0, 200), items: dated ? unique.toSorted((a, b) => b.publishedAt! - a.publishedAt!) : unique }
}

/** Fills {title}, {link}, {summary}, {author} and {feed} in the template; never empty, and short enough for any post. */
export const renderTemplate = (template: string, item: ParsedItem, feedName: string) => {
  const values = new Map([["title", item.title], ["link", item.link ?? ""], ["summary", item.summary], ["author", item.author], ["feed", feedName]])
  const text = template.replace(/\{(title|link|summary|author|feed)\}/g, (_, name: string) => values.get(name) ?? "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim()

  return (text || item.title).slice(0, 5000)
}
