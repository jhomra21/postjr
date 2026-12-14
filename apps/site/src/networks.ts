import type { Network } from "@postjr/domain/networks"

/** The free character limit checker of each network that has one. */
export const LIMIT_IDS = ["x", "bluesky", "threads", "linkedin", "mastodon"] as const

export type LimitId = (typeof LIMIT_IDS)[number]

export const LIMIT_PAGES: Record<LimitId, string> = {
  x: "/tools/x-character-limit",
  bluesky: "/tools/bluesky-character-limit",
  threads: "/tools/threads-character-limit",
  linkedin: "/tools/linkedin-character-limit",
  mastodon: "/tools/mastodon-character-limit",
}

/** The checker page of a network, or undefined when it has none. */
export const limitPageOf = (id: string): string | undefined => {
  const key = LIMIT_IDS.find((k) => k === id)

  return key ? LIMIT_PAGES[key] : undefined
}

/** The networks that get a page of their own, in the order the site lists them. */
export const NETWORK_PAGES: ReadonlyArray<{ readonly id: Exclude<Network, "fake">; readonly name: string; readonly path: string }> = [
  { id: "x", name: "X", path: "/schedule-x-posts" },
  { id: "bluesky", name: "Bluesky", path: "/schedule-bluesky-posts" },
  { id: "mastodon", name: "Mastodon", path: "/schedule-mastodon-posts" },
  { id: "linkedin", name: "LinkedIn", path: "/schedule-linkedin-posts" },
  { id: "tiktok", name: "TikTok", path: "/schedule-tiktok-posts" },
  { id: "threads", name: "Threads", path: "/schedule-threads-posts" },
  { id: "instagram", name: "Instagram", path: "/schedule-instagram-posts" },
  { id: "youtube", name: "YouTube Shorts", path: "/schedule-youtube-shorts" },
  { id: "discord", name: "Discord", path: "/schedule-discord-posts" },
  { id: "telegram", name: "Telegram", path: "/schedule-telegram-posts" },
  { id: "pinterest", name: "Pinterest", path: "/schedule-pinterest-pins" },
  { id: "slack", name: "Slack", path: "/schedule-slack-posts" },
]
