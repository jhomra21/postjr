/** Sample content for the redesign mockups: the owner's accounts and a November 2026 schedule. */

export type Network = "bluesky" | "mastodon" | "tiktok" | "threads" | "x"

export type AccountStatus = "active" | "needs_reconnect" | "not_connected"

export type State = "scheduled" | "processing" | "published" | "failed"

export interface Account {
  id: string
  network: Network
  handle: string
  status: AccountStatus
  group: "Personal" | "Video" | "Brand"
}

export interface Copy {
  account: string
  state: State
  /** Set when this copy goes out at a different time than the post. */
  at?: Date
  error?: string
}

export interface Post {
  id: string
  title: string
  /** Short form for a month cell. */
  short: string
  kind: "text" | "video" | "thread"
  at: Date
  copies: Array<Copy>
}

export const NETWORK_LABEL: Record<Network, string> = { bluesky: "Bluesky", mastodon: "Mastodon", tiktok: "TikTok", threads: "Threads", x: "X" }

/** Identity colour per network for small dots. Dark greys for the black-logo networks so they still read apart from a status. */
export const NETWORK_COLOR: Record<Network, string> = { bluesky: "#1185fe", mastodon: "#6364ff", tiktok: "#2a2a2a", threads: "#6b6b6b", x: "#8a8a8a" }
export const NETWORK_GLYPH: Record<Network, string> = { bluesky: "B", mastodon: "M", tiktok: "T", threads: "Th", x: "X" }

export const accounts: Array<Account> = [
  { id: "bsky", network: "bluesky", handle: "jhomra21.bsky.social", status: "active", group: "Personal" },
  { id: "masto", network: "mastodon", handle: "@jhomra21@mastodon.social", status: "active", group: "Personal" },
  { id: "tt1", network: "tiktok", handle: "@jhonra121", status: "active", group: "Video" },
  { id: "tt2", network: "tiktok", handle: "@jess.icaa18", status: "needs_reconnect", group: "Video" },
  { id: "threads", network: "threads", handle: "@ferrydeck", status: "not_connected", group: "Brand" },
  { id: "x", network: "x", handle: "@ferrydeck", status: "not_connected", group: "Brand" },
]

export const accountById = new Map(accounts.map((a) => [a.id, a]))

export const account = (id: string): Account => {
  const found = accountById.get(id)

  if (!found) throw new Error(`No account ${id}`)

  return found
}

/** The mockups are frozen at this moment: Saturday 7 November 2026, 11:40. */
export const NOW = new Date(2026, 10, 7, 11, 40)

const d = (day: number, hour: number, minute = 0, month = 10) => new Date(2026, month, day, hour, minute)
const to = (state: State, ...ids: Array<string>): Array<Copy> => ids.map((account) => ({ account, state }))

export const posts: Array<Post> = [
  { id: "p01", title: "Monday plan: three videos this week, one launch note", short: "Monday plan", kind: "text", at: d(2, 8, 30), copies: to("published", "masto") },
  { id: "p02", title: "Bluesky app passwords, and why Ferrydeck never asks for your main one", short: "App passwords, explained", kind: "text", at: d(3, 9), copies: to("published", "bsky", "masto") },
  { id: "p03", title: "Poll: which network needs better alt text tools?", short: "Poll: alt text", kind: "text", at: d(4, 13), copies: to("published", "bsky", "masto") },
  { id: "p04", title: "Clip: compose a post in 20 seconds", short: "Clip: compose in 20 s", kind: "video", at: d(5, 10), copies: to("published", "tt1", "tt2") },
  { id: "p05", title: "Shipped this week, no. 3", short: "Shipped this week, no. 3", kind: "thread", at: d(6, 16), copies: to("published", "bsky", "masto") },
  {
    id: "p06",
    title: "Timelapse: the 7:10 ferry leaving Southworth",
    short: "Timelapse: the 7:10 ferry",
    kind: "video",
    at: d(7, 11),
    copies: [
      { account: "masto", state: "published" },
      { account: "bsky", state: "scheduled", at: d(7, 17) },
      { account: "tt1", state: "processing" },
      { account: "tt2", state: "failed", error: "TikTok sign-in expired" },
    ],
  },
  { id: "p07", title: "Weekend reel: three ferries, one frame", short: "Weekend reel", kind: "video", at: d(8, 18), copies: to("scheduled", "tt1", "tt2") },
  { id: "p08", title: "Ferrydeck 0.4 is out: one post, every account, per-account edits", short: "Ferrydeck 0.4 is out", kind: "text", at: d(9, 9, 30), copies: to("scheduled", "bsky", "masto") },
  { id: "p09", title: "Walkthrough: editing the text per account", short: "Walkthrough: per-account text", kind: "text", at: d(11, 12), copies: to("scheduled", "bsky", "masto") },
  { id: "p10", title: "Shipped this week, no. 4", short: "Shipped this week, no. 4", kind: "thread", at: d(13, 16), copies: to("scheduled", "bsky", "masto") },
  { id: "p11", title: "Office hours Thursday at 18:00, bring your scheduling questions", short: "Office hours Thursday", kind: "text", at: d(17, 9), copies: to("scheduled", "masto", "bsky") },
  { id: "p12", title: "Clip: drag a post to reschedule it", short: "Clip: drag to reschedule", kind: "video", at: d(18, 19), copies: to("scheduled", "tt1", "tt2") },
  { id: "p13", title: "Shipped this week, no. 5", short: "Shipped this week, no. 5", kind: "thread", at: d(20, 16), copies: to("scheduled", "bsky", "masto") },
  { id: "p14", title: "Threads and X land when Meta and X approve the app", short: "Threads and X status", kind: "text", at: d(24, 9), copies: to("scheduled", "bsky") },
  { id: "p15", title: "Shipped this week, no. 6", short: "Shipped this week, no. 6", kind: "thread", at: d(27, 16), copies: to("scheduled", "bsky", "masto") },
  { id: "p16", title: "December roadmap", short: "December roadmap", kind: "text", at: d(1, 9, 30, 11), copies: to("scheduled", "bsky", "masto") },
]

export const postById = (id: string): Post => {
  const found = posts.find((p) => p.id === id)

  if (!found) throw new Error(`No post ${id}`)

  return found
}

const RANK: Record<State, number> = { failed: 0, processing: 1, scheduled: 2, published: 3 }

/** The state a post reads as from a distance: a failure first, then work in flight, then what is still to come. */
export const worstState = (post: Post): State => [...post.copies].sort((a, b) => RANK[a.state] - RANK[b.state])[0]!.state

export const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
export const postsOn = (day: Date) => posts.filter((p) => sameDay(p.at, day)).sort((a, b) => a.at.getTime() - b.at.getTime())

const pad = (n: number) => String(n).padStart(2, "0")
export const hm = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
export const weekdayName = (date: Date) => WEEKDAYS[date.getDay()]!
export const weekdayShort = (date: Date) => weekdayName(date).slice(0, 3)
export const monthName = (date: Date) => MONTHS[date.getMonth()]!
export const monthShort = (date: Date) => monthName(date).slice(0, 3)

/** "Sat 7 Nov", or "Today" / "Tomorrow" relative to NOW. */
export const dayLabel = (date: Date) => {
  const tomorrow = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + 1)

  if (sameDay(date, NOW)) return "Today"

  if (sameDay(date, tomorrow)) return "Tomorrow"

  return `${weekdayShort(date)} ${date.getDate()} ${monthShort(date)}`
}

/** Days shown in a Sunday-first month grid for November 2026: 1 Nov through 5 Dec, five rows. */
export const monthCells = (): Array<Date> => {
  const first = new Date(2026, 10, 1)
  const start = new Date(first.getFullYear(), first.getMonth(), first.getDate() - first.getDay())

  return Array.from({ length: 35 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i))
}

export const weekCells = (): Array<Date> => monthCells().slice(0, 7)

/** Facts the title rows quote, computed from the rows so copies of the same fact cannot disagree. */
export const monthFacts = () => {
  const inMonth = posts.filter((p) => p.at.getMonth() === 10)
  const copies = inMonth.flatMap((p) => p.copies)

  return {
    posts: inMonth.length,
    copies: copies.length,
    failed: copies.filter((c) => c.state === "failed").length,
    processing: copies.filter((c) => c.state === "processing").length,
    published: copies.filter((c) => c.state === "published").length,
  }
}
