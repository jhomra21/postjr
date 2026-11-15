/**
 * "Break UI" audit: the worst data PostJr's own API will take, shown on every screen, at every width.
 * Report: docs/design/break-ui-audit.md. Screenshots: <outputDir>/<surface>-<state>-<width>.png, where the
 * test's outputDir is e2e/test-results/break-ui-<test title>-<project>/ (printed at the end of each test),
 * and audit-<state>.json beside them (per shot: elements wider than their box, elements past the right edge, page errors).
 *
 * The data enters through the same API a client uses; nothing in the app is switched. States: empty, one (every count at 1),
 * worst (nasty text, names, handles, failures), huge (34 accounts, 64 posts on one day, long lists).
 * Widths: 1440, 390 (phone), 320, and 1440 with the root font at 200% (zoom).
 *
 * Failure modes, listed before the spec was written:
 * - a long unbroken value (a Mastodon handle, a URL, an API error id) pushes a sibling off the row or off the screen
 * - a flex child shrinks an avatar or logo, or a badge wraps onto two lines
 * - a name, handle, time or state is cut with no way to read it
 * - tall scripts (Thai, Vietnamese stacked marks) or RTL text clip, or put punctuation on the wrong side
 * - a count reads "1 posts"/"1 accounts", or a zero shows "0" or an empty heading instead of an empty state
 * - a day with 64 posts, an account list of 34 or 100,000 characters of text hangs, overflows or hides what needs attention
 * - a failure reason of several hundred characters is cut or pushes the fix and Retry off the card
 * - a missing display name shows "null" or an empty line
 * - at 200% root font size, fixed heights clip text and fixed columns overflow
 * - a screen throws, or a public page (review) fails for the worst text
 * Soft steps (a menu that is not there at a width) are listed in notes-<state>.json instead of failing the run.
 */
import { execFileSync } from "node:child_process"
import { writeFile } from "node:fs/promises"
import { Schema } from "effect"
import { CreatePostInput, Media, Post, Publication } from "../../packages/domain/src/api.ts"
import { HILL_CLIMB_PHOTOS } from "../fixtures.ts"
import { connectFake, expect, FAKE, fakeFor, freshUser, json, stateDir, test, tick } from "../support.ts"
import type { APIRequestContext, Browser, Page } from "../support.ts"

const NOW = Date.UTC(2031, 2, 12, 10, 0, 0)
const TODAY = "2031-03-12"
const TARGET_DAY = "2031-03-14"

/** A UTC time `days` from NOW's day (Wednesday 2031-03-12) at "HH:MM". The week runs from Monday (-2) to Sunday (+4). */
const at = (days: number, time: string) => Date.UTC(2031, 2, 12 + days, Number(time.slice(0, 2)), Number(time.slice(3)))

type Network = "x" | "bluesky" | "threads" | "instagram" | "mastodon"

interface Account {
  readonly handle: string
  readonly network: Network
  readonly displayName?: string
  readonly avatar?: boolean
  readonly rejection?: string
}

const VIEWPORTS = [
  { label: "1440", width: 1440, height: 900, phone: false, zoom: false },
  { label: "390", width: 390, height: 844, phone: true, zoom: false },
  { label: "320", width: 320, height: 700, phone: true, zoom: false },
  { label: "1440-zoom200", width: 1440, height: 900, phone: false, zoom: true },
] as const

const REJECTION = "Instagram rejected the media: the aspect ratio of image 1 (3:1) is outside the allowed range of 4:5 to 1.91:1. "
  + "Crop the image or choose another one, then try again. Request ID 9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f, trace "
  + "https://graph.example.com/v19.0/me/media_publish?creation_id=17841400000000000&access_token_fingerprint=redacted-placeholder-value-for-a-long-reason&debug=all "
  + "(code 36003, subcode 2207026). If this keeps happening, contact support with the request ID above."

const URL_TEXT = "Read the whole thread here https://example.com/workspaces/acme/projects/q3-launch/docs/9f8e7d6c5b4a?tab=comments&filter=unresolved&utm_source=newsletter&utm_campaign=q3-launch-announcement-final-v2 and tell us what you think"

const TEXTS = {
  url: URL_TEXT,
  zwj: "👩🏽‍💻 Priya shipped the calendar rewrite 🧑🏿‍🤝‍🧑🏻 with the whole team 🏳️‍🌈 and a very long celebratory sentence that keeps going for a while",
  emojiFirst: "🦊 Fox says: the Friday question box is open, ask us anything",
  arabic: "نور الهدى عبد الرحمن تعلن عن إطلاق الجدول الزمني الجديد للمنشورات، ويمكنكم الآن جدولة المنشورات على جميع الشبكات من مكان واحد. شكراً لكل من ساهم!",
  hebrew: "אנחנו שמחים להכריז על הלוח החדש לפרסומים מתוזמנים: תזמנו פוסטים לכל הרשתות ממקום אחד. תודה לכל מי שעזר! (בטא)",
  thai: "สวัสดีครับ ขอบคุณที่ติดตามเรา ผู้ที่ได้รับการเสนอชื่อเข้าชิงรางวัลนักการตลาดดิจิทัลยอดเยี่ยม ปีนี้เรามีการเปลี่ยนแปลงครั้งใหญ่ที่ต้องบอกให้ทราบ",
  vietnamese: "Đặng Thị Ngọc Hân: Những điều chúng tôi đã học được khi xây dựng lịch đăng bài mới ở Hà Nội — cảm ơn tất cả mọi người đã gửi phản hồi và báo lỗi cho chúng tôi!",
  cjk: "新機能のお知らせ：予約投稿がもっと見やすくなりました。王秀英さんをはじめ、チームの皆様のご協力に感謝いたします。ぜひ試してみてください。".repeat(3),
  german: "Benachrichtigungseinstellungen",
  html: "<script>alert(1)</script> &amp; **bold** <b>not bold</b> [link](https://example.com) #tag @mention",
  newlines: "Line one\n\n\n\nLine two after three blank lines\n   \nLine three\n",
  oneLetter: "x",
  blank: "",
  long2000: "We rebuilt the scheduler from the ground up this quarter, and I want to write down what we learned before the details fade. ".repeat(17),
} as const

const hundredK = () => "The quick brown fox jumps over the lazy dog, again and again. ".repeat(Math.ceil(100_000 / 60)).slice(0, 100_000)

const ALT_1000 = "A wide view of the coast at midday, with the tide out and a line of small boats pulled up on the shingle. ".repeat(10).slice(0, 1_000)

const GROUP_200 = "Aleksandra's launch week group for the northwind industries holdings regional marketing and communications teams, including every partner agency and freelancer ".repeat(2).slice(0, 200)

const KEY_200 = "Agent laptop: Aleksandra Wiśniewska-Kowalczyk's MacBook Pro 16-inch (work), used by the nightly content agent for northwind-industries-holdings".repeat(2).slice(0, 200)

const WEBHOOK_PATH_300 = `${"deliveries/".repeat(20)}north-wind`.slice(0, 300)

const MASTODON = "@aleksandra.wisniewska-kowalczyk@social.northwind-industries-holdings.example"

const WORST_ACCOUNTS: ReadonlyArray<Account> = [
  { handle: MASTODON, network: "mastodon", displayName: "Aleksandra Wiśniewska-Kowalczyk", avatar: true },
  { handle: "aleksandra-wisniewska-kowalczyk-northwind-industries.bsky.social", network: "bluesky", displayName: "Đặng Thị Ngọc Hân", avatar: true },
  { handle: "a", network: "x", displayName: "J", avatar: false },
  { handle: "dana", network: "threads", displayName: "🦊 Fox", avatar: true },
  { handle: "priya.makes.studio.official.account.worldwide", network: "instagram", displayName: "👩🏽‍💻 Priya", avatar: false, rejection: REJECTION },
  { handle: "nour_alhuda", network: "x", displayName: "نور الهدى عبد الرحمن", avatar: true },
  { handle: "wangxiuying", network: "threads", displayName: "王秀英", avatar: false },
  { handle: "somchai.bsky.social", network: "bluesky", displayName: "สมชาย ใจดี ผู้เชี่ยวชาญด้านการตลาดดิจิทัลและการจัดการเนื้อหาออนไลน์", avatar: true },
  { handle: "jordanmakes", network: "x", displayName: "Jordan Makes", avatar: true },
  { handle: "jordan.makes", network: "threads", displayName: "Jordan Makes", avatar: true },
  { handle: "no.display.name", network: "bluesky", displayName: "", avatar: false },
  { handle: "reconnect.me.please.with.a.long.handle", network: "x", displayName: "María José de la Cruz y Fernández de Córdoba y Salazar de la Vega", avatar: false },
]

const NETWORKS: ReadonlyArray<Network> = ["x", "bluesky", "threads", "instagram", "mastodon"]

const HUGE_ACCOUNTS: ReadonlyArray<Account> = Array.from({ length: 34 }, (_, i) => {
  const n = String(i + 1).padStart(2, "0")
  const network = NETWORKS[i % NETWORKS.length]!

  return { handle: network === "mastodon" ? `@studio${n}@mastodon.example` : `studio.account.${n}`, network, displayName: `Studio account ${n}`, avatar: i % 3 !== 0 }
})

/** Sets the profiles, connects the accounts, then gives each channel its network (the fake network publishes only while a channel is "fake"). */
const connect = async (api: APIRequestContext, accounts: ReadonlyArray<Account>) => {
  for (const a of accounts) {
    if (a.displayName === undefined) continue
    const persona = await api.post(`${FAKE()}/__persona`, { data: { handle: a.handle, displayName: a.displayName, avatar: a.avatar ?? false, rejection: a.rejection } })
    expect(persona.ok(), await persona.text()).toBe(true)
  }

  const ids = new Map<string, string>()

  for (const a of accounts) ids.set(a.handle, (await connectFake(api, a.handle)).id)

  return ids
}

const applyNetworks = (accounts: ReadonlyArray<Account>) => {
  for (const a of accounts) {
    execFileSync("bun", ["--no-env-file", "local-state.ts", "channel-network", a.handle, a.network], {
      cwd: `${import.meta.dirname}/..`,
      encoding: "utf8",
      env: { ...process.env, E2E_STATE_DIR: stateDir() },
    })
  }
}

interface PostSpec {
  readonly body: string
  readonly handles: ReadonlyArray<string>
  readonly due?: number
  readonly extra?: Partial<typeof CreatePostInput.Encoded>
}

const put = async (api: APIRequestContext, ids: ReadonlyMap<string, string>, { body, handles, due, extra }: PostSpec) => {
  const channelIds = handles.map((h) => ids.get(h)!)
  const schedule = due === undefined ? undefined : { channelIds, dueAt: due }
  const response = await api.post("/v1/posts", { data: { body, channelIds, schedule, ...extra } })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Post)
}

const bulk = async (api: APIRequestContext, posts: ReadonlyArray<typeof CreatePostInput.Encoded>) => {
  for (let i = 0; i < posts.length; i += 20) {
    const response = await api.post("/v1/posts/bulk", { data: { posts: posts.slice(i, i + 20) } })
    expect(response.ok(), await response.text()).toBe(true)
  }
}

const publishDue = (api: APIRequestContext) =>
  expect.poll(async () => {
    await tick(api, NOW)

    const open = await json(await api.get("/v1/publications?state=scheduled,claimed,publishing,processing&limit=200"), Schema.Array(Publication))

    return open.filter((p) => p.dueAt <= NOW).length
  }, { timeout: 240_000, intervals: [250] }).toBe(0)

const uploadPhoto = async (api: APIRequestContext) => {
  const response = await api.post("/v1/media", { data: HILL_CLIMB_PHOTOS.coast, headers: { "content-type": "image/jpeg" } })
  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Media)).id
}

const THREAD = Array.from({ length: 24 }, (_, i) => ({
  body: `Part ${i + 2}: ${i % 3 === 0 ? TEXTS.url : "and then the second thing we learned about running the scheduler without anyone watching it"}`,
  delayMinutes: i % 4 === 1 ? 90 : undefined,
  minLikes: i === 5 ? 1_000_000 : undefined,
}))

interface Seeded {
  /** The post the composer, the Post again dialog and the review page open. */
  readonly many: string
  readonly huge: string
  readonly published: string
  /** The public review link of the worst post (worst state only). */
  readonly reviewUrl?: string
  readonly handles: ReadonlyArray<string>
}

const makeKeysAndHooks = async (api: APIRequestContext, names: ReadonlyArray<string>, urls: ReadonlyArray<string>) => {
  for (const name of names) expect((await api.post("/v1/api-keys", { data: { name } })).ok()).toBe(true)

  for (const url of urls) {
    const response = await api.post("/v1/webhooks", { data: { url } })
    expect(response.ok(), await response.text()).toBe(true)
  }
}

const hookUrl = (path: string) => `${FAKE()}/__webhook/${path}`

const seedWorst = async (api: APIRequestContext): Promise<Seeded> => {
  const ids = await connect(api, WORST_ACCOUNTS)
  const handles = WORST_ACCOUNTS.map((a) => a.handle)
  const who = (i: number) => WORST_ACCOUNTS[i]!.handle
  const [mastodon, bsky, one, fox, priya, nour, wang, somchai, jordanX, jordanT, noName, reconnect] = [who(0), who(1), who(2), who(3), who(4), who(5), who(6), who(7), who(8), who(9), who(10), who(11)]

  // Past copies first: each copy is published or refused at NOW.
  await fakeFor(api, priya, { publish: "reject" })
  await fakeFor(api, wang, { publish: "reject" })
  const published = await put(api, ids, { body: "Published on eight accounts. Thanks for reading!", handles: [mastodon, bsky, one, fox, nour, somchai, jordanX, jordanT], due: at(-3, "10:00") })
  await put(api, ids, { body: TEXTS.url, handles: [mastodon], due: at(-2, "00:00") })
  await put(api, ids, { body: TEXTS.zwj, handles: [one, bsky], due: at(-2, "23:59") })
  await put(api, ids, { body: "Spring sale starts today, everything is 20% off", handles: [priya], due: at(-1, "16:00") })
  await put(api, ids, { body: TEXTS.cjk, handles: [wang, jordanT, fox], due: at(0, "08:30") })
  await put(api, ids, { body: "Six copies, two refused", handles: [mastodon, bsky, priya, wang, nour, one], due: at(0, "09:15") })
  await publishDue(api)
  await fakeFor(api, reconnect, { publish: "unauthorized" })
  await put(api, ids, { body: "This one finds the account signed out", handles: [reconnect], due: at(0, "09:30") })
  await publishDue(api)

  // From here each channel is held to its own network's limits (X 280, Bluesky 300), so what is still to come must fit them.
  applyNetworks(WORST_ACCOUNTS)
  const photo = await uploadPhoto(api)

  const many = await put(api, ids, {
    body: TEXTS.long2000.slice(0, 250),
    // Not Instagram: the shared photo is 3:1, which it refuses.
    handles: handles.slice(0, 11).filter((h) => h !== priya),
    due: at(1, "11:00"),
    extra: { thread: THREAD, media: [{ assetId: photo, alt: ALT_1000 }] },
  })

  // The text limit of the API is 100,000, but every network's own limit is far lower: only a draft with no recipient can hold it.
  const huge = await put(api, ids, { body: hundredK(), handles: [] })

  const slots: Array<[number, string, string, ReadonlyArray<string>]> = [
    [-2, "09:00", TEXTS.arabic, [nour]],
    [-1, "09:05", TEXTS.hebrew, [bsky]],
    [-1, "09:10", TEXTS.thai, [somchai]],
    [-1, "09:20", TEXTS.vietnamese, [bsky, fox]],
    [-1, "09:25", TEXTS.emojiFirst, [fox]],
    [1, "14:00", TEXTS.html, [one, jordanX]],
    [1, "16:00", TEXTS.german, [jordanT]],
    [2, "12:00", TEXTS.newlines, [mastodon, noName]],
    [3, "10:00", TEXTS.oneLetter, [one]],
    [3, "10:10", TEXTS.long2000.slice(0, 295), [bsky, mastodon]],
    [4, "07:00", TEXTS.cjk, [wang]],
  ]

  for (const [d, t, body, who] of slots) await put(api, ids, { body, handles: who, due: at(d, t) })

  // A dozen on one day, for the "+N" fold.
  for (let i = 0; i < 12; i++) await put(api, ids, { body: `Roundup number ${i + 1}, posted on the hour`, handles: [jordanX], due: at(3, `${String(13 + Math.floor(i / 3)).padStart(2, "0")}:${String((i % 3) * 15).padStart(2, "0")}`) })

  // Drafts: empty, blank, one letter, long.
  await put(api, ids, { body: TEXTS.blank, handles: [] })
  await put(api, ids, { body: "   ", handles: [] })
  await put(api, ids, { body: TEXTS.oneLetter, handles: [one] })
  await put(api, ids, { body: TEXTS.long2000, handles: [] })
  await put(api, ids, { body: TEXTS.url, handles: [fox, nour] })

  const review = await put(api, ids, { body: `${TEXTS.url}\n\n${TEXTS.arabic}`, handles: [mastodon, fox], extra: { needsApproval: true } })
  const link = await api.post(`/v1/posts/${review.id}/review-links`, { data: { needsApproval: true } })
  expect(link.ok(), await link.text()).toBe(true)
  const { url } = await json(link, Schema.Struct({ url: Schema.String }))

  for (const [name, members] of [
    [GROUP_200, handles],
    ["G", [one]],
    ["🦊 Fox crew", [fox, jordanX, jordanT]],
    ["نور", [nour]],
  ] as const) expect((await api.post("/v1/groups", { data: { name, publishTarget: true, channelIds: members.map((h) => ids.get(h)!) } })).ok()).toBe(true)

  await makeKeysAndHooks(api, [KEY_200, "k", "🦊 agent", "Agent laptop"], [hookUrl(WEBHOOK_PATH_300), hookUrl(`${"x".repeat(1900)}`), hookUrl("short")])

  return { many: many.id, huge: huge.id, published: published.id, reviewUrl: url, handles }
}

const seedOne = async (api: APIRequestContext): Promise<Seeded> => {
  const accounts: ReadonlyArray<Account> = [{ handle: "jordanmakes", network: "x", displayName: "Jordan Makes", avatar: true }]
  const ids = await connect(api, accounts)
  const handle = "jordanmakes"
  const published = await put(api, ids, { body: "Published once", handles: [handle], due: at(-1, "09:00") })
  await publishDue(api)
  await put(api, ids, { body: "One scheduled post", handles: [handle], due: at(0, "11:00") })
  const many = await put(api, ids, { body: "One draft", handles: [handle] })
  expect((await api.post("/v1/groups", { data: { name: "Just one", publishTarget: true, channelIds: [ids.get(handle)!] } })).ok()).toBe(true)
  await makeKeysAndHooks(api, ["Only key"], [hookUrl("one")])
  applyNetworks(accounts)

  return { many: many.id, huge: many.id, published: published.id, handles: [handle] }
}

const seedHuge = async (api: APIRequestContext): Promise<Seeded> => {
  const ids = await connect(api, HUGE_ACCOUNTS)
  const handles = HUGE_ACCOUNTS.map((a) => a.handle)
  const pick = (i: number, n: number) => Array.from({ length: n }, (_, k) => handles[(i + k * 7) % handles.length]!)

  const day = (days: number, count: number, offset = 0) => Array.from({ length: count }, (_, i) => {
    const who = pick(i + offset, 1 + (i % 3))
    const minutes = 6 * 60 + i * 15
    const channelIds: [string, ...Array<string>] = [ids.get(who[0]!)!, ...who.slice(1).map((h) => ids.get(h)!)]

    return { body: `Post ${i + 1} of ${count} on one day. ${i % 5 === 0 ? TEXTS.url : "Short and ordinary."}`, channelIds, schedule: { channelIds, dueAt: at(days, `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`) } }
  })

  await bulk(api, [...day(-2, 8), ...day(-1, 5, 3), ...day(0, 64), ...day(1, 12, 5), ...day(2, 20, 9), ...day(4, 3, 11)])
  const many = await put(api, ids, { body: TEXTS.long2000.slice(0, 500), handles, due: at(3, "12:00") })
  const published = await put(api, ids, { body: "Published on many accounts", handles: handles.slice(0, 20), due: at(-3, "10:00") })
  await publishDue(api)

  for (let i = 0; i < 12; i++) expect((await api.post("/v1/groups", { data: { name: `Region ${i + 1} accounts`, publishTarget: true, channelIds: handles.slice(0, i === 0 ? 34 : 2 + i).map((h) => ids.get(h)!) } })).ok()).toBe(true)

  await makeKeysAndHooks(api, Array.from({ length: 25 }, (_, i) => `Agent key ${i + 1}`), Array.from({ length: 5 }, (_, i) => hookUrl(i === 0 ? "z".repeat(2048 - hookUrl("").length) : `hook-${i}`)))
  applyNetworks(HUGE_ACCOUNTS)

  return { many: many.id, huge: many.id, published: published.id, handles }
}

const seedEmpty = async (): Promise<Seeded> => ({ many: "", huge: "", published: "", handles: [] })

const STATES = { empty: seedEmpty, one: seedOne, worst: seedWorst, huge: seedHuge } as const

type StateName = keyof typeof STATES

interface Audit {
  readonly documentWider: boolean
  readonly wider: ReadonlyArray<string>
  readonly pastEdge: ReadonlyArray<string>
  readonly clippedHeight: number
  /** The page's main column scrolls sideways: something in it is wider than the screen. */
  readonly mainWider: boolean
  /** Handles and other essential text that run past the card, row or dialog that holds them. */
  readonly spilled: ReadonlyArray<string>
  /** List rows drawn over the row before them. */
  readonly overlapped: ReadonlyArray<string>
}

/** What a shot looks like to the machine: boxes narrower than their text, elements past the right edge, and clamped text. Serialised into the page. */
const auditPage = (): Audit => {
  const label = (el: Element) => {
    const id = el.getAttribute("data-testid")
    const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40)

    return `${el.tagName.toLowerCase()}${id ? `[${id}]` : ""}${text ? ` "${text}"` : ""}`
  }

  // A row that scrolls sideways on purpose (the composer's version tabs) holds its items past the edge; the row itself must still end inside the screen.
  const inScrollingRow = (el: Element) => {
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      const overflow = getComputedStyle(parent).overflowX

      if (overflow === "auto" || overflow === "scroll") return parent.getBoundingClientRect().right <= innerWidth + 1
    }

    return false
  }

  const wider: Array<string> = []
  const pastEdge: Array<string> = []
  let clippedHeight = 0

  for (const el of document.body.querySelectorAll("*")) {
    if (!el.checkVisibility() || el.closest("svg")) continue
    const box = el.getBoundingClientRect()

    if (box.width < 2 || box.height < 2) continue
    const cs = getComputedStyle(el)
    const scrolls = cs.overflowX === "auto" || cs.overflowX === "scroll"

    if (!scrolls && cs.textOverflow !== "ellipsis" && el.clientWidth > 1 && el.scrollWidth - el.clientWidth > 1 && wider.length < 25) wider.push(`${label(el)} ${el.scrollWidth}>${el.clientWidth}`)

    if (box.right > innerWidth + 1 && !inScrollingRow(el) && !el.closest("[aria-hidden=true], [data-state=closed]") && pastEdge.length < 25) pastEdge.push(`${label(el)} right=${Math.round(box.right)}`)

    if (cs.overflowY !== "visible" && el.scrollHeight - el.clientHeight > 1 && !scrolls) clippedHeight++
  }

  const spilled: Array<string> = []

  for (const el of document.querySelectorAll("[data-essential]")) {
    const holder = el.parentElement?.closest("li, [data-testid=calendar-post], dialog, [role=dialog], [role=alertdialog]")

    if (!holder || !el.checkVisibility() || holder.closest("[aria-hidden=true], [data-state=closed]")) continue
    const [inner, outer] = [el.getBoundingClientRect(), holder.getBoundingClientRect()]

    if (inner.width > 0 && inner.right > outer.right + 1 && spilled.length < 25) spilled.push(`${label(el)} right=${Math.round(inner.right)}>${Math.round(outer.right)}`)
  }

  const overlapped: Array<string> = []

  for (const list of document.querySelectorAll("ul")) {
    const rows = [...list.children].filter((row) => row.checkVisibility())

    for (let i = 1; i < rows.length; i++) {
      const [above, below] = [rows[i - 1]!.getBoundingClientRect(), rows[i]!.getBoundingClientRect()]

      // Rows side by side (a wrapping list) share a top; only a row under another can be drawn over it.
      const stacked = below.left < above.right - 1 && above.left < below.right - 1 && below.top > above.top + 1

      if (stacked && below.top < above.bottom - 1 && below.height > 2 && overlapped.length < 25) overlapped.push(`${label(rows[i]!)} top=${Math.round(below.top)}<${Math.round(above.bottom)}`)
    }
  }

  // A button of fixed height whose words wrap past it print over what is below.
  for (const el of document.querySelectorAll("button")) {
    if (el.checkVisibility() && getComputedStyle(el).overflowY === "visible" && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1 && overlapped.length < 25) overlapped.push(`${label(el)} text ${el.scrollHeight}>${el.clientHeight}`)
  }

  const main = document.querySelector("main")

  return { documentWider: document.documentElement.scrollWidth > innerWidth, wider, pastEdge, clippedHeight, mainWider: main !== null && main.scrollWidth > innerWidth + 1, spilled, overlapped }
}

/** The page is in: fonts and drawn images loaded. */
const loaded = (page: Page) =>
  page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.images].flatMap((img) => {
      if (!img.checkVisibility() || img.complete) return []
      img.loading = "eager"

      return [new Promise((resolve) => { img.onload = img.onerror = resolve })]
    }))
  })

const run = async (browser: Browser, baseURL: string, state: StateName) => {
  test.setTimeout(900_000)
  const { context: owner, request, page: first } = await freshUser(browser, baseURL)
  await first.close()
  const seeded = await STATES[state](request)
  const session = await owner.storageState()
  await owner.close()

  const audits: Array<{ shot: string } & Audit & { errors: ReadonlyArray<string> }> = []
  const notes: Array<string> = []
  /** Regressions the audit measured; any one fails the run. */
  const broken: Array<string> = []

  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({
      baseURL,
      storageState: session,
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 1,
      timezoneId: "UTC",
      locale: "en-US",
      reducedMotion: "reduce",
      hasTouch: vp.phone,
      isMobile: vp.phone,
      extraHTTPHeaders: { "cf-connecting-ip": `192.0.2.${100 + Math.floor(Math.random() * 150)}` },
    })

    await context.addInitScript(() => {
      localStorage.setItem("j-post.drag-hint-seen", "1")
      localStorage.setItem("j-post.drafts-rail", "1")
    })

    context.setDefaultTimeout(8_000)
    await context.clock.setFixedTime(NOW)
    const page = await context.newPage()
    const errors: Array<string> = []
    page.on("pageerror", (e) => errors.push(e.message))

    const open = async (path: string, ready?: string) => {
      await page.goto(path)

      if (ready) await page.locator(ready).first().waitFor({ timeout: 20_000 }).catch(() => notes.push(`${vp.label} ${path}: ${ready} never showed`))
      else await page.waitForLoadState("networkidle").catch(() => {})

      if (vp.zoom) await page.addStyleTag({ content: "html{font-size:200%}" })
      await loaded(page)
    }

    const shot = async (surface: string, full = true) => {
      const name = `${surface}-${state}-${vp.label}`
      const height = await page.evaluate(() => document.documentElement.scrollHeight)
      const clip = full ? { x: 0, y: 0, width: vp.width, height: Math.min(height, 6_000) } : undefined
      await page.screenshot({ path: test.info().outputPath(`${name}.png`), animations: "disabled", caret: "hide", fullPage: full, clip })
      const audit = await page.evaluate(auditPage)
      audits.push({ shot: name, ...audit, errors: errors.splice(0) })

      if (audit.mainWider) broken.push(`${name}: main is wider than the screen`)

      if (audit.wider.some((w) => w.startsWith("main "))) broken.push(`${name}: main scrolls sideways: ${audit.wider.filter((w) => w.startsWith("main ")).join("; ")}`)

      if (audit.overlapped.length > 0) broken.push(`${name}: rows overlap: ${audit.overlapped.join("; ")}`)

      if (audit.spilled.length > 0) broken.push(`${name}: text runs past its box: ${audit.spilled.join("; ")}`)

      // A handle that cannot break pushes its calendar column or card wider than the day it sits in.
      if (audit.wider.some((w) => /^\w+\[calendar-(column|post)\]/.test(w))) broken.push(`${name}: a calendar card is wider than its column: ${audit.wider.filter((w) => /^\w+\[calendar-(column|post)\]/.test(w)).join("; ")}`)

      if (audit.pastEdge.length > 0 && !vp.zoom) broken.push(`${name}: past the right edge: ${audit.pastEdge.join("; ")}`)
    }

    const attempt = async (label: string, step: () => Promise<void>) => {
      try {
        await step()
      } catch (cause) {
        notes.push(`${vp.label} ${label}: ${String(cause).split("\n")[0]}`)
      }
    }

    await attempt("calendar-month", async () => {
      await open(`/calendar?at=${TODAY}`, "[data-testid=calendar-month], [data-testid=calendar-list]")
      await shot("calendar-month")
    })

    await attempt("calendar-week", async () => {
      await open(`/calendar/week?at=${TODAY}`, "[data-testid=calendar-week], [data-testid=calendar-list]")
      await shot("calendar-week", false)
      await page.getByTestId("calendar-lane-more").first().click({ timeout: 3_000 })
      await shot("calendar-week-more-open", false)
    })

    await attempt("agenda", async () => {
      await open("/agenda", "[data-testid=agenda-row], [data-testid=draft], [data-testid=publication]")
      await shot("agenda")
    })

    await attempt("agenda-delete-dialog", async () => {
      await open("/agenda", "[data-testid=draft]")

      // A blank draft and a whitespace-only one read the same.
      if (state === "worst" && !vp.phone) {
        const blank = await page.getByTestId("draft").filter({ hasText: /^\s*No text\s*Saved/ }).count()

        if (blank !== 2) broken.push(`${vp.label}: ${blank} drafts read "No text", expected the blank and the whitespace-only one`)
      }

      await page.getByTestId("draft").first().getByRole("button", { name: /^Actions for draft/ }).click()
      await page.getByRole("menuitem", { name: "Delete" }).click()
      const confirm = page.locator("dialog[open], [role=dialog], [role=alertdialog]").first()
      await confirm.waitFor({ timeout: 5_000 }).catch(() => notes.push(`${vp.label} delete: no dialog opened after Delete`))
      const named = (await page.getByRole("alertdialog").getByTestId("delete-post-name").textContent({ timeout: 3_000 }).catch(() => null))?.trim() ?? ""

      if (named === "" || named.length > 61) broken.push(`${vp.label}: the delete dialog names the post as "${named}"`)
      await shot("delete-dialog", false)
    })

    await attempt("history", async () => {
      await open("/history", "[data-testid=publication]")
      await shot("history")

      // With nothing delivered there is nothing to count by account: no empty card.
      if (state === "empty" && (await page.getByTestId("history-accounts").count()) > 0) broken.push(`${vp.label}: "Deliveries by account" is drawn with no deliveries`)
      await page.getByRole("searchbox").or(page.getByPlaceholder(/search/i)).first().fill("https://example.com")
      await shot("history-search", false)
    })

    await attempt("accounts", async () => {
      await open("/accounts", "[data-testid=channel], [data-testid=addable]")
      await shot("accounts")

      // Each Connect button is whole, inside its row, and says its network.
      const cut = await page.getByTestId("addable").evaluateAll((rows) => rows.flatMap((row) => {
        const button = row.querySelector("button")

        if (!button) return []
        const [inner, outer] = [button.getBoundingClientRect(), row.getBoundingClientRect()]

        return button.scrollWidth > button.clientWidth + 1 || inner.right > outer.right + 1 || !/^Connect \S/.test(button.textContent ?? "") ? [row.textContent ?? ""] : []
      }))

      if (cut.length > 0) broken.push(`${vp.label}: Connect buttons cut or unnamed: ${cut.join("; ")}`)
    })

    for (const [section, label] of [["", "settings-account"], ["security", "settings-security"], ["publishing", "settings-publishing"], ["billing", "settings-billing"], ["developer", "settings-developer"]] as const) {
      await attempt(label, async () => {
        await open(section ? `/settings?section=${section}` : "/settings", "h1")
        await shot(label)

        // A webhook address is shown short, with the whole one in its title.
        if (section === "developer") {
          const long = await page.getByTestId("webhook-url").evaluateAll((els) => els.filter((el) => (el.textContent ?? "").length > 61 || (el.getAttribute("title") ?? "").length < (el.textContent ?? "").length - 1).map((el) => (el.textContent ?? "").slice(0, 40)))

          if (long.length > 0) broken.push(`${vp.label}: webhook addresses shown past 60 characters: ${long.join("; ")}`)
        }
      })
    }

    await attempt("compose-new", async () => {
      await open("/compose", "[data-composer]")
      await shot("compose-new", false)
      const text = page.locator("[data-composer]").getByLabel("Text", { exact: true })
      await text.fill(`${TEXTS.url}\n\n${TEXTS.long2000.slice(0, 600)}`)
      await page.getByRole("button", { name: "Save draft", exact: true }).last().dispatchEvent("click")
      await page.locator("[data-slot=toast-title]").waitFor({ timeout: 5_000 })
      await shot("toast-draft-saved", false)
    })

    if (seeded.many) {
      await attempt("compose-many", async () => {
        await open(`/posts/${seeded.many}`, "[data-composer]")
        await shot("compose-many-recipients")
      })

      await attempt("compose-100k", async () => {
        await open(`/posts/${seeded.huge}`, "[data-composer]")
        await shot("compose-100k-chars", false)
      })
    }

    await attempt("palette", async () => {
      await open("/agenda")

      if (vp.phone) await page.getByRole("button", { name: "Search" }).click()
      else await page.keyboard.press("Control+k")
      const search = page.getByRole("combobox", { name: /Search commands/ }).or(page.getByLabel("Search commands, posts and accounts"))
      await search.fill("e")
      await page.getByRole("listbox", { name: "Results" }).waitFor({ timeout: 5_000 })
      await shot("palette-many-results", false)
      await search.fill("https://example.com")

      // A URL typed in full finds the posts that hold it, and "No matches" never shows while the search is still out.
      if (state === "worst" || state === "huge") {
        if ((await page.getByText("No matches").count()) > 0) broken.push(`${vp.label}: the palette said "No matches" before its search answered`)

        const found = await page.getByRole("option").filter({ hasText: "Read the whole thread" }).or(page.getByRole("option").filter({ hasText: "on one day" })).first().waitFor({ timeout: 5_000 }).then(() => true, () => false)

        if (!found) broken.push(`${vp.label}: the palette found no post for a URL that 12 posts hold`)
      }

      await shot("palette-url-results", false)
      await page.keyboard.press("Escape")
    })

    await attempt("sidebar", async () => {
      await open("/agenda", "h1")

      if (vp.phone) {
        await page.getByRole("button", { name: "Menu" }).click()
        await page.getByTestId("sidebar-connect").or(page.getByTestId("sidebar-account").first()).first().waitFor({ timeout: 5_000 }).catch(() => {})
        await shot("sidebar-open", false)
        await page.getByRole("button", { name: "Account menu" }).click()
        await shot("sidebar-account-menu", false)

        return
      }

      await shot("sidebar-expanded", false)
      await page.getByRole("button", { name: "Account menu" }).click()
      await shot("sidebar-account-menu", false)
      await page.keyboard.press("Escape")
      await page.getByRole("button", { name: "Toggle sidebar" }).click()
      await page.getByRole("button", { name: "Account menu" }).waitFor()
      await shot("sidebar-rail", false)
    })

    if (seeded.published && state !== "empty" && !vp.phone) {
      await attempt("post-again-dialog", async () => {
        await open(`/calendar?at=${TODAY}`, "[data-testid=calendar-month]")
        const card = page.locator(`[data-testid=calendar-post][data-post="${seeded.published}"]`).first()
        const target = page.locator(`[data-testid=calendar-day][data-date="${TARGET_DAY}"]`)
        const to = (await target.boundingBox())!
        await card.hover()
        await page.mouse.down()
        await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 })
        await page.mouse.move(to.x + to.width / 2 + 1, to.y + to.height / 2, { steps: 2 })
        await page.mouse.up()
        await page.getByRole("dialog", { name: "Post again" }).waitFor({ timeout: 5_000 })
        await shot("post-again-dialog", false)
      })
    }

    if (seeded.reviewUrl) {
      const reviewUrl = seeded.reviewUrl

      await attempt("review-page", async () => {
        const guest = await browser.newContext({ baseURL, viewport: { width: vp.width, height: vp.height }, hasTouch: vp.phone, isMobile: vp.phone, timezoneId: "UTC", locale: "en-US" })
        const guestPage = await guest.newPage()
        await guestPage.goto(new URL(reviewUrl).pathname)
        await guestPage.getByRole("heading", { name: "Review this post" }).waitFor({ timeout: 10_000 })

        if (vp.zoom) await guestPage.addStyleTag({ content: "html{font-size:200%}" })
        const height = await guestPage.evaluate(() => document.documentElement.scrollHeight)
        await guestPage.screenshot({ path: test.info().outputPath(`review-page-${state}-${vp.label}.png`), fullPage: true, clip: { x: 0, y: 0, width: vp.width, height: Math.min(height, 6_000) } })
        await guest.close()
      })
    }

    await context.close()
  }

  await writeFile(test.info().outputPath(`audit-${state}.json`), JSON.stringify(audits, null, 2))
  await writeFile(test.info().outputPath(`notes-${state}.json`), JSON.stringify(notes, null, 2))
  console.log(`break-ui ${state}: shots in ${test.info().outputDir}; ${notes.length} soft misses`)
  expect(audits.flatMap((a) => a.errors), "page errors").toEqual([])
  expect(broken, "measured regressions").toEqual([])
}

for (const state of ["empty", "one", "worst", "huge"] as const) {
  test(`break UI: ${state} data on every screen at every width`, async ({ browser, baseURL }) => {
    await run(browser, baseURL!, state)
  })
}
