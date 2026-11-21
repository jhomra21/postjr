/**
 * The fixed screenshot set for the UI hill climb: reviewers score these images, an implementer fixes what they flag, and
 * the next round is judged on the same set. Run it with a label: `HILL_LABEL=baseline bun run --cwd e2e audit specs/hill-climb.spec.ts`.
 * Without HILL_LABEL it is skipped, so `bun run e2e` does not rewrite the committed shots.
 *
 * Output in docs/design/hill-climb/<label>/ (a second run with the same label overwrites):
 * - <screen>-1440.png: the desktop viewport (1440x900); settings and review are full page so the foot of the page is in the set.
 * - <screen>-390.png (390x844, the first screen a phone shows) and <screen>-390-full.png (the whole page).
 * - open states at both widths: composer-accounts-open, calendar-more-open, agenda-menu-open.
 * - sheet-desktop.png and sheet-phone.png: every 1440 shot, and every 390 first-viewport shot, tiled and labelled, so the set reads in two images.
 * - checks.json.
 * Seeded media are drawn photos (e2e/render-hill-climb-photos.ts); the accounts have generated avatars and real-looking names from the
 * fake network's persona (POST /__persona), except the Mastodon account, which has none, so the fallback mark shows too.
 *
 * Why the shots repeat byte for byte:
 * - One fresh workspace per run, with a fixed account and fixed post ids (01HC...), so rows sort the same way.
 * - The browser clock is fixed at NOW (2031-03-12 10:00 UTC, a Wednesday) in the UTC zone and en-US locale. Every post is
 *   due in 2031, after the real clock, so the Worker's own alarm never claims one. Past copies are published by `tick` at NOW.
 * - The Worker stamps updatedAt and similar with the real clock; `local-state.ts hill-climb-freeze` moves them to fixed offsets from NOW.
 *   It also gives the fake channels their network (X, Bluesky, Threads, Instagram, Mastodon), after publishing, which the fake network handles.
 * - Reduced motion, animations and caret off, a device scale factor of 1, and fonts and images awaited before each shot.
 * Not seeded: an RSS feed draft (it needs a feed server) and LinkedIn (PostJr has no LinkedIn adapter).
 * The app has one theme and ignores prefers-color-scheme, so only the light set is shot. When a dark theme exists, loop THEMES over
 * the contexts' colorScheme and put the theme back in the file names.
 *
 * Measured checks (checks.json), evaluated in the page for every shot:
 * - contrast: each element with its own text, rendered and inside the viewport, not disabled. Text colour (with the opacity of
 *   the element and its ancestors) is blended over the first opaque background found walking up the ancestors, alpha layers
 *   blended bottom up over white. WCAG ratio of relative luminance. Limit 4.5:1, or 3:1 at 24px+ or 18.66px+ bold.
 *   An element with a background image or gradient on the way up is skipped and counted as `unknownBackground`.
 * - overflow: elements whose scrollWidth exceeds clientWidth by more than 1px that are not scrollers (overflow-x auto or scroll)
 *   and do not truncate on purpose (text-overflow: ellipsis); and whether the document is wider than the viewport.
 * - truncatedText / truncatedEssential: elements with text that clip it on purpose or by accident (overflow hidden or clipped with scrollWidth
 *   past clientWidth, or a line clamp with scrollHeight past clientHeight), over the whole page. The essential count is the subset inside
 *   a [data-essential] element (text a person needs: a title, a time, a state, an account), which should never be cut.
 * - typePairs: the distinct font-size / line-height pairs among rendered text, with how many elements use each.
 * - tap targets (390 wide only): button, a[href], [role=button], input, select under 44x44 CSS px. Inline links inside text,
 *   hidden inputs and 1-2px visually hidden controls are skipped; a checkbox or radio inside a label counts as the label.
 * - overlap: pairs of elements that show their own text or are controls (a, button, input, select, textarea, [role=button], badges), inside
 *   the viewport and outside aria-hidden, whose boxes intersect by more than 2px in both axes. Not counted: an element and its ancestor
 *   or descendant; a pair where one is in an open popover, menu or dialog and the other is not (layers overlap by design); a pair where
 *   one is in a fixed or sticky bar and the other is not; a [data-corner] control and the item beside it in the same parent. Up to 10 example pairs are kept.
 * Contrast looks at the viewport (what the shot shows); overflow and tap targets look at every rendered element.
 *
 * Failure modes, listed before the spec was written:
 * - a shot differs between runs: a relative time ("in 3h", "Saved 2h ago") reads the real clock, a row order depends on a random id, a font or image is not loaded yet
 * - a copy is claimed by the Worker's alarm before the shot (a due time before the real clock), so a "scheduled" row reads Published
 * - the seed gives a state no row shows (publishing, held, recurring): the spec asserts each exists before it shoots
 * - a screen is shot while its skeleton shows: each screen waits for its own content first
 * - the dark and light runs share a page that kept the other theme: each (theme, width) gets its own context
 */
import { Schema } from "effect"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { CreatePostInput, Media, Post, Publication } from "../../packages/domain/src/api.ts"
import { HILL_CLIMB_PHOTOS } from "../fixtures.ts"
import { localDb, connectFake, expect, FAKE, fakeFor, json, OWNER, publication, SIGNED_OUT, test, tick, signUp } from "../support.ts"
import type { APIRequestContext, Page } from "../support.ts"

const LABEL = process.env.HILL_LABEL

test.skip(!LABEL, "Set HILL_LABEL to capture the hill-climb set")

const NOW = Date.UTC(2031, 2, 12, 10, 0, 0)
const WEEK = "2031-03-12"
const OUT = new URL(`../../docs/design/hill-climb/${LABEL ?? "current"}/`, import.meta.url)
const WIDTHS = [1440, 390] as const
const HEIGHTS = { 1440: 900, 390: 844 } as const

/** A UTC time `days` from NOW's day at "HH:MM". */
const at = (days: number, time: string) => Date.UTC(2031, 2, 12 + days, Number(time.slice(0, 2)), Number(time.slice(3)))

/** A fixed post id: 26 Crockford characters, so rows sort the same way every run. */
const id = (n: number) => `01HC${String(n).padStart(22, "0")}`

const HANDLES = {
  x: "jordanmakes",
  bluesky: "jordan.bsky.social",
  threads: "jordan.makes",
  instagram: "jordan.makes.studio",
  mastodon: "jordan@hachyderm.io",
} as const

/** What each account's profile reads on its network. Mastodon has no avatar on purpose: its fallback mark is part of the set. */
const PERSONAS = {
  x: { displayName: "Jordan Makes", avatar: true },
  bluesky: { displayName: "Jordan Ellis", avatar: true },
  threads: { displayName: "Jordan Makes Studio", avatar: true },
  instagram: {
    displayName: "Jordan Makes Studio",
    avatar: true,
    rejection: "Instagram rejected the image: aspect ratio must be between 4:5 and 1.91:1",
  },
  mastodon: { displayName: "Jordan Ellis", avatar: false },
} as const satisfies Record<keyof typeof HANDLES, { displayName: string; avatar: boolean; rejection?: string }>

const LONG = "We rebuilt the scheduler from the ground up this quarter, and I want to write down what we learned before the details fade. "
  + "The old version polled every minute and held a lock for the whole run, so one slow network could delay every other post. "
  + "The new one claims a single copy at a time, publishes it with an idempotency key, and reads the result back before it marks anything done. "
  + "It runs from an alarm, not from a page. Thanks to everyone who sent logs and bug reports."

const WRITES = [
  "Shipping notes for the week: calendar drag and drop, faster agenda, and a cleaner failed-post view.",
  "Tuesday tip: write the first line for the feed, not for the post. Nobody reads past it if it starts with \"Excited to announce\".",
  "Behind the scenes: our release checklist is 11 lines long and every line has a story. Thread below.",
  "新機能のお知らせ 🎉 予約投稿がもっと見やすくなりました。ぜひ試してみてください！ ✨🚀",
  "Our status page was green for 90 days straight. 🟢 Quiet is the feature.",
  "Reminder: office hours are tomorrow at 15:00 UTC. Bring your hardest scheduling question. ☕",
  "A small thing that made a big difference: showing the time zone next to every scheduled post.",
  "Launch day. Two years of work, one button. Come and see what we built. 🚀",
] as const

const NOTE = "Launch checklist\n- Final copy approved by Ana\n- Image: team photo, alt text reviewed\n- Post at 09:00 local on each network\n- Reply to the first ten comments within the hour"

const Publications = Schema.Array(Publication)

const upload = async (api: APIRequestContext, bytes: Buffer, mime: string) => json(await api.post("/v1/media", { data: bytes, headers: { "content-type": mime } }), Media)

interface ContrastItem { selector: string; text: string; ratio: number; limit: number; fontSize: number; color: string; background: string }

interface OverflowItem { selector: string; scrollWidth: number; clientWidth: number; overflowX: string }

interface TapItem { selector: string; label: string; width: number; height: number }

interface ClippedItem { selector: string; text: string; scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number }

interface OverlapItem { a: { selector: string; text: string }; b: { selector: string; text: string }; width: number; height: number }

interface Audit {
  overlap: { count: number; items: Array<OverlapItem> }
  contrast: { checked: number; unknownBackground: number; failing: number; items: Array<ContrastItem> }
  truncatedEssential: { count: number; items: Array<ClippedItem> }
  truncatedText: { count: number; items: Array<ClippedItem> }
  typePairs: { count: number; pairs: Array<{ pair: string; elements: number }> }
  overflow: { documentWider: boolean; documentWidth: number; viewportWidth: number; elements: number; items: Array<OverflowItem> }
  tapTargets: { checked: number; small: number; items: Array<TapItem> } | null
}

type ScreenResult = Audit & {
  screen: string
  theme: string
  width: number
  file: string
  measurements?: Record<string, { y: number; height: number; bottom: number } | null>
}

/** What a page reads for contrast, overflow and tap targets. Self-contained: it is serialised into the page. */
const audit = (options: { phone: boolean }): Audit => {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 1
  const paint = canvas.getContext("2d", { willReadFrequently: true })!
  const cache = new Map<string, Array<number>>()

  const rgba = (css: string) => {
    const hit = cache.get(css)

    if (hit) return hit
    paint.clearRect(0, 0, 1, 1)
    paint.fillStyle = "#000"
    paint.fillStyle = css
    paint.fillRect(0, 0, 1, 1)
    const d = paint.getImageData(0, 0, 1, 1).data
    const value = [d[0]!, d[1]!, d[2]!, d[3]! / 255]
    cache.set(css, value)

    return value
  }

  const over = (top: Array<number>, under: Array<number>) => [0, 1, 2].map((i) => top[i]! * top[3]! + under[i]! * (1 - top[3]!))

  const luminance = (rgb: Array<number>) => {
    const [r, g, b] = rgb.map((v) => {
      const s = v / 255

      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    })

    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }

  const hex = (rgb: Array<number>) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`

  const selector = (el: Element) => {
    const parts: Array<string> = []

    for (let n: Element | null = el; n && n !== document.body && parts.length < 4; n = n.parentElement) {
      const testid = n.getAttribute("data-testid")
      let s = n.tagName.toLowerCase()

      // Ids in a test id (preview-<channel id>) are random per run; the selector names the kind.
      if (testid) s += `[data-testid=${testid.replace(/[0-9A-Z]{26}$/, "<id>")}]`
      else if (n.id) s += `#${n.id}`
      else {
        const classes = [...n.classList].slice(0, 2).join(".")

        if (classes) s += `.${classes}`
      }

      parts.unshift(s)

      if (testid || n.id) break
    }

    return parts.join(" > ")
  }

  const rendered = (el: Element) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
  const cap = <T>(items: Array<T>) => items.slice(0, 60)

  const contrast = { checked: 0, unknownBackground: 0, failing: new Array<ContrastItem>() }

  for (const el of document.body.querySelectorAll("*")) {
    if (!rendered(el) || el.closest(":disabled, [aria-disabled=true]") || el.closest("svg")) continue
    const own = [...el.childNodes].flatMap((n) => (n.nodeType === Node.TEXT_NODE ? [(n.textContent ?? "").trim()] : [])).filter(Boolean).join(" ")

    if (own === "") continue
    const rect = el.getBoundingClientRect()

    if (rect.width < 2 || rect.height < 2 || rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth) continue
    const layers: Array<Array<number>> = []
    let opacity = 1
    let unknown = false
    let opaque = false

    for (let n: Element | null = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n)
      opacity *= Number(cs.opacity)

      if (opaque || unknown) continue

      if (cs.backgroundImage !== "none") unknown = true
      else {
        const layer = rgba(cs.backgroundColor)
        layers.push(layer)
        opaque = layer[3]! >= 0.99
      }
    }

    contrast.checked++

    if (unknown) {
      contrast.unknownBackground++
      continue
    }

    let bg = [255, 255, 255]

    for (const layer of layers.toReversed()) bg = over(layer, bg)
    const cs = getComputedStyle(el)
    const text = rgba(cs.color)
    const fg = over([text[0]!, text[1]!, text[2]!, text[3]! * opacity], bg)
    const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a)
    const ratio = (hi! + 0.05) / (lo! + 0.05)
    const size = parseFloat(cs.fontSize)
    const bold = Number(cs.fontWeight) >= 700
    const limit = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5

    if (ratio < limit) contrast.failing.push({ selector: selector(el), text: own.slice(0, 50), ratio: Math.round(ratio * 100) / 100, limit, fontSize: size, color: hex(fg), background: hex(bg) })
  }

  const overflow = { documentWider: document.documentElement.scrollWidth > innerWidth, documentWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth, elements: new Array<OverflowItem>() }

  for (const el of document.body.querySelectorAll("*")) {
    // A 1px box is a visually hidden label (sr-only, a folded rail's text), not content that spills.
    if (el.clientWidth <= 1 || el.scrollWidth - el.clientWidth <= 1 || !rendered(el)) continue
    const cs = getComputedStyle(el)

    if (cs.overflowX === "auto" || cs.overflowX === "scroll" || cs.textOverflow === "ellipsis") continue
    overflow.elements.push({ selector: selector(el), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, overflowX: cs.overflowX })
  }

  const clipped = new Array<ClippedItem>()
  const essential = new Array<ClippedItem>()
  const pairs = new Map<string, number>()

  for (const el of document.body.querySelectorAll("*")) {
    if (el.closest("svg") || !rendered(el)) continue
    const cs = getComputedStyle(el)

    if ([...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "")) {
      const pair = `${cs.fontSize}/${cs.lineHeight}`
      pairs.set(pair, (pairs.get(pair) ?? 0) + 1)
    }

    const text = (el.textContent ?? "").trim()

    if (text === "" || el.clientWidth <= 1) continue
    const cutAcross = el.scrollWidth - el.clientWidth > 1 && cs.overflowX !== "visible" && cs.overflowX !== "auto" && cs.overflowX !== "scroll"
    const cutDown = cs.webkitLineClamp !== "none" && el.scrollHeight - el.clientHeight > 1

    if (cutAcross || cutDown) {
      const item = { selector: selector(el), text: text.slice(0, 60), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }
      clipped.push(item)

      if (el.closest("[data-essential]")) essential.push(item)
    }
  }

  const taps = { checked: 0, small: new Array<TapItem>() }

  if (options.phone) {
    for (const el of document.body.querySelectorAll<HTMLElement>("button, a[href], [role=button], input:not([type=hidden]), select")) {
      if (!rendered(el) || (el.tagName === "A" && getComputedStyle(el).display === "inline")) continue
      // A link whose ::after covers its positioned parent (`after:absolute after:inset-0`) is pressed anywhere on that parent.
      const parent = el.tagName === "A" && getComputedStyle(el, "::after").position === "absolute" ? el.offsetParent : null
      const box = parent instanceof HTMLElement ? parent : el.matches("input[type=checkbox], input[type=radio]") ? (el.closest("label") ?? el) : el
      const rect = box.getBoundingClientRect()

      if (rect.width <= 2 || rect.height <= 2) continue
      taps.checked++

      if (rect.width < 44 || rect.height < 44) {
        taps.small.push({ selector: selector(el), label: (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40), width: Math.round(rect.width), height: Math.round(rect.height) })
      }
    }
  }

  // Elements that show their own words or can be pressed, in the viewport, outside aria-hidden. Each sits in a layer (the page, or the open
  // popover, menu or dialog it is in) and is pinned or not (inside a fixed or sticky bar); pairs across layers or across pinned are by design.
  // An inline element wrapping over lines has one box per line, and a clamped or clipped element shows only what its ancestors let through,
  // so each box is cut to the clipping ancestors and the boxes of one element are compared one by one.
  const boxes = new Array<{ el: Element; rects: Array<{ left: number; right: number; top: number; bottom: number }>; layer: Element | null; pinned: boolean }>()

  for (const el of document.body.querySelectorAll("*")) {
    if (el.closest("svg, [aria-hidden=true]") || !rendered(el)) continue
    const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "")

    if (!own && !el.matches("a, button, input:not([type=hidden]), select, textarea, [role=button], [data-slot=badge]")) continue
    const clips = new Array<DOMRect>()
    let pinned = false

    for (let n: Element | null = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n)
      pinned ||= cs.position === "fixed" || cs.position === "sticky"

      if (n !== el && (cs.overflowX !== "visible" || cs.overflowY !== "visible")) clips.push(n.getBoundingClientRect())
    }

    const rects = [...el.getClientRects()].flatMap((r) => {
      const cut = {
        left: Math.max(r.left, 0, ...clips.map((c) => c.left)),
        right: Math.min(r.right, innerWidth, ...clips.map((c) => c.right)),
        top: Math.max(r.top, 0, ...clips.map((c) => c.top)),
        bottom: Math.min(r.bottom, innerHeight, ...clips.map((c) => c.bottom)),
      }

      return cut.right - cut.left > 2 && cut.bottom - cut.top > 2 ? [cut] : []
    })

    if (rects.length === 0) continue
    boxes.push({ el, rects, pinned, layer: el.closest("dialog[open], [role=dialog], [role=menu], [popover]:popover-open, [data-testid=calendar-lane-list]") })
  }

  const overlaps = new Array<{ a: { selector: string; text: string }; b: { selector: string; text: string }; width: number; height: number }>()
  const describe = (el: Element) => ({ selector: selector(el), text: (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40) })

  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      if (a.layer !== b.layer || a.pinned !== b.pinned || a.el.contains(b.el) || b.el.contains(a.el)) continue

      // A control drawn over the corner of the item it belongs to (a tile's Remove) overlaps its siblings by design.
      if ((a.el.matches("[data-corner]") && a.el.parentElement?.contains(b.el)) || (b.el.matches("[data-corner]") && b.el.parentElement?.contains(a.el))) continue

      const hit = a.rects.flatMap((ra) => b.rects.map((rb) => ({
        width: Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left),
        height: Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top),
      }))).find((r) => r.width > 2 && r.height > 2)

      if (hit) overlaps.push({ a: describe(a.el), b: describe(b.el), width: Math.round(hit.width), height: Math.round(hit.height) })
    }
  }

  return {
    overlap: { count: overlaps.length, items: overlaps.slice(0, 10) },
    contrast: { checked: contrast.checked, unknownBackground: contrast.unknownBackground, failing: contrast.failing.length, items: cap(contrast.failing) },
    truncatedEssential: { count: essential.length, items: cap(essential) },
    truncatedText: { count: clipped.length, items: clipped.slice(0, 20) },
    typePairs: { count: pairs.size, pairs: [...pairs].map(([pair, elements]) => ({ pair, elements })).sort((a, b) => b.elements - a.elements) },
    overflow: { documentWider: overflow.documentWider, documentWidth: overflow.documentWidth, viewportWidth: overflow.viewportWidth, elements: overflow.elements.length, items: cap(overflow.elements) },
    tapTargets: options.phone ? { checked: taps.checked, small: taps.small.length, items: cap(taps.small) } : null,
  }
}

/** Fonts and images are in, so a shot does not catch a half-loaded page. */
const loaded = (page: Page) =>
  page.evaluate(async () => {
    await document.fonts.ready
    // A lazy image inside a hidden box (a week card too narrow for its thumbnail) never loads, so only drawn images are waited for.
    // A drawn lazy image below the fold of a scrolling box would not start either: it is switched to eager, since full-page shots show it.
    await Promise.all([...document.images].flatMap((img) => {
      if (!img.checkVisibility() || img.complete) return []
      const done = new Promise((resolve) => { img.onload = img.onerror = resolve })
      img.loading = "eager"

      return [done]
    }))
  })

interface Seed {
  readonly composerId: string
  /** What the composer post saves, without its canvas. */
  readonly composerInput: Partial<typeof CreatePostInput.Encoded>
  readonly reviewUrl: string
}

/** Moves every time the Worker has stamped to a fixed value, so labels such as "Saved 06:26" match the frozen browser clock. */
const freeze = () => {
  const handleNetworks = Object.fromEntries(Object.entries(HANDLES).map(([network, handle]) => [handle, network]))
  localDb().hillClimbFreeze(NOW, { networks: handleNetworks, publishing: [id(30)] })
}

/** Seeds one workspace; every time the Worker stamps is then moved to a fixed value. */
const seed = async (api: APIRequestContext): Promise<Seed> => {
  // The profile is read when the account connects, so each persona is set first.
  for (const network of ["x", "bluesky", "threads", "instagram", "mastodon"] as const) {
    const persona = await api.post(`${FAKE()}/__persona`, { data: { handle: HANDLES[network], ...PERSONAS[network] } })
    expect(persona.ok(), await persona.text()).toBe(true)
  }

  const channels = Object.fromEntries(await Promise.all(Object.entries(HANDLES).map(async ([network, handle]) => [network, (await connectFake(api, handle)).id] as const)))
  const [hills, desk, skyline, coast] = await Promise.all((["hills", "desk", "skyline", "coast"] as const).map((name) => upload(api, HILL_CLIMB_PHOTOS[name], "image/jpeg")))
  const launch = [{ assetId: hills!.id, alt: "Morning light over the hills behind the studio" }]
  const photo = [{ assetId: desk!.id, alt: "A desk with a laptop, a notebook and a mug of coffee" }]
  const evening = [{ assetId: skyline!.id, alt: "The city skyline at dusk, windows lit" }]
  // Three times as wide as tall: past Instagram's 1.91:1 limit, which is why the seeded Instagram posts are refused.
  const wide = [{ assetId: coast!.id, alt: "A wide view of the coast at midday" }]
  const ch = (first: keyof typeof HANDLES, ...rest: Array<keyof typeof HANDLES>): [string, ...Array<string>] => [channels[first]!, ...rest.map((n) => channels[n]!)]

  const make = async (n: number, input: Partial<typeof CreatePostInput.Encoded>) => {
    const response = await api.post("/v1/posts", { data: { id: id(n), ...input } })
    expect(response.ok(), await response.text()).toBe(true)

    return json(response, Post)
  }

  const plan = (days: number, time: string, [first, ...rest]: [keyof typeof HANDLES, ...Array<keyof typeof HANDLES>]) => ({ channelIds: ch(first, ...rest), schedule: { channelIds: ch(first, ...rest), dueAt: at(days, time) } })

  // Past copies first: `tick` at NOW publishes them.
  const publishDue = (done: () => Promise<boolean>) => expect.poll(async () => (await tick(api, NOW), done()), { timeout: 90_000, intervals: [250] }).toBe(true)
  const settledCopies = async () => (await json(await api.get("/v1/publications?state=scheduled,claimed,publishing,processing&limit=200"), Publications)).length === 0

  await make(40, { body: WRITES[0], ...plan(-9, "09:00", ["bluesky", "x", "threads"]) })
  await make(41, { body: LONG, ...plan(-8, "12:30", ["mastodon"]) })
  await make(43, { body: WRITES[1], ...plan(-5, "08:45", ["x", "bluesky"]) })
  await make(44, { body: WRITES[4], ...plan(-4, "18:15", ["threads"]) })
  await make(45, { body: WRITES[3], ...plan(-3, "10:00", ["bluesky", "mastodon", "threads"]) })
  await make(46, { body: WRITES[5], ...plan(-2, "09:30", ["x"]) })
  await make(48, { body: WRITES[7], media: launch, ...plan(-1, "14:00", ["x", "threads", "bluesky"]) })
  await make(49, { body: "Good morning from the studio. Coffee first, then the queue.", ...plan(0, "08:00", ["bluesky", "x"]) })
  await publishDue(settledCopies)

  // The two refused posts, one at a time: two refusals in one run can leave a copy unconfirmed, and which one differs from run to run.
  await fakeFor(api, HANDLES.instagram, { publish: "reject" })

  for (const [n, body, days, time] of [[42, "Spring sale starts today. Everything in the studio shop is 20% off until Sunday.", -7, "16:00"], [47, "New on the blog: how we test a scheduler without waiting for the clock.", -1, "11:00"]] as const) {
    const refused = await make(n, { body, media: wide, ...plan(days, time, ["instagram"]) })
    await publishDue(async () => (await publication(api, refused.publications[0]!.id)).state === "failed")
  }

  await fakeFor(api, HANDLES.instagram, { publish: "ok" })

  // In flight: due just before NOW, flipped to publishing once the stamps are fixed.
  await make(30, { body: "Posting our weekly roundup now.", ...plan(0, "09:55", ["threads"]) })

  // Still to come, about two weeks of it.
  await make(10, { body: WRITES[2], ...plan(0, "11:30", ["bluesky", "x", "threads"]) })
  await make(11, { body: WRITES[6], ...plan(0, "17:00", ["mastodon"]) })
  await make(12, { body: WRITES[7], media: launch, ...plan(1, "09:00", ["bluesky", "x", "threads", "instagram", "mastodon"]) })
  const gated = await make(13, { body: "Q2 launch announcement: the new calendar, review links and recurring posts are live today. Details on the blog.", media: evening, needsApproval: true, ...plan(1, "13:00", ["x", "bluesky", "instagram"]) })
  await make(14, { body: LONG, ...plan(2, "10:30", ["mastodon"]) })
  // Starts 45 minutes after post 14: the week view stacks the two, so one card carries a "+1 more" list.
  await make(23, { body: "Friday question box is open: ask us anything about scheduling, drafts or review links.", ...plan(2, "11:15", ["x", "threads"]) })
  await make(15, { body: WRITES[3], ...plan(3, "08:00", ["bluesky", "mastodon"]) })
  await make(16, { body: "Weekend project: a dashboard for our own posting habits.", media: evening, ...plan(4, "16:45", ["threads", "instagram"]) })
  await make(17, { body: WRITES[0], ...plan(6, "09:00", ["bluesky", "x"]) })
  await make(18, { body: WRITES[1], ...plan(8, "12:00", ["x", "threads"]) })
  await make(19, { body: WRITES[5], ...plan(10, "18:00", ["bluesky"]) })
  await make(20, { body: WRITES[6], ...plan(12, "11:00", ["mastodon", "bluesky"]) })
  await make(21, { body: "Good morning. One thing to do today: schedule next week.", schedule: { channelIds: ch("bluesky"), dueAt: at(1, "07:30"), repeat: { frequency: "daily", time: "07:30", timeZone: "UTC" } }, channelIds: ch("bluesky") })
  await make(22, { body: "Weekly office hours: bring your questions, we have coffee.", schedule: { channelIds: ch("x", "threads"), dueAt: at(2, "12:00"), repeat: { frequency: "weekly", weekdays: ["mon", "thu"], time: "12:00", timeZone: "UTC" } }, channelIds: ch("x", "threads") })

  // Drafts, newest first by id.
  await make(1, { body: "Idea: a short thread on what we got wrong in the first version of the calendar.", channelIds: ch("bluesky", "threads") })

  const composerInput = {
    body: "Big news from the studio: we are opening the doors on Friday. Come and say hello, try the new set, and tell us what to build next.",
    media: photo,
    notes: [{ id: "launch-notes", name: "launch-notes.md", text: NOTE }],
    channelIds: ch("x", "bluesky", "threads", "instagram"),
    // A new post starts with no time; a person about to send has chosen one.
    plannedAt: at(1, "09:00"),
  }

  // The desktop page is the stage: the post's photo, two spares and the note sit on it.
  const composer = await make(2, {
    ...composerInput,
    canvas: [
      { assetId: desk!.id, x: 0, y: 0, w: 240, h: 160, z: 0 },
      { assetId: hills!.id, x: 267, y: 0, w: 240, h: 160, z: 1 },
      { assetId: skyline!.id, x: 534, y: 0, w: 240, h: 160, z: 2 },
      { noteId: "launch-notes", x: 801, y: 0, w: 340, h: 240, z: 3 },
    ],
  })

  await make(3, { body: "Untitled thought about scheduling." })
  await make(4, { body: "Photo dump from the offsite, captions still to write.", media: evening, channelIds: ch("instagram") })

  const group = await api.post("/v1/groups", { data: { name: "Launch channels", publishTarget: true, channelIds: ch("x", "bluesky", "threads") } })
  expect(group.ok(), await group.text()).toBe(true)

  const key = await api.post("/v1/api-keys", { data: { name: "Agent laptop" } })
  expect(key.ok(), await key.text()).toBe(true)

  // A review link with a comment from someone who has no account.
  const link = await api.post(`/v1/posts/${gated.id}/review-links`, { data: { needsApproval: true } })
  expect(link.ok(), await link.text()).toBe(true)
  const { url } = await json(link, Schema.Struct({ url: Schema.String }))
  const token = new URL(url).pathname.split("/").pop()!
  const comment = await api.post(`/v1/review/${token}/comments`, { data: { author: "Ana Reyes", body: "Could the second sentence be shorter? Otherwise this is good to go." }, headers: { "cf-connecting-ip": "198.51.100.7" } })
  expect(comment.ok(), await comment.text()).toBe(true)

  freeze()

  return { composerId: composer.id, composerInput, reviewUrl: url }
}

test("capture the hill-climb screenshot set and its measured checks", async ({ browser, baseURL }) => {
  test.setTimeout(600_000)
  await mkdir(OUT, { recursive: true })
  const origin = baseURL!
  const ip = { "cf-connecting-ip": "192.0.2.77" }
  const setup = await browser.newContext({ baseURL: origin, storageState: SIGNED_OUT, extraHTTPHeaders: ip })
  const account = { email: "jordan@example.com", password: OWNER.password, name: "Jordan Ellis" }
  await signUp(setup.request, origin, account, { address: "192.0.2.77" })
  const { composerId, composerInput, reviewUrl } = await seed(setup.request)
  const session = await setup.storageState()

  // Every state the set should show exists before anything is shot.
  const copies = await json(await setup.request.get("/v1/publications?limit=200"), Publications)
  const states = new Set(copies.map((p) => p.state))
  expect([...states].toSorted()).toEqual(["failed", "published", "publishing", "scheduled"])
  expect(copies.some((p) => p.held)).toBe(true)
  expect(copies.some((p) => p.series !== null)).toBe(true)
  expect(copies.filter((p) => p.state === "failed")).toHaveLength(2)
  await setup.close()

  const screens = [
    { name: "calendar-week", path: `/calendar/week?at=${WEEK}`, ready: (page: Page) => expect(page.getByTestId("calendar-post").first()).toBeVisible() },
    { name: "calendar-month", path: `/calendar?at=${WEEK}`, ready: (page: Page) => expect(page.getByTestId("calendar-post").first()).toBeVisible() },
    { name: "analytics", path: "/analytics", ready: (page: Page) => expect(page.getByRole("heading", { name: "Analytics", level: 1 })).toBeVisible() },
    { name: "agenda", path: "/agenda", ready: (page: Page) => expect(page.getByTestId("agenda-row").first()).toBeVisible() },
    { name: "composer", path: `/posts/${composerId}`, ready: (page: Page) => expect(page.locator("[data-composer]").getByRole("textbox", { name: "Text", exact: true })).toBeVisible() },
    { name: "history", path: "/history", ready: (page: Page) => expect(page.getByTestId("publication").first()).toBeVisible() },
    { name: "accounts", path: "/accounts", ready: (page: Page) => expect(page.getByTestId("channel")).toHaveCount(5) },
    // Full page, on the first section (Account), which a person lands on.
    { name: "settings", path: "/settings", fullPage: true, ready: (page: Page) => expect(page.getByRole("heading", { name: "Profile", exact: true })).toBeVisible() },
    { name: "review", path: reviewUrl, public: true, fullPage: true, ready: (page: Page) => expect(page.getByRole("heading", { name: "Review this post" })).toBeVisible() },
    // Settings' other sections, each its own page (Billing only where billing is on).
    ...(["security", "publishing", "billing", "developer"] as const).map((section) => ({
      name: `settings-${section}`,
      path: `/settings?section=${section}`,
      fullPage: true,
      ready: (page: Page) => expect(page.locator("main")).toBeVisible(),
    })),
  ]

  // Open states: the same page as its base screen, with one popover opened before the shot.
  const opens = [
    {
      name: "composer-media-view",
      base: "composer",
      open: async (page: Page) => {
        await page.locator("[data-composer]").getByRole("button", { name: "Edit image 1" }).click()
        // Centered first: a button cut off at the screen's edge is scrolled by its own focus between press and release, so the click would land beside it.
        const view = page.locator("[data-composer]").getByRole("button", { name: "View image 1" })
        await view.evaluate((element) => element.scrollIntoView({ block: "center" }))
        await view.click()
        await expect(page.getByRole("dialog", { name: "Image 1" })).toBeVisible()
      },
    },
    {
      name: "composer-accounts-open",
      base: "composer",
      open: async (page: Page) => {
        await page.getByTestId("to-row").getByRole("button", { name: /Choose accounts|Add recipient/ }).click()
        await expect(page.getByRole("dialog", { name: "Accounts and groups" })).toBeVisible()
      },
    },
    {
      name: "calendar-more-open",
      base: "calendar-week",
      // The phone's week is a list of days with every post in full, so it has no "+N more".
      desktopOnly: true,
      open: async (page: Page) => {
        await page.getByTestId("calendar-lane-more").first().click()
        // A fitted week can hold several "+N more" pills; the one just clicked is the open one.
        await expect(page.locator("[data-testid=calendar-lane-list][data-state=open]")).toBeVisible()
      },
    },
    {
      name: "review-decision",
      base: "review",
      // Only a phone has the bar; it takes the reviewer to the form and steps aside.
      phoneOnly: true,
      open: async (page: Page) => {
        await page.getByTestId("review-bar").getByRole("button", { name: "Request changes…" }).click()
        await expect(page.getByTestId("review-bar")).toHaveCount(0)
      },
    },
    // Hover: a mouse's states, so desktop only. Each hovers one shared part and holds the pointer there for the shot.
    ...([
      ["hover-sidebar", "agenda", (page: Page) => page.getByRole("navigation").getByRole("link", { name: "History" }).first()],
      ["hover-primary", "agenda", (page: Page) => page.getByRole("link", { name: "New post" }).first()],
      ["hover-row", "agenda", (page: Page) => page.getByTestId("agenda-row").first()],
      ["hover-calendar-card", "calendar-week", (page: Page) => page.getByTestId("calendar-post").first()],
      ["hover-history-row", "history", (page: Page) => page.getByTestId("publication").first()],
      ["hover-secondary", "accounts", (page: Page) => page.getByRole("button", { name: "New group" }).first()],
      ["hover-view-tab", "calendar-week", (page: Page) => page.getByTestId("calendar-view-switch").getByRole("link", { name: "Month" })],
    ] as const).map(([name, base, target]) => ({
      name,
      base,
      desktopOnly: true,
      open: async (page: Page) => {
        await target(page).hover()
        await page.waitForTimeout(250)
      },
    })),
    // Keyboard focus: Tab from the top of the page, so the focus ring of the first controls of each page shows.
    ...([["focus-agenda", "agenda", 4], ["focus-calendar", "calendar-week", 6], ["focus-composer", "composer", 8], ["focus-accounts", "accounts", 6], ["focus-settings", "settings", 10]] as const).map(([name, base, tabs]) => ({
      name,
      base,
      desktopOnly: true,
      open: async (page: Page) => {
        await page.locator("body").click({ position: { x: 1, y: 1 } })

        for (let i = 0; i < tabs; i += 1) await page.keyboard.press("Tab")
        await expect(page.locator(":focus-visible")).toHaveCount(1)
      },
    })),
    {
      name: "agenda-menu-open",
      base: "agenda",
      open: async (page: Page) => {
        await page.getByTestId("agenda-row").first().getByRole("button", { name: /^Actions for/ }).click()
        await expect(page.getByRole("menu")).toBeVisible()
      },
    },
  ]

  const results: Array<ScreenResult> = []

  for (const width of WIDTHS) {
    const phone = width === 390

    const common = {
      baseURL: origin,
      viewport: { width, height: HEIGHTS[width] },
      deviceScaleFactor: 1,
      colorScheme: "light" as const,
      reducedMotion: "reduce" as const,
      timezoneId: "UTC",
      locale: "en-US",
      hasTouch: phone,
      isMobile: phone,
      extraHTTPHeaders: ip,
    }

    const signedIn = await browser.newContext({ ...common, storageState: session })
    // The drag hint shows once per browser; a returning user's screens do not carry its toast.
    await signedIn.addInitScript(() => localStorage.setItem("j-post.drag-hint-seen", "1"))
    const guest = await browser.newContext({ ...common, storageState: SIGNED_OUT })

    // A phone has no stage and shows the canvas as a strip of thumbnails with a remove button over each; the capture keeps the phone's composer to its editor.
    if (phone) {
      const cleared = await signedIn.request.patch(`/v1/posts/${composerId}`, { data: { ...composerInput, canvas: [] } })
      expect(cleared.ok(), await cleared.text()).toBe(true)
      freeze()
    }

    const shoot = (page: Page, file: string, fullPage: boolean) => page.screenshot({ path: fileURLToPath(new URL(file, OUT)), animations: "disabled", caret: "hide", fullPage })

    const visit = async (screen: (typeof screens)[number], name: string, open?: (page: Page) => Promise<void>) => {
      const context = screen.public ? guest : signedIn
      await context.clock.setFixedTime(NOW)
      const page = await context.newPage()
      await page.goto(screen.path)
      await screen.ready(page)
      await loaded(page)
      await open?.(page)

      let measurements: ScreenResult["measurements"]

      if (name === "agenda" && width === 1440) {
        measurements = await page.evaluate(() => {
          const box = (selector: string) => {
            const element = document.querySelector<HTMLElement>(selector)
            const rect = element?.getBoundingClientRect()

            return rect ? { y: rect.y, height: rect.height, bottom: rect.bottom } : null
          }

          return {
            draftsCard: box("aside [aria-labelledby=drafts-heading]"),
            firstMainCard: box("#attention") ?? box("main [aria-label^=Today]"),
            draftRow: box("[data-testid=draft]"),
            agendaRow: box("[data-testid=agenda-row]"),
            header: box("header"),
          }
        })
      }

      const file = `${name}-${width}.png`
      await shoot(page, file, !phone && !open && screen.fullPage === true)
      const result: ScreenResult = { screen: name, theme: "light", width, file, ...(await page.evaluate(audit, { phone })) }

      if (measurements) result.measurements = measurements

      results.push(result)

      // A phone shows its first screen and the whole page; an open popover is only meaningful in the first.
      if (phone && !open) await shoot(page, `${name}-${width}-full.png`, true)
      await page.close()
    }

    for (const screen of screens) await visit(screen, screen.name)

    for (const { name, base, open } of opens.filter((o) => (phone ? !o.desktopOnly : !o.phoneOnly))) await visit(screens.find((s) => s.name === base)!, name, open)

    // Loading: the app already open on another page, then an in-app move to this one with every API read held, so
    // what the page draws while its data is on the way (skeletons, placeholders) is shot, as a person sees it.
    for (const base of ["calendar-week", "agenda", "history", "accounts", "analytics", "settings"]) {
      const screen = screens.find((s) => s.name === base)!
      const from = screens.find((s) => s.name === (base === "agenda" ? "history" : "agenda"))!
      await signedIn.clock.setFixedTime(NOW)
      const page = await signedIn.newPage()
      await page.goto(from.path)
      await from.ready(page)
      await loaded(page)
      await page.route("**/v1/**", () => undefined)
      await page.evaluate((path) => {
        history.pushState(null, "", path)
        dispatchEvent(new PopStateEvent("popstate"))
      }, screen.path)
      await page.waitForTimeout(600)
      const file = `loading-${base}-${width}.png`
      await shoot(page, file, false)
      results.push({ screen: `loading-${base}`, theme: "light", width, file, ...(await page.evaluate(audit, { phone })) })
      await page.unrouteAll({ behavior: "ignoreErrors" })
      await page.close()
    }

    await signedIn.close()
    await guest.close()
  }

  const sheet = async (file: string, width: (typeof WIDTHS)[number], columns: number, tile: number) => {
    const shots = results.filter((r) => r.width === width)
    const height = Math.round((tile * HEIGHTS[width]) / width)

    const tiles = await Promise.all(shots.map(async (r) => {
      const data = (await readFile(fileURLToPath(new URL(r.file, OUT)))).toString("base64")

      return `<figure><figcaption>${r.file.replace(".png", "")}</figcaption><img src="data:image/png;base64,${data}"></figure>`
    }))

    const gap = 6
    const page = await browser.newPage({ viewport: { width: columns * tile + (columns + 1) * gap, height: 400 }, deviceScaleFactor: 1 })

    await page.setContent(`<style>
      body { margin: 0; padding: ${gap}px; background: #fff; font: 600 15px/24px system-ui, sans-serif; display: grid; grid-template-columns: repeat(${columns}, ${tile}px); gap: ${gap}px }
      figure { margin: 0; outline: 1px solid #999 }
      figcaption { height: 24px; padding: 0 6px; background: #222; color: #fff; overflow: hidden; white-space: nowrap }
      img { display: block; width: ${tile}px; height: ${height}px; object-fit: cover; object-position: top }
    </style>${tiles.join("")}`)
    await page.evaluate(() => Promise.all([...document.images].map((img) => img.decode())))
    await page.screenshot({ path: fileURLToPath(new URL(file, OUT)), fullPage: true })
    await page.close()
  }

  // Desktop: 4 columns of 590px is 2390px wide. Phone: 5 columns of 360px is 1836px wide, two rows 1620px tall.
  await sheet("sheet-desktop.png", 1440, 4, 590)
  await sheet("sheet-phone.png", 390, 5, 360)

  const sum = (pick: (r: ScreenResult) => number) => results.reduce((total, r) => total + pick(r), 0)

  const summary = {
    perScreen: Object.fromEntries(results.map((r) => [r.file.replace(".png", ""), {
      contrastBelowLimit: r.contrast.failing,
      overflowElements: r.overflow.elements,
      documentWiderThanViewport: r.overflow.documentWider,
      smallTapTargets: r.tapTargets?.small ?? null,
      truncatedEssential: r.truncatedEssential.count,
      truncatedText: r.truncatedText.count,
      typePairs: r.typePairs.count,
      overlap: r.overlap.count,
    }])),
    totals: {
      screens: results.length,
      contrastBelowLimit: sum((r) => r.contrast.failing),
      overflowElements: sum((r) => r.overflow.elements),
      documentsWiderThanViewport: sum((r) => (r.overflow.documentWider ? 1 : 0)),
      smallTapTargets: sum((r) => r.tapTargets?.small ?? 0),
      truncatedEssential: sum((r) => r.truncatedEssential.count),
      truncatedText: sum((r) => r.truncatedText.count),
      overlap: sum((r) => r.overlap.count),
    },
  }

  await writeFile(fileURLToPath(new URL("checks.json", OUT)), `${JSON.stringify({ label: LABEL, frozenAt: new Date(NOW).toISOString(), summary, screens: results }, null, 2)}\n`)

  // The shots and checks.json are written first, so a failing run still leaves everything to look at.
  const failures = results.flatMap((r) => {
    const bad = ([
      ["contrast", r.contrast.failing],
      ["overflow", r.overflow.elements + (r.overflow.documentWider ? 1 : 0)],
      ["small tap targets", r.tapTargets?.small ?? 0],
      ["truncatedEssential", r.truncatedEssential.count],
      ["overlap", r.overlap.count],
      ["typePairs over 7", Math.max(0, r.typePairs.count - 7)],
    ] as const).flatMap(([label, n]) => (n > 0 ? [`${n} ${label}`] : []))

    return bad.length > 0 ? [`${r.file.replace(".png", "")}: ${bad.join(", ")}`] : []
  })

  expect(failures, `DESIGN.md checks failed (details in ${fileURLToPath(new URL("checks.json", OUT))}):\n${failures.join("\n")}`).toEqual([])
})
