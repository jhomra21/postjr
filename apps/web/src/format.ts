import type { BillingStatus, Health, Me, Post, Publication } from "@postjr/domain/api"
import { TRIAL_UNREAD_NETWORKS } from "@postjr/domain/billing"
import { ANALYTICS, gateWords, META_NETWORKS, type Network } from "@postjr/domain/networks"
import type { BadgeVariant } from "./ui/badge.tsx"

// Every clock time on screen is 24-hour, "09:55" or "13:38": `time` and `dateTime` share the hour cycle so a row never mixes the two styles.
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", hourCycle: "h23" })
const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
const dateTimeThisYear = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" })
const monthYear = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" })
const dayMonth = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" })
const dayMonthLong = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" })
const monthYearShort = new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric" })

/** "Mar 12, 08:00" in the current year, "Mar 12, 2031, 08:00" in any other: the year is said only when it is not the one the reader is in. */
export const formatDateTime = (ms: number) => (new Date(ms).getFullYear() === new Date().getFullYear() ? dateTimeThisYear : dateTime).format(ms)

/** "09:30", 24-hour. */
export const formatTime = (ms: number) => time.format(ms)
export const formatWeekday = (date: Date) => weekday.format(date)
export const formatMonth = (date: Date) => monthYear.format(date)

/** "Nov 2026": the month for a title that has a phone's width. */
export const formatMonthShort = (date: Date) => monthYearShort.format(date)

/** "7 Nov". */
export const formatDayMonth = (date: Date) => dayMonth.format(date)

const dayHeading = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" })

const dayShort = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" })

/** "Thu, Mar 19": a date with no time, for a plan's dates. */
export const formatDayShort = (ms: number) => dayShort.format(ms)

/** "Wednesday, Mar 12": a day named in full, for a list's heading. */
export const formatDayHeading = (date: Date) => dayHeading.format(date)

/** How long ago, in the largest whole unit: "just now", "5 min ago", "2 h ago", "2 d ago"; past 30 days the date. */
export const formatAgo = (ms: number, now = Date.now()) => {
  const minutes = Math.floor((now - ms) / 60_000)

  if (minutes < 1) return "just now"

  if (minutes < 60) return `${minutes} min ago`

  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h ago`

  if (minutes < 60 * 24 * 30) return `${Math.floor(minutes / (60 * 24))} d ago`

  return formatDateTime(ms)
}

/** A wait in plain words: "a minute", "12 minutes", "1 hour". */
export const formatWait = (seconds: number) => {
  const minutes = Math.ceil(seconds / 60)

  if (minutes <= 1) return "a minute"

  if (minutes < 60) return `${minutes} minutes`
  const hours = Math.ceil(minutes / 60)

  return `${hours} ${hours === 1 ? "hour" : "hours"}`
}

const compact = new Intl.NumberFormat(undefined, { notation: "compact" })

/** A count that may be large: "842", "1.2K", "3.4M". */
export const formatCount = (n: number) => compact.format(n)

const signed = new Intl.NumberFormat(undefined, { signDisplay: "exceptZero" })

/**
 * An account's followers from its daily points, oldest first: "1,204 followers · +12 in 7 days". The change is from the first point to the
 * last and names the days between them, so a series that only began two days ago says "in 2 days". Null when there is no point.
 */
export const followersText = (points: ReadonlyArray<{ readonly day: string; readonly followers: number }>) => {
  const first = points[0]
  const last = points.at(-1)

  if (!first || !last) return null
  const now = `${last.followers.toLocaleString()} ${last.followers === 1 ? "follower" : "followers"}`
  const days = Math.round((Date.parse(last.day) - Date.parse(first.day)) / 86_400_000)

  return days < 1 ? now : `${now} · ${last.followers === first.followers ? "no change" : signed.format(last.followers - first.followers)} in ${days} ${days === 1 ? "day" : "days"}`
}

/** The periods the Analytics page offers, in days. */
export const ANALYTICS_PERIODS = [7, 30, 90] as const

/** The period a `?days=` names; anything else is the middle one. */
export const readDays = (value: string | ReadonlyArray<string> | undefined) => ANALYTICS_PERIODS.find((days) => String(days) === value) ?? 30

/** "Mar 10 – 16" inside a month, "Mar 30 – Apr 5" across two; the order of day and month follows the locale. */
/** The week title on a wide screen spells the month out, as the month title does ("November 23 – 29"). */
export const formatDayRange = (first: Date, last: Date) => dayMonthLong.formatRange(first, last)

/** Like `formatDayRange`, but a range over a new year keeps its days alone ("Dec 28 – Jan 3"), so it fits a phone's title. */
export const formatDayRangeShort = (first: Date, last: Date) => (first.getFullYear() === last.getFullYear() ? dayMonth.formatRange(first, last) : `${dayMonth.format(first)} – ${dayMonth.format(last)}`)

const twoDigits = (n: number) => String(n).padStart(2, "0")

/** The zone every time on screen is in, with its offset now: "America/New_York · UTC−04:00". UTC is just "UTC". */
export const zoneLabel = (at = new Date()) => {
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
  const offset = -at.getTimezoneOffset()

  if (timeZone === "UTC" && offset === 0) return "UTC"

  return `${timeZone} · UTC${offset < 0 ? "−" : "+"}${twoDigits(Math.floor(Math.abs(offset) / 60))}:${twoDigits(Math.abs(offset) % 60)}`
}

/** A short header fact for the local zone: "Chicago time", "Buenos Aires time", or "UTC". */
export const zoneShortLabel = (timeZone: string) => {
  const city = timeZone.split("/").at(-1)?.replaceAll("_", " ")

  return timeZone === "UTC" || !city ? "UTC" : `${city} time`
}

/** "UTC", or the offset ("UTC−04:00") where the zone has a long name. */
export const zoneName = () => zoneLabel().split(" · ").pop()

/** Local calendar day, for grouping the agenda. */
export const dayKey = (ms: number) => {
  const d = new Date(ms)

  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

export const startOfDay = (ms: number) => {
  const d = new Date(ms)

  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

export const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
export const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/** Weeks start on Monday (the owner's call). */
export const startOfWeek = (date: Date) => addDays(date, -((date.getDay() + 6) % 7))
export const isWeekend = (date: Date) => date.getDay() === 0 || date.getDay() === 6

/** The ISO 8601 week number: weeks start Monday, and week 1 holds the year's first Thursday. */
export const isoWeek = (date: Date) => {
  // In UTC, so a clock change between January and the date cannot shorten a day and drop the count by one.
  const thursday = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate() + 3 - ((date.getDay() + 6) % 7)))

  return 1 + Math.floor((thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / 86_400_000 / 7)
}

/** The days of a Monday-first grid covering the month, in whole weeks. */
export const monthCells = (month: Date) => {
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0)
  const start = startOfWeek(first)
  const days = Math.round((addDays(startOfWeek(last), 7).getTime() - start.getTime()) / 86_400_000)

  return Array.from({ length: days }, (_, i) => addDays(start, i))
}

export const isoDay = (day: Date) => `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`

/** A local midnight from "YYYY-MM-DD"; anything else (a hand-edited address) is no day. */
export const parseDay = (text: string | undefined) => {
  const [, y, m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? "") ?? []
  const day = y ? new Date(Number(y), Number(m) - 1, Number(d)) : undefined

  return day && isoDay(day) === text ? day : undefined
}

/** The calendar's view from its route param: anything but "week" is the month. */
export const calendarView = (param: string | undefined) => (param === "week" ? "week" : "month")

/** The days a calendar view draws around `anchor`. */
export const calendarCells = (view: "month" | "week", anchor: Date) => (view === "month" ? monthCells(anchor) : Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(anchor), i)))

/** The anchor day of the `?at=` search param; none is today. */
export const calendarAnchor = (at: string | undefined) => parseDay(at) ?? startOfDay(Date.now())

/** [from, to) in ms of the days the calendar draws for a route's view param and `?at=`. */
export const calendarRange = (view: string | undefined, at: string | undefined) => {
  const cells = calendarCells(calendarView(view), calendarAnchor(at))

  return [cells[0]!.getTime(), addDays(cells.at(-1)!, 1).getTime()] as const
}

/** "Today", "Tomorrow", or "Sat 7 Nov". */
export const dayLabel = (date: Date, now: Date) =>
  sameDay(date, now) ? "Today" : sameDay(date, addDays(now, 1)) ? "Tomorrow" : `${formatWeekday(date)} ${formatDayMonth(date)}`

/** A departure's time with its day: "17:00 tomorrow", "09:30 Sat 7 Nov". */
export const formatDeparture = (dueAt: number, now: Date) => {
  const label = dayLabel(startOfDay(dueAt), now)

  return `${formatTime(dueAt)} ${label === "Today" || label === "Tomorrow" ? label.toLowerCase() : label}`
}

/** `<input type="datetime-local">` value for a UTC time, in the browser's zone. */
export const toLocalInput = (ms: number) => {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000)

  return d.toISOString().slice(0, 16)
}

export const NETWORK_LABELS: Record<Network, string> = {
  fake: "Test network",
  bluesky: "Bluesky",
  mastodon: "Mastodon",
  threads: "Threads",
  instagram: "Instagram",
  tiktok: "TikTok",
  x: "X",
  linkedin: "LinkedIn",
  youtube: "YouTube Shorts",
  discord: "Discord",
  telegram: "Telegram",
  pinterest: "Pinterest",
  slack: "Slack",
}

/** A network's name where a long one would not fit beside a button ("Connect YouTube"). Every other network is short enough as it is. */
export const networkShortLabel = (network: Network) => (network === "youtube" ? "YouTube" : NETWORK_LABELS[network])

/** Logo colour per network, each at 3:1 or better on cream; ink for the black-logo networks. */
export const NETWORK_COLORS: Record<Network, string> = {
  fake: "#2f7772",
  bluesky: "#0b78e6",
  mastodon: "#5a5bf0",
  threads: "#1f2a37",
  instagram: "#c2255c",
  tiktok: "#1f2a37",
  x: "#1f2a37",
  linkedin: "#0a66c2",
  // YouTube's own red (youtube.com/yt/brand/color); its icon is drawn in it unchanged.
  youtube: "#ff0000",
  discord: "#5865f2",
  telegram: "#1b7fb0",
  pinterest: "#e60023",
  slack: "#4a154b",
}

/** The networks that need the owner's developer app, most used first. */
const KEYED_NETWORKS = ["threads", "instagram", "tiktok", "x", "linkedin", "youtube", "discord", "telegram", "pinterest", "slack"] as const

/** Networks this instance can connect for this workspace, most used first. */
export const offeredNetworks = (health: Pick<typeof Health.Type, "networks" | "testNetwork">, me: Pick<Me, "inReview">): ReadonlyArray<Network> => [
  "bluesky",
  "mastodon",
  ...KEYED_NETWORKS.filter((n) => health.networks[n] && !me.inReview.includes(n)),
  ...(health.testNetwork ? (["fake"] as const) : []),
]

/** Networks shown as "Coming soon": Meta's until the instance says they are live, and the ones this workspace may not connect while the network reviews the app. */
export const comingSoonNetworks = (health: Pick<typeof Health.Type, "metaLive" | "networks">, me: Pick<Me, "inReview">) => {
  const meta = health.metaLive ? [] : META_NETWORKS
  const held = KEYED_NETWORKS.filter((n) => health.networks[n] && me.inReview.includes(n) && !meta.some((m) => m.id === n))

  return [...meta, ...held.map((id) => ({ id, label: NETWORK_LABELS[id] }))]
}

/** Whether PostJr reads this network's numbers on this instance: TikTok only where the owner set TIKTOK_READS. */
export const readsNumbers = (network: Network, health: Pick<typeof Health.Type, "tiktokReads">) => ANALYTICS[network] !== undefined && (network !== "tiktok" || health.tiktokReads)

/** Whether this network's numbers wait for the plan: during the free trial PostJr does not read the networks that bill per read. */
export const waitsForPlan = (network: Network, billing: Pick<BillingStatus, "enabled" | "exempt" | "status">) =>
  billing.enabled && !billing.exempt && billing.status === "trialing" && TRIAL_UNREAD_NETWORKS.includes(network)

/** One account, named so two accounts on a network, or one handle on two networks, stay apart. */
export const channelName = (c: { readonly handle: string; readonly network: Network }) => `${c.handle} on ${NETWORK_LABELS[c.network]}`

const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")

/** The account's own name when it adds something to its handle; null when it only repeats it ("jordan.bsky.social" for @jordan.bsky.social, "Jordan" for jordan@hachyderm.io). */
export const distinctName = (c: { readonly displayName: string | null; readonly handle: string }) => {
  const name = c.displayName?.trim()

  if (!name) return null
  const [a, b] = [squash(name), squash(c.handle)]

  const [short, long] = a.length <= b.length ? [a, b] : [b, a]

  return short.length >= 3 && long.includes(short) ? null : name
}

/** What a copy reads as: its state, except that a published copy removed from its network is "deleted", not still "published", and one the network refused to delete is "failed". */
export type ShownState = Publication["state"] | "deleted" | "deleting"

export const shownState = (p: Pick<Publication, "state" | "deletion" | "betweenParts">): ShownState => {
  if (p.state === "published") {
    if (p.deletion === "deleted") return "deleted"

    if (p.deletion === "failed") return "failed"

    // Asked to be removed and not yet: it is no longer simply "Published".
    if (p.deletion === "pending") return "deleting"
  }

  return p.betweenParts ? "publishing" : p.state
}

/** Still to go out whole: scheduled, with no part on the network yet. A thread waiting to send its next part is publishing. */
export const isScheduled = (p: Pick<Publication, "state" | "betweenParts">) => p.state === "scheduled" && !p.betweenParts

/** What a thread copy has left to send, in words: "2 of 3 parts sent · Part 3 at 14:30". A clock time, so the words stay true however long the page stays open. */
export const partsStatus = (p: Pick<Publication, "parts" | "partCount" | "dueAt" | "partPlan">) => {
  const next = p.partPlan[p.parts.length]
  const waits = next?.minLikes || next?.minReplies ? ` waits for ${gateWords({ minLikes: next.minLikes ?? 0, minReplies: next.minReplies ?? 0 })}` : null

  return `${p.parts.length} of ${p.partCount} parts sent · Part ${p.parts.length + 1}${waits ?? ` ${p.dueAt > Date.now() ? `at ${formatDeparture(p.dueAt, new Date())}` : "next"}`}`
}

/** Where each part of a copy stands, in words, for the rows that list them. */
export const partStates = (p: Pick<Publication, "parts" | "partCount" | "partPlan" | "state" | "dueAt" | "gateChecks" | "betweenParts" | "partsNote" | "comments">): ReadonlyArray<string> =>
  Array.from({ length: p.partCount }, (_, i) => {
    const what = i === 0 ? "Post" : p.comments ? `Comment ${i}` : `Part ${i + 1}`
    const plan = p.partPlan[i]

    if (i < p.parts.length) return `${what}: sent`

    if (p.state === "published") return `${what}: not sent`

    if (i > p.parts.length || p.state === "cancelled") return `${what}: waiting for the part before`

    if (p.state === "failed") return `${what}: failed`

    if (p.state !== "scheduled") return `${what}: sending`

    if (plan?.minLikes || plan?.minReplies) {
      return `${what}: waiting for ${gateWords({ minLikes: plan.minLikes ?? 0, minReplies: plan.minReplies ?? 0 })} · ${p.gateChecks === 0 ? "not checked yet" : `checked ${p.gateChecks} ${p.gateChecks === 1 ? "time" : "times"}`} · next check ${p.dueAt > Date.now() ? `at ${formatDeparture(p.dueAt, new Date())}` : "soon"}`
    }

    return `${what}: ${p.dueAt > Date.now() ? `goes at ${formatDeparture(p.dueAt, new Date())}` : "goes next"}`
  })

/** A part's wait as the composer says it: "Right away", "After 5 min", "After 1 h", "After 1 d", else the minutes. */
export const delayLabel = (minutes: number) =>
  minutes === 0 ? "Right away" : `After ${minutes % 1440 === 0 ? `${minutes / 1440} d` : minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`}`

export const STATE_LABELS: Record<ShownState, string> = {
  scheduled: "Scheduled",
  claimed: "Publishing",
  publishing: "Publishing",
  processing: "Publishing",
  published: "Published",
  failed: "Failed",
  unconfirmed: "Unconfirmed",
  cancelled: "Cancelled",
  deleted: "Deleted",
  deleting: "Deleting",
}

export const INBOX_LABEL = "Sent as draft"

type DraftCopy = Pick<Publication, "state" | "deletion" | "betweenParts" | "inbox" | "network" | "sendsAsDraft">

/**
 * What a copy that goes out as a draft reads as, or null for one that goes out whole. A TikTok copy that reached the creator's inbox and a
 * private YouTube upload are stored as published (PostJr's part is done) but are not posts: the person finishes them in TikTok or YouTube
 * Studio. They read "Sent as draft" and "Private on YouTube", never "Published", and a scheduled one says before it goes how it will.
 */
export const draftLabel = (p: DraftCopy): string | null => {
  const youtube = p.network === "youtube"

  switch (shownState(p)) {
    case "published":
      return p.inbox ? INBOX_LABEL : youtube && p.sendsAsDraft ? "Private on YouTube" : null
    case "scheduled":
      return p.sendsAsDraft ? (youtube ? "Scheduled · private" : "Scheduled · as draft") : null
    default:
      return null
  }
}

/** Went out as a draft: published on PostJr's side, not live for the public. */
export const sentAsDraft = (p: DraftCopy) => shownState(p) === "published" && draftLabel(p) !== null

/** A copy's state in words. Use this instead of `STATE_LABELS[shownState(p)]` wherever a copy is named. */
export const stateLabel = (p: DraftCopy) => draftLabel(p) ?? STATE_LABELS[shownState(p)]

const IN_FLIGHT = new Set<string>(["claimed", "publishing", "processing"])

/** Work the network is doing now: its copy shows live progress. Takes a copy's own state, a shown one or a live event's. */
export const isInFlight = (state: string) => IN_FLIGHT.has(state)

/** What an in-flight copy is doing, in a few words: sending its media, waiting on the network to process it, or just publishing. Any other state keeps its own word. */
export const stageLabel = (p: DraftCopy & Pick<Publication, "media">) => {
  const state = shownState(p)

  if (state === "processing") return `Processing on ${NETWORK_LABELS[p.network]}`

  const draft = draftLabel(p)

  if (draft) return draft

  return state === "publishing" && p.media && !p.betweenParts ? "Uploading" : STATE_LABELS[state]
}

/** What a copy the network refused for its content asks of its owner: the picture or video it carries, or else the words. */
export const fixLabel = (p: Pick<Publication, "media">) => (p.media ? (p.media.kind === "video" ? "Fix video" : "Fix image") : "Edit post")

/** The Badge tint for a copy's state: pale blue for what is still to come, solid blue for work in flight, moss for done, rust for a failure. Reviews have their own ring-dot variant and ochre is left to reconnecting; rust is only for failures. */
export const STATE_BADGES: Record<ShownState, BadgeVariant> = {
  scheduled: "sea",
  claimed: "default",
  publishing: "default",
  processing: "default",
  published: "moss",
  failed: "destructive",
  unconfirmed: "destructive",
  cancelled: "outline",
  deleted: "outline",
  deleting: "outline",
}

type ReviewState = Post["review"]["state"]

/** What the badge says about a post's review. "none" shows no badge. */
export const REVIEW_LABELS: Record<ReviewState, string> = { none: "", waiting: "Awaiting approval", approved: "Approved", changes_requested: "Changes requested" }

export const REVIEW_BADGES: Record<ReviewState, BadgeVariant> = { none: "outline", waiting: "review", approved: "moss", changes_requested: "review" }

/** A scheduled copy held for approval is not "Scheduled": it will not go out until a reviewer approves. It reads the same as a post waiting on its reviewer: one state, one name, never shortened. */
export const HELD_LABEL = REVIEW_LABELS.waiting

/** The state a post reads as from a distance: a failure first, then work in flight, then what is still to come. */
const STATE_RANK: Record<ShownState, number> = { failed: 0, unconfirmed: 0, claimed: 1, publishing: 1, processing: 1, scheduled: 2, published: 3, deleting: 3, deleted: 4, cancelled: 5 }

export const worstState = (copies: ReadonlyArray<Pick<Publication, "state" | "deletion" | "betweenParts">>) =>
  copies.map(shownState).reduce<ShownState>((worst, state) => (STATE_RANK[state] < STATE_RANK[worst] ? state : worst), "cancelled")

/** The word for `worstState`: where the only copies that went out (or are still to go) are drafts, it says so instead of "Published" or "Scheduled". */
export const worstLabel = (copies: ReadonlyArray<DraftCopy>) => {
  const state = worstState(copies)
  const labels = [...new Set(copies.flatMap((c) => (shownState(c) === state ? [draftLabel(c)] : [])))]
  const [only] = labels

  if (labels.length === 0 || !labels.every((label) => label !== null)) return STATE_LABELS[state]

  // Drafts of two networks agree on no word of their own.
  return labels.length === 1 ? only! : state === "published" ? INBOX_LABEL : "Scheduled · as draft"
}

/** First words of a text, for a calendar cell or a chip: cut at the last word boundary within `length`, with "…". A single word longer than that is cut where it falls. */
export const excerpt = (text: string, length = 80) => {
  const flat = text.trim().replace(/\s+/g, " ")

  if (flat.length <= length) return flat || "Untitled post"
  const head = flat.slice(0, length)
  // Slicing between a surrogate pair leaves a lone half; a cut that lands on a space is already clean.
  const clean = /[\uD800-\uDBFF]$/.test(head) ? head.slice(0, -1) : head
  const space = flat[length] === " " ? length : clean.lastIndexOf(" ")

  // Trailing punctuation before the ellipsis reads as ".…" or "....".
  return `${(space > 0 ? clean.slice(0, space) : clean).replace(/[\s.,;:!?-]+$/, "")}…`
}

/** A post named by its first words for a dialog: about 60 characters, and "No text" for a blank one. */
export const postName = (text: string) => (text.trim() ? excerpt(text, 60) : "No text")

/** The times a Schedule chip offers, in the browser's zone. */
export const QUICK_TIMES = ["In 1 hour", "Tomorrow 9:00", "Next Monday 9:00"] as const

export type QuickTime = (typeof QUICK_TIMES)[number]

/** A quick time as UTC milliseconds from `now`: an hour on, tomorrow at 09:00, or the Monday after today at 09:00 (a Monday offers the one a week on). */
export const quickTime = (kind: QuickTime, now: Date) => {
  const nine = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 9).getTime()

  switch (kind) {
    case "In 1 hour":
      return now.getTime() + 60 * 60_000
    case "Tomorrow 9:00":
      return nine(addDays(now, 1))
    case "Next Monday 9:00":
      return nine(addDays(now, (8 - now.getDay()) % 7 || 7))
  }
}
