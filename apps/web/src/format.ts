import type { Publication } from "@j-post/domain/api"
import type { Network } from "@j-post/domain/networks"

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })
const day = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" })

export const formatDateTime = (ms: number) => dateTime.format(ms)
export const formatDay = (ms: number) => day.format(ms)

/** Local calendar day, for grouping the queue. */
export const dayKey = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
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
}

/** One account, named so two accounts on a network, or one handle on two networks, stay apart. */
export const channelName = (c: { readonly handle: string; readonly network: Network }) => `${c.handle} on ${NETWORK_LABELS[c.network]}`

export const STATE_LABELS: Record<Publication["state"], string> = {
  scheduled: "Scheduled",
  claimed: "Publishing",
  publishing: "Publishing",
  processing: "Processing",
  published: "Published",
  failed: "Failed",
  unconfirmed: "Needs review",
  cancelled: "Cancelled",
}

export const STATE_STYLES: Record<Publication["state"], string> = {
  scheduled: "bg-sky-50 text-sky-800 ring-sky-200",
  claimed: "bg-amber-50 text-amber-800 ring-amber-200",
  publishing: "bg-amber-50 text-amber-800 ring-amber-200",
  processing: "bg-violet-50 text-violet-800 ring-violet-200",
  published: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  failed: "bg-red-50 text-red-800 ring-red-200",
  unconfirmed: "bg-orange-50 text-orange-800 ring-orange-200",
  cancelled: "bg-stone-100 text-stone-600 ring-stone-200",
}
