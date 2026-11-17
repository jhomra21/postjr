import { cashtagCount, graphemes, hashtagCount, instagramMentionCount, linkCount, linkedinLength, linksIn, mastodonLength, utf8Bytes, xLength } from "./text.ts"

export const Networks = ["fake", "bluesky", "mastodon", "threads", "instagram", "tiktok", "x", "linkedin", "youtube", "discord", "telegram", "pinterest", "slack", "reddit"] as const

export type Network = (typeof Networks)[number]

/**
 * The most posts PostJr sends to one account in any 24 hours (a thread part counts as a post). Buffer's published caps for
 * the networks it shares; the test network's is for local runs. YouTube's is PostJr's own: every upload spends one of the
 * project's 100 a day (docs/networks/youtube.md).
 */
export const POSTS_PER_DAY: Readonly<Record<Network, number>> = { fake: 100, bluesky: 100, mastodon: 100, threads: 250, instagram: 50, tiktok: 25, x: 50, linkedin: 50, youtube: 6, discord: 100, telegram: 100, pinterest: 25, slack: 50, reddit: 10 }

/**
 * Networks whose APIs cannot delete a post. The owner deletes such a copy in
 * the network's own app and then marks it deleted in PostJr; until then it
 * keeps its PostJr post.
 */
export const CANNOT_DELETE: ReadonlySet<Network> = new Set(["tiktok", "instagram"])

/**
 * Networks whose sign-in ends on a fixed date and cannot be renewed (LinkedIn: 60 days, refresh tokens only for its
 * approved partners). Their channels carry `reconnectBy`, the day the owner has to connect again.
 */
export const EXPIRING_SIGN_IN: ReadonlySet<Network> = new Set(["linkedin"])

/** How long before that day the account starts asking to be reconnected. */
export const RECONNECT_NOTICE_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Networks that send a thread: each part after the first is a reply to the part before it. The others send part 1 only.
 * LinkedIn is out: a comment needs w_member_social_feed, which "Share on LinkedIn" does not grant (comments-api, 2026-11).
 * Threads replies need threads_manage_replies (create-replies, 2026-11).
 */
export const THREADS: ReadonlySet<Network> = new Set(["x", "bluesky", "mastodon", "threads", "discord", "slack"])

/**
 * Networks whose later parts are comments on the published post, in order. Instagram needs instagram_manage_comments
 * (comment-moderation, 2026-11). Reddit has no thread chain: later parts are comments on the post (POST /api/comment).
 * LinkedIn is out for the same reason as above; TikTok has no comment API.
 */
export const COMMENTS: ReadonlySet<Network> = new Set(["instagram", "reddit"])

/** Does this network send later parts, as replies or as comments? */
export const sendsParts = (network: Network) => THREADS.has(network) || COMMENTS.has(network)

/**
 * What PostJr can read of a published post with the scopes it asks for, so a later part can wait for it. Threads reads
 * likes and replies with threads_manage_insights, Instagram reads them as media fields. LinkedIn's counts need
 * r_member_social_feed, which PostJr does not hold.
 */
export const PART_COUNTS: Partial<Record<Network, ReadonlyArray<"likes" | "replies">>> = {
  bluesky: ["likes", "replies"],
  mastodon: ["likes", "replies"],
  x: ["likes", "replies"],
  instagram: ["likes", "replies"],
  threads: ["likes", "replies"],
}

const listed = (names: ReadonlyArray<string>) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join(""))

/** The networks whose likes or replies PostJr can read, in words for API and tool descriptions: "Bluesky, Mastodon and X". */
export const readableOn = (count: "likes" | "replies") => listed(Networks.flatMap((n) => (PART_COUNTS[n]?.includes(count) ? [rulesFor(n).label] : [])))

export const Metrics = ["views", "likes", "replies", "reposts", "quotes", "saves"] as const

export type Metric = (typeof Metrics)[number]

const HOUR_MS = 60 * 60 * 1000
const DAY = 24 * HOUR_MS

/**
 * The numbers PostJr keeps for a published post, and when it reads them: `reads` are the times after the post went out; any
 * repeat interval follows those steps. A network that is not listed is never read (Discord, Slack and Telegram
 * report no counts a later read can use; LinkedIn and Pinterest need permissions PostJr does not hold yet). TikTok is listed
 * but read only where the owner set TIKTOK_READS, and only for channels that granted video.list and user.info.stats.
 * A metric a network does not list is absent for its posts, not 0. Reddit's `likes` is the post's score, its net votes.
 * X bills each post a read returns, so it is read three times; Instagram's insights can lag 48 hours.
 */
export const ANALYTICS: Partial<Record<Network, { readonly metrics: ReadonlyArray<Metric>; readonly reads: ReadonlyArray<number>; readonly repeatMs?: number }>> = {
  bluesky: { metrics: ["likes", "replies", "reposts", "quotes"], reads: [HOUR_MS, 6 * HOUR_MS, DAY, 3 * DAY, 7 * DAY, 30 * DAY] },
  mastodon: { metrics: ["likes", "replies", "reposts"], reads: [HOUR_MS, 6 * HOUR_MS, DAY, 3 * DAY, 7 * DAY, 30 * DAY] },
  threads: { metrics: ["views", "likes", "replies", "reposts", "quotes"], reads: [HOUR_MS, 6 * HOUR_MS, DAY, 3 * DAY, 7 * DAY, 30 * DAY] },
  youtube: { metrics: ["views", "likes", "replies"], reads: [HOUR_MS, 6 * HOUR_MS, DAY, 3 * DAY, 7 * DAY, 30 * DAY], repeatMs: 30 * DAY },
  reddit: { metrics: ["likes", "replies"], reads: [HOUR_MS, 6 * HOUR_MS, DAY, 3 * DAY, 7 * DAY, 30 * DAY] },
  x: { metrics: ["views", "likes", "replies", "reposts", "quotes", "saves"], reads: [DAY, 7 * DAY, 30 * DAY] },
  instagram: { metrics: ["likes", "replies"], reads: [2 * DAY, 7 * DAY, 30 * DAY] },
  tiktok: { metrics: ["views", "likes", "replies", "reposts"], reads: [HOUR_MS, 6 * HOUR_MS, DAY, 3 * DAY, 7 * DAY, 30 * DAY] },
}

/** When a post published at `publishedAt` is next read after `step` reads, skipping scheduled reads already in the past at `now`. */
export const nextRead = (network: Network, publishedAt: number, step: number, now: number) => {
  const schedule = ANALYTICS[network]
  const reads = schedule?.reads ?? []
  const index = reads.findIndex((offset, i) => i >= step && publishedAt + offset > now)

  if (index !== -1) return { step: index, at: publishedAt + reads[index]! }

  if (!schedule?.repeatMs || reads.length === 0 || step < reads.length) return null

  return { step, at: publishedAt + reads[reads.length - 1]! + (step - reads.length + 1) * schedule.repeatMs }
}

/** The networks that report a metric, in words for API and tool descriptions: "X, Threads and YouTube". */
export const metricOn = (metric: Metric) => listed(Networks.flatMap((n) => (ANALYTICS[n]?.metrics.includes(metric) ? [rulesFor(n).label] : [])))

/** Which metric each network reports, one sentence per metric, for API and tool descriptions. */
export const metricsReported = () => Metrics.map((m) => `${m} on ${metricOn(m)}`).join("; ")

/** How a later part is timed: right away, a wait after the part before it, or a wait for the first post's likes or replies. */
export interface PartTiming {
  readonly delayMinutes?: number | undefined
  readonly minLikes?: number | undefined
  readonly minReplies?: number | undefined
}

/** Gaps between looks at a post's counts: fast early, when engagement moves most (2 minutes, 5, 15, 30, 1 hour), then hourly up to 6 hours, then every 6 hours. */
const GATE_GAPS_MS = [2, 5, 15, 30, 60, 120, 180, 240, 300, 360].map((minutes) => minutes * 60_000)

export const gateGapMs = (checks: number) => GATE_GAPS_MS[checks] ?? 6 * 60 * 60_000

/**
 * True once the looks so far span 7 days, and the part is dropped. It counts the planned gaps instead of reading a clock,
 * so a late look cannot cut the wait short and the e2e suite can step through it with its test clock.
 */
export const gateGivenUp = (checks: number) => Array.from({ length: checks }, (_, i) => gateGapMs(i)).reduce((a, b) => a + b, 0) >= 7 * 24 * 60 * 60_000

/** What a part waits for, in words: "50 likes", "3 comments", "50 likes or 3 comments". */
export const gateWords = (t: Pick<PartTiming, "minLikes" | "minReplies">) =>
  [t.minLikes ? `${t.minLikes} like${t.minLikes === 1 ? "" : "s"}` : null, t.minReplies ? `${t.minReplies} ${t.minReplies === 1 ? "comment" : "comments"}` : null].filter((w) => w !== null).join(" or ")

/**
 * How many of the first post's replies are the author's own earlier parts, given `sent` parts already on the network. On a
 * thread network part 2 answers part 1 and later parts answer the part before them, so only part 2 is a direct reply to the
 * first post; on Instagram every part after the first is a comment on it. A reply gate counts other people's replies only.
 */
export const ownRepliesOnFirst = (network: Network, sent: number) =>
  COMMENTS.has(network) ? Math.max(0, sent - 1) : THREADS.has(network) ? Math.min(1, Math.max(0, sent - 1)) : 0

export const gateReason = (t: Pick<PartTiming, "minLikes" | "minReplies">) => `Did not reach ${gateWords(t)} in 7 days`

export const hasGate = (t: PartTiming | undefined) => (t?.minLikes ?? 0) > 0 || (t?.minReplies ?? 0) > 0

export const cannotDeleteMessage = (network: Network) => {
  const label = rulesFor(network).label

  return `${label} doesn't let apps delete posts. Delete it in ${label}, then mark it deleted here.`
}

/**
 * How to make a network's consent page sign in the account the owner wants.
 * None of these networks documents an account picker: each signs in whoever
 * the browser is signed in as. When the workspace already has a channel on a
 * Mastodon server, PostJr asks that server to sign in again (5.0 and later
 * offer it). Bluesky takes a handle instead.
 */
const ACCOUNT_HINTS: Partial<Record<Network, string>> = {
  tiktok: "TikTok connects the account this browser is signed in to. For another account, choose Switch account on the TikTok screen.",
  x: "X connects the account signed in on x.com in this browser. For another account, switch accounts or sign out on x.com first.",
  threads: "Threads connects the account signed in on threads.com in this browser. For another account, sign out there first or use a private window.",
  instagram: "Instagram needs a professional (Business or Creator) account; no Facebook Page is needed. Sign in with Instagram or Facebook, choose your business portfolio, and share one Instagram account.",
  mastodon: "Mastodon connects the account signed in on that server in this browser. For another account, sign out there first.",
  linkedin: "LinkedIn connects the account signed in on linkedin.com in this browser. For another account, sign out there first. LinkedIn asks you to connect again every 60 days.",
  youtube: "YouTube connects a channel of the Google account you choose. If the account has several channels, Google asks which one.",
  discord: "Discord adds the PostJr bot to a server you manage, then you choose which channels PostJr may post in. Each channel is its own account.",
  telegram: "Telegram connects one channel or group at a time. PostJr shows a code: add PostJr's bot as an admin who can post, then send /connect and the code there.",
  pinterest: "Pinterest connects the account signed in on pinterest.com in this browser. For another account, sign out there first. You choose the board for each Pin when you write it.",
  slack: "Slack connects one workspace and asks which channels to post in; each channel is one account. PostJr posts as the PostJr app. For a private channel, invite the app first: /invite @PostJr.",
  reddit: "Reddit connects the account signed in on reddit.com in this browser. For another account, log out of Reddit first. Each post goes to one subreddit you choose in its preview.",
}

export const accountHint = (network: Network): string | null => ACCOUNT_HINTS[network] ?? null

/**
 * Networks that wait on Meta's app review and show as "Coming soon" until the instance sets META_APPS_LIVE
 * (local end-to-end runs set it). Facebook has no adapter yet; it is listed so the launch promise is visible.
 */
export const META_NETWORKS = [
  { id: "threads", label: "Threads" },
  { id: "instagram", label: "Instagram" },
  { id: "facebook", label: "Facebook" },
] as const

export const isMetaNetwork = (network: string): boolean => META_NETWORKS.some((n) => n.id === network)

export const comingSoonMessage = (label: string) => `${label} is coming soon. It is waiting on Meta's app review, so it cannot be connected yet.`

export const inReviewMessage = (label: string) => `${label} is coming soon. It is waiting on ${label}'s approval of PostJr's app, so it cannot be connected yet.`

/** Who can see a TikTok post. TikTok offers each account a subset (creator_info's privacy_level_options). */
export const TikTokPrivacyLevels = ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"] as const

export type TikTokPrivacy = (typeof TikTokPrivacyLevels)[number]

/** TikTok's own names for each privacy level. */
export const TIKTOK_PRIVACY_LABELS: Record<TikTokPrivacy, string> = {
  PUBLIC_TO_EVERYONE: "Everyone",
  MUTUAL_FOLLOW_FRIENDS: "Friends",
  FOLLOWER_OF_CREATOR: "Followers",
  SELF_ONLY: "Only me",
}

/**
 * Where a TikTok post goes. "direct" posts to the profile (Direct Post, video.publish). "inbox" uploads it as a
 * draft to the creator's TikTok inbox (video.upload): nothing is posted until the creator finishes it in the TikTok app.
 * What the post carries decides the rest: one video goes as a video, images as a photo carousel.
 */
export const TikTokModes = ["direct", "inbox"] as const

export type TikTokMode = (typeof TikTokModes)[number]

/**
 * The settings TikTok requires for each post (its Content Sharing Guidelines).
 * Privacy has no default: the owner chooses it. Interactions and disclosures
 * are off unless turned on. A post sent to the inbox needs none of them: the
 * creator makes those choices in TikTok.
 */
export interface TikTokSettings {
  /** Absent means "direct". */
  readonly mode?: TikTokMode | undefined
  /** Required for a direct post. */
  readonly privacy?: TikTokPrivacy | undefined
  /** A photo post's title, up to TIKTOK_TITLE_MAX; its text is the description. Videos have no title of their own. */
  readonly title?: string | undefined
  readonly allowComment?: boolean | undefined
  /** Duet and Stitch do not apply to photos. */
  readonly allowDuet?: boolean | undefined
  readonly allowStitch?: boolean | undefined
  /** The post promotes the owner's own brand ("Promotional content"). */
  readonly yourBrand?: boolean | undefined
  /** The post promotes a third party ("Paid partnership"). */
  readonly brandedContent?: boolean | undefined
  readonly aiGenerated?: boolean | undefined
  /** A direct photo post only: TikTok picks a track for the photos (post_info.auto_add_music). Off by default; a draft in the inbox lets the creator choose music. */
  readonly autoAddMusic?: boolean | undefined
}

/** A photo post's title, in UTF-16 units (TikTok counts runes; units never undercount). A photo's description takes 4000, a video's title 2200. */
export const TIKTOK_TITLE_MAX = 90

/** A TikTok account's posting options, read fresh before each post (creator_info). */
export interface TikTokCreator {
  readonly nickname: string
  readonly username: string
  readonly privacyOptions: ReadonlyArray<TikTokPrivacy>
  /** The account turned these interactions off in TikTok, so a post cannot allow them. */
  readonly commentDisabled: boolean
  readonly duetDisabled: boolean
  readonly stitchDisabled: boolean
  readonly maxDurationSec: number
  /** PostJr holds the account's video.upload permission, which sending to the inbox needs. False for an account connected before PostJr asked for it, or one that did not allow it. */
  readonly canInbox: boolean
}

export const TIKTOK_INBOX_UNAVAILABLE =
  "Sending to the TikTok inbox needs a permission this account has not given PostJr (video.upload). Reconnect TikTok and allow it. If TikTok still does not offer it, the TikTok app's settings need the upload permission first."

/** `TIKTOK_INBOX_UNAVAILABLE` where there is room for one line only. */
export const TIKTOK_INBOX_UNAVAILABLE_SHORT = "Reconnect TikTok and allow uploads (video.upload) first."

/** What an account says when it was connected before PostJr asked TikTok for the permissions to read numbers (video.list, user.info.stats). */
export const TIKTOK_READS_UNAVAILABLE = "Reconnect TikTok to let PostJr read its numbers."

/** Who can see a YouTube Short: videos.insert's status.privacyStatus. */
export const YouTubePrivacyLevels = ["public", "unlisted", "private"] as const

export type YouTubePrivacy = (typeof YouTubePrivacyLevels)[number]

export const YOUTUBE_PRIVACY_LABELS: Record<YouTubePrivacy, string> = { public: "Public", unlisted: "Unlisted", private: "Private" }

/**
 * The choices YouTube asks of each upload. Neither has a default: a default would publish at a visibility, or with a
 * children's-content answer (COPPA), that the person never chose.
 */
export interface YouTubeSettings {
  readonly privacy?: YouTubePrivacy | undefined
  /** status.selfDeclaredMadeForKids: true when the Short is made for children. */
  readonly madeForKids?: boolean | undefined
  /** The video's title as the person set it; absent, the text's first line (`youtubeTitle`). */
  readonly title?: string | undefined
}

export const YOUTUBE_TITLE_MAX = 100
export const YOUTUBE_DESCRIPTION_BYTES = 5000
export const YOUTUBE_SHORT_MAX_MS = 3 * 60_000

/**
 * A Short's suggested title: the post's first line, cut to YOUTUBE_TITLE_MAX UTF-16 units, the length the API checks (the
 * same unit as the description counter, so it never undercounts). A cut never leaves half a surrogate pair. An
 * accent written as a base letter and a combining mark counts as two characters, as it does for YouTube.
 */
export const youtubeTitle = (text: string): string => {
  const first = text.trim().split(/\r?\n/, 1)[0]!.trim()
  const cut = first.slice(0, YOUTUBE_TITLE_MAX)

  return (/[\uD800-\uDBFF]$/.test(cut) && first.length > cut.length ? cut.slice(0, -1) : cut).trimEnd()
}

const pacificClock = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23", hour: "numeric", minute: "numeric", second: "numeric" })

const secondsSincePacificMidnight = (at: number) => {
  const parts = new Map(pacificClock.formatToParts(at).map((p) => [p.type, Number(p.value)]))

  return ((parts.get("hour") ?? 0) * 60 + (parts.get("minute") ?? 0)) * 60 + (parts.get("second") ?? 0)
}

/**
 * The next midnight Pacific time after `now`, when YouTube's daily quota resets. A day
 * with a clock change is 23 or 25 hours long, so the first guess is moved onto the midnight itself.
 */
export const youtubeQuotaResetAfter = (now: number): number => {
  const guess = Math.floor(now / 1000) * 1000 + (86_400 - secondsSincePacificMidnight(now)) * 1000
  const late = secondsSincePacificMidnight(guess)

  return late === 0 ? guess : guess + (late < 43_200 ? -late : 86_400 - late) * 1000
}

/** Telegram's limits (Bot API, sendMessage and the caption of sendPhoto, sendVideo and sendMediaGroup). */
export const TELEGRAM_TEXT_MAX = 4096
export const TELEGRAM_CAPTION_MAX = 1024

/** A bot uploads a file of up to 50 MB, a photo of up to 10 MB ("Sending files"). */
export const TELEGRAM_VIDEO_BYTES = 50_000_000

/** A bot may delete its own message only within 48 hours of sending it (deleteMessage). */
export const TELEGRAM_DELETE_WINDOW_MS = 48 * 60 * 60_000

/** The two choices PostJr requires of every Short, though the API itself treats both as optional. */
export const youtubeChoiceProblems = (settings: YouTubeSettings | undefined): ReadonlyArray<string> => [
  ...(settings?.privacy ? [] : ["Choose who can see this YouTube Short."]),
  ...(settings?.madeForKids === undefined ? ["Say whether this YouTube Short is made for kids."] : []),
]

/** What YouTube refuses in a title: nothing, more than 100 characters, or < and >. A title is refused, never cut. */
export const youtubeTitleProblems = (title: string): ReadonlyArray<string> => [
  ...(title.trim() === "" ? ["Give this YouTube Short a title."] : []),
  ...(title.length > YOUTUBE_TITLE_MAX ? [`A YouTube title takes up to ${YOUTUBE_TITLE_MAX} characters; this has ${title.length}.`] : []),
  ...(/[<>]/.test(title) ? ["A YouTube title cannot contain < or >."] : []),
]

/** The title a Short goes up with: the person's, or the first line of its text when they set none. */
export const youtubeTitleOf = (settings: YouTubeSettings | undefined, text: string): string => settings?.title ?? youtubeTitle(text)

/** What the API refuses in a post's YouTube choices and title, as messages. `text` is the copy's text, which the title falls back to. */
export const youtubeProblems = (settings: YouTubeSettings | undefined, text: string): ReadonlyArray<string> => [
  ...youtubeChoiceProblems(settings),
  ...youtubeTitleProblems(youtubeTitleOf(settings, text)),
]

/**
 * Where a Pin goes: a board of the account (required, no default) and, optionally, one of its sections. Ids only: Pinterest's
 * developer guidelines forbid keeping what the API returns, so board names are read again each time they are shown.
 */
export interface PinterestSettings {
  readonly boardId?: string | undefined
  readonly boardSectionId?: string | null | undefined
}

export const PINTEREST_TITLE_MAX = 100
export const PINTEREST_DESCRIPTION_MAX = 800
export const PINTEREST_LINK_MAX = 2048
export const PINTEREST_ALT_MAX = 500

/** Carousel of 2 to 5 images (multiple_image_urls); one image goes as image_url. */
export const PINTEREST_CAROUSEL_MAX = 5

/**
 * A Pin's title, description and destination link from the post's text. The title is the first line cut to 100 characters.
 * The description is the lines after it when the first line fits the title and something follows; otherwise the whole text,
 * so a long first line is never lost. The link is the first http(s) address in the text, which stays in the text too.
 */
export const pinterestPin = (text: string) => {
  const trimmed = text.trim()
  const firstLine = trimmed.split(/\r?\n/, 1)[0]!.trim()
  const title = youtubeTitle(trimmed)
  const rest = trimmed.slice(trimmed.indexOf(firstLine) + firstLine.length).trim()

  return { title, description: title === firstLine && rest !== "" ? rest : trimmed, link: linksIn(trimmed)[0] ?? null }
}

/** What the API refuses in a post's Pinterest choices, as messages. */
export const pinterestProblems = (settings: PinterestSettings | undefined): ReadonlyArray<string> =>
  settings?.boardId ? [] : ["Choose a board for this Pin."]

/**
 * Where a Reddit post goes and how it is marked. The subreddit has no default (the account is the person, the
 * destination is chosen per post), and the flair is required when the subreddit's rules say so. NSFW and spoiler are off unless set.
 */
export interface RedditSettings {
  /** The subreddit's name without "r/". */
  readonly subreddit?: string | undefined
  readonly flairId?: string | undefined
  /** The flair's text, kept to show what was chosen; the id is what Reddit takes. */
  readonly flairText?: string | undefined
  readonly nsfw?: boolean | undefined
  readonly spoiler?: boolean | undefined
}

/** Reddit's title limit (the `title` parameter of POST /api/submit) and a text post's body limit. */
export const REDDIT_TITLE_MAX = 300
export const REDDIT_BODY_MAX = 40_000

/** A Reddit post's title: the first line of its text. */
export const redditTitle = (text: string): string => text.trim().split(/\r?\n/, 1)[0]!.trim()

/** A Reddit text post's body: what follows the title line. */
export const redditBody = (text: string): string => text.trim().split(/\r?\n/).slice(1).join("\n").trim()

const SUBREDDIT_URL = /^(?:https?:\/\/(?:www\.|old\.|new\.)?reddit\.com)?\/?r\/([A-Za-z0-9_]{2,21})\/?(?:[?#].*)?$/i

/** A subreddit's name from "r/name", "/r/name", its link or the bare name; null when it is none of them. */
export const redditSubredditOf = (input: string): string | null => {
  const text = input.trim()

  return /^[A-Za-z0-9_]{2,21}$/.test(text) ? text : (SUBREDDIT_URL.exec(text)?.[1] ?? null)
}

export const REDDIT_SUBREDDIT_PROBLEM = "Choose a subreddit for this Reddit post (a name such as r/webdev or its link)."

/** What the API refuses in a post's Reddit choices. `flairRequired` is what the chosen subreddit says (post_requirements), when it is known. */
export const redditProblems = (settings: RedditSettings | undefined, flairRequired = false): ReadonlyArray<string> => [
  ...(settings?.subreddit === undefined ? [REDDIT_SUBREDDIT_PROBLEM] : redditSubredditOf(settings.subreddit) === null ? [REDDIT_SUBREDDIT_PROBLEM] : []),
  ...(flairRequired && !settings?.flairId ? [`r/${settings?.subreddit ?? ""} needs a flair on every post. Choose one.`] : []),
]

/** A Reddit image post holds a title and the image; the lines after the title would be dropped, so they are refused. */
export const redditMediaProblems = (text: string, hasImage: boolean): ReadonlyArray<string> =>
  hasImage && redditBody(text) !== "" ? ["A Reddit image post takes a title only. Keep one line of text, or remove the image."] : []

/** One subreddit's posting rules as the composer shows them. */
export interface RedditSubreddit {
  readonly name: string
  readonly flairRequired: boolean
  readonly flairs: ReadonlyArray<{ readonly id: string; readonly text: string }>
}

/** What a Reddit account offers the composer: the subreddits it follows and, when one was asked for, that subreddit's flair rules. */
export interface RedditOptions {
  readonly subscribed: ReadonlyArray<string>
  readonly subreddit?: RedditSubreddit | undefined
}

/** Per-network settings of one post: TikTok's, YouTube's, Pinterest's and Reddit's required choices, and the X Community an X post goes to. */
export interface PostSettings {
  readonly tiktok?: TikTokSettings | undefined
  readonly youtube?: YouTubeSettings | undefined
  readonly pinterest?: PinterestSettings | undefined
  readonly reddit?: RedditSettings | undefined
  /** An X Community's id (the digits); see `xCommunityIdOf`. */
  readonly xCommunityId?: string | undefined
  /** When this account's later parts go: replaces the timing of each part, so one network can differ from the rest. */
  readonly later?: PartTiming | undefined
}

const COMMUNITY_URL = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/i\/communities\/(\d{1,25})\/?(?:[?#].*)?$/i

/** The id of an X Community from its link (https://x.com/i/communities/<id>) or the bare digits; null when it is neither. */
export const xCommunityIdOf = (input: string): string | null => {
  const text = input.trim()

  return /^\d{1,25}$/.test(text) ? text : (COMMUNITY_URL.exec(text)?.[1] ?? null)
}

export const X_COMMUNITY_PROBLEM = "Use the community's link (https://x.com/i/communities/…) or its number."

/** What the API refuses in a post's TikTok settings, as messages. `photo` is true when the post carries images. */
export const tiktokProblems = (settings: TikTokSettings | undefined, photo = false): ReadonlyArray<string> => {
  if (!settings) return ["Choose who can see this TikTok post."]
  const title = photo && (settings.title?.length ?? 0) > TIKTOK_TITLE_MAX ? [`A TikTok photo title allows ${TIKTOK_TITLE_MAX} characters; this has ${settings.title!.length}.`] : []

  // A draft in the inbox has no privacy or disclosure: the creator chooses them in TikTok.
  if (settings.mode === "inbox") return title

  if (!settings.privacy) return ["Choose who can see this TikTok post.", ...title]

  return settings.brandedContent && settings.privacy === "SELF_ONLY" ? ["Branded content visibility cannot be set to private.", ...title] : title
}

export interface MastodonInstanceLimits {
  readonly maxChars: number
  readonly maxImages: number
  readonly urlLength: number
  readonly imageBytes: number
  /**
   * Width times height; null where the network has no such cap. Instances
   * stored before these limits existed lack them; readers merge MASTODON_DEFAULTS.
   */
  readonly imagePixels: number | null
  readonly videoBytes: number
  readonly videoPixels: number | null
}

export type MediaKind = "image" | "video"

export interface MediaFacts {
  readonly kind: MediaKind
  readonly mime: string
  readonly bytes: number
  readonly width: number
  readonly height: number
  /** Video only. */
  readonly durationMs: number | null
}

export interface VideoRules {
  readonly maxBytes: number
  readonly maxDurationMs: number | null
  /** Shortest video the network takes, when it sets one. */
  readonly minDurationMs?: number
  /** Fewest pixels on each side, when the network sets it. */
  readonly minSide?: number
  /** Width times height, when the network caps it. */
  readonly maxPixels: number | null
  /** The network takes only a vertical or square frame (YouTube Shorts). */
  readonly squareOrTaller?: boolean
}

export interface NetworkRules {
  readonly label: string
  readonly maxChars: number
  /** Length in the unit the network limits, compared against maxChars. */
  readonly length: (text: string) => number
  /** Extra check beyond length, e.g. Bluesky's byte cap. Returns a message or undefined. */
  readonly extra?: (text: string) => string | undefined
  readonly maxImages: number
  readonly requiresMedia: boolean
  /** Image types the network takes, when it does not take all of IMAGE_MIME_TYPES. */
  readonly imageMimes?: ReadonlySet<string>
  readonly imageBytes: number
  /** Width times height, when the network caps it. Mastodon caps GIFs far lower than other images. */
  readonly imagePixels: number | null
  readonly gifPixels: number | null
  /** Width over height the network takes, when it limits the shape. */
  readonly imageAspect?: { readonly min: number; readonly max: number; readonly label: string }
  /** Images and videos may share one post, as a carousel of up to `maxImages` items (Instagram). One video alone stays a video post. */
  readonly mixedMedia?: boolean
  /** The text limit of a post with images, when it differs from `maxChars` (TikTok's photo description). */
  readonly photoMaxChars?: number
  /** The text limit of a post with a video, when it differs from `maxChars` (Telegram's caption). */
  readonly videoMaxChars?: number
  /** Null when PostJr cannot post video to the network. Every supported network takes one video, alone. */
  readonly video: VideoRules | null
}

/**
 * The composer turns every image into a JPEG that fits each supported
 * network: the long side capped, and bytes under the strictest limit
 * (Bluesky's 976 KB). Media is processed in the browser, never in the Worker.
 */
export const IMAGE_TARGET = { maxSide: 2048, maxBytes: 976 * 1024, mime: "image/jpeg" } as const

/**
 * The frame TikTok takes a photo in, either way round: the long side up to `long`, the short side up to `short`.
 * The composer's images are larger, so PostJr serves TikTok a JPEG scaled to fit (never enlarged) instead of refusing them.
 */
export const TIKTOK_PHOTO_FIT = { long: 1920, short: 1080 } as const

/** The size an image is scaled down to so it fits `fit` either way round with its aspect kept, or null when it already fits. */
export const fitSizeFor = (fit: { readonly long: number; readonly short: number }, width: number, height: number) => {
  const scale = Math.min(1, fit.long / Math.max(width, height), fit.short / Math.min(width, height))

  return scale < 1 ? { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) } : null
}

/** The longest side, in pixels, of the JPEG the description model sees. The composer makes one this size; the server resizes any larger one. */
export const DESCRIBE_MAX_SIDE = 1024

/**
 * The composer's video output: H.264 and AAC in MP4, within maxSide on the
 * long side and maxShortSide on the short side (what the networks display).
 * maxBytes keeps one upload under the Workers Free request body limit (100 MB),
 * so it is also the largest video the API accepts.
 */
export const VIDEO_TARGET = { maxSide: 1920, maxShortSide: 1080, maxBytes: 95_000_000, mime: "video/mp4" } as const

/** Video types the API stores. The composer always produces MP4; agents may also send QuickTime. */
export const VIDEO_MIME_TYPES: ReadonlySet<string> = new Set(["video/mp4", "video/quicktime"])
export const IMAGE_MIME_TYPES: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"])

export const MASTODON_DEFAULTS: MastodonInstanceLimits = {
  maxChars: 500,
  maxImages: 4,
  urlLength: 23,
  imageBytes: 16 * 1024 * 1024,
  imagePixels: 7680 * 4320,
  videoBytes: 99 * 1024 * 1024,
  videoPixels: 3840 * 2160,
}

export const rulesFor = (network: Network, mastodon: MastodonInstanceLimits = MASTODON_DEFAULTS): NetworkRules => {
  switch (network) {
    case "bluesky":
      return {
        label: "Bluesky",
        maxChars: 300,
        length: graphemes,
        extra: (text) => (utf8Bytes(text) > 3000 ? "Bluesky allows at most 3000 bytes." : undefined),
        maxImages: 4,
        requiresMedia: false,
        imageBytes: 976 * 1024,
        imagePixels: null,
        gifPixels: null,
        // The video service's limits (app.bsky.embed.video and social-app, 2026-08).
        video: { maxBytes: 300_000_000, maxDurationMs: 10 * 60_000, maxPixels: null },
      }
    case "mastodon":
      return {
        label: "Mastodon",
        maxChars: mastodon.maxChars,
        length: (text) => mastodonLength(text, mastodon.urlLength),
        maxImages: mastodon.maxImages,
        requiresMedia: false,
        imageBytes: mastodon.imageBytes,
        imagePixels: mastodon.imagePixels,
        // Attachmentable::GIF_MATRIX_LIMIT in Mastodon's source; the instance API does not report it.
        gifPixels: 1280 * 720,
        video: { maxBytes: mastodon.videoBytes, maxDurationMs: null, maxPixels: mastodon.videoPixels },
      }
    case "fake":
      return {
        label: "Test network",
        maxChars: 500,
        length: graphemes,
        maxImages: 4,
        requiresMedia: false,
        imageBytes: 5 * 1024 * 1024,
        imagePixels: null,
        gifPixels: null,
        video: { maxBytes: 50_000_000, maxDurationMs: 60_000, maxPixels: 1920 * 1080 },
      }
    case "threads":
      // Threads API, posts and media specifications (developers.facebook.com, 2026-11).
      return {
        label: "Threads",
        maxChars: 500,
        length: graphemes,
        extra: (text) => (linkCount(text) > 5 ? "Threads allows at most 5 links in a post." : undefined),
        // A carousel takes 2 to 20 images, videos or a mix of both.
        maxImages: 20,
        requiresMedia: false,
        imageMimes: new Set(["image/jpeg", "image/png"]),
        imageBytes: 8 * 1024 * 1024,
        imagePixels: null,
        gifPixels: null,
        video: { maxBytes: VIDEO_TARGET.maxBytes, maxDurationMs: 5 * 60_000, maxPixels: null },
      }
    case "instagram":
      // Instagram Platform, IG User media reference and content publishing guide (developers.facebook.com, 2026-11).
      return {
        label: "Instagram",
        maxChars: 2200,
        // Meta does not say what it counts; UTF-16 units never undercount.
        length: (text) => text.length,
        extra: (text) =>
          hashtagCount(text) > 30 ? "Instagram allows at most 30 hashtags." : instagramMentionCount(text) > 20 ? "Instagram allows at most 20 @mentions." : undefined,
        // A carousel takes up to 20 images, videos or a mix of both; reels cannot join one.
        maxImages: 20,
        mixedMedia: true,
        requiresMedia: true,
        imageMimes: new Set(["image/jpeg"]),
        imageBytes: 8 * 1024 * 1024,
        // Instagram scales widths into 320-1440 pixels itself.
        imagePixels: null,
        gifPixels: null,
        imageAspect: { min: 4 / 5, max: 1.91, label: "4:5 to 1.91:1" },
        // One video alone is posted as a Reel; with other media it is a carousel item.
        video: { maxBytes: VIDEO_TARGET.maxBytes, maxDurationMs: 15 * 60_000, minDurationMs: 3000, maxPixels: null },
      }
    case "tiktok":
      // Content Posting API: Direct Post, Photo, Upload and the media transfer guide (developers.tiktok.com, 2026-11).
      return {
        label: "TikTok",
        // TikTok counts the title in UTF-16 runes: a video's title 2200, a photo post's description 4000.
        maxChars: 2200,
        photoMaxChars: 4000,
        length: (text) => text.length,
        // A photo post takes 35; a post holds LIMITS.media.
        maxImages: 35,
        requiresMedia: true,
        imageMimes: new Set(["image/jpeg", "image/webp"]),
        imageBytes: 20 * 1024 * 1024,
        imagePixels: null,
        gifPixels: null,
        // Every creator may post 3 minutes, some up to 10; the publisher checks the account's own limit.
        video: { maxBytes: VIDEO_TARGET.maxBytes, maxDurationMs: 10 * 60_000, minSide: 360, maxPixels: null },
      }
    case "x":
      // X API v2: create post, media upload, counting characters and the self-serve limits (docs.x.com, 2026-11).
      return {
        label: "X",
        // X Premium allows 25,000; PostJr keeps every account's limit.
        maxChars: 280,
        length: xLength,
        extra: (text) => (cashtagCount(text) > 1 ? "X allows one $cashtag in a post made through its API." : undefined),
        maxImages: 4,
        requiresMedia: false,
        // An animated GIF has to go alone, as tweet_gif; PostJr sends every image as tweet_image.
        imageMimes: new Set(["image/jpeg", "image/png", "image/webp"]),
        imageBytes: 5_000_000,
        imagePixels: null,
        gifPixels: null,
        // Accounts without Premium post videos up to 20 minutes. X's 0.5-second minimum fails cleanly at finalize.
        video: { maxBytes: VIDEO_TARGET.maxBytes, maxDurationMs: 20 * 60_000, maxPixels: null },
      }
    case "linkedin":
      // LinkedIn Posts, Images and Videos APIs and the little text format (learn.microsoft.com, 2026-11).
      return {
        label: "LinkedIn",
        maxChars: 3000,
        length: linkedinLength,
        // multiImage takes 2 to 20.
        maxImages: 20,
        requiresMedia: false,
        imageMimes: new Set(["image/jpeg", "image/png", "image/gif"]),
        // LinkedIn documents a pixel cap and no byte cap; this is PostJr's own.
        imageBytes: 8 * 1024 * 1024,
        imagePixels: 36_152_320,
        gifPixels: 36_152_320,
        video: { maxBytes: VIDEO_TARGET.maxBytes, maxDurationMs: 30 * 60_000, minDurationMs: 3000, maxPixels: null },
      }
    case "youtube":
      // YouTube Data API: videos.insert and the resumable upload protocol (developers.google.com/youtube/v3, 2026-11).
      // A Short is a vertical or square video of up to 3 minutes; there is no separate Shorts endpoint.
      return {
        label: "YouTube Shorts",
        // The description takes 5,000 bytes (checked in `extra`); the counter counts UTF-16 units, which never undercount.
        maxChars: YOUTUBE_DESCRIPTION_BYTES,
        length: (text) => text.length,
        extra: (text) =>
          /[<>]/.test(text) ? "YouTube does not allow < or > in a title or description."
          : utf8Bytes(text) > YOUTUBE_DESCRIPTION_BYTES ? `YouTube allows descriptions up to ${YOUTUBE_DESCRIPTION_BYTES} bytes; this has ${utf8Bytes(text)}.`
          : undefined,
        maxImages: 0,
        requiresMedia: true,
        imageBytes: 0,
        imagePixels: null,
        gifPixels: null,
        video: { maxBytes: VIDEO_TARGET.maxBytes, maxDurationMs: YOUTUBE_SHORT_MAX_MS, maxPixels: null, squareOrTaller: true },
      }
    case "discord":
      // Discord Create Message and the API reference's upload limits (docs.discord.com/developers, 2026-11).
      return {
        label: "Discord",
        // content is limited to 2000 characters; UTF-16 units never undercount.
        maxChars: 2000,
        length: (text) => text.length,
        // The docs set 10 attachments per message, 20 MiB per file and 25 MiB per request. The image cap is PostJr's own: ten of them fit the request.
        maxImages: 10,
        requiresMedia: false,
        imageBytes: 2 * 1024 * 1024,
        imagePixels: null,
        gifPixels: null,
        video: { maxBytes: 20_000_000, maxDurationMs: null, maxPixels: null },
      }
    case "telegram":
      // Telegram Bot API: sendMessage, sendPhoto, sendVideo, sendMediaGroup and "Sending files" (core.telegram.org/bots/api, 2026-11).
      return {
        label: "Telegram",
        maxChars: TELEGRAM_TEXT_MAX,
        // The API counts after entity parsing; PostJr sends no parse_mode, so UTF-16 units never undercount.
        length: (text) => text.length,
        // An album takes 2 to 10 photos; one photo or one video goes alone.
        maxImages: 10,
        requiresMedia: false,
        photoMaxChars: TELEGRAM_CAPTION_MAX,
        videoMaxChars: TELEGRAM_CAPTION_MAX,
        // A photo upload is at most 10 MB, and its width to height ratio at most 20.
        imageBytes: 10 * 1024 * 1024,
        imagePixels: null,
        gifPixels: null,
        imageAspect: { min: 1 / 20, max: 20, label: "1:20 to 20:1" },
        // A bot uploads at most 50 MB.
        video: { maxBytes: TELEGRAM_VIDEO_BYTES, maxDurationMs: null, maxPixels: null },
      }
    case "pinterest":
      // Pinterest API v5: create Pin, media upload and Pin specs (developers.pinterest.com, help.pinterest.com, 2026-11).
      return {
        label: "Pinterest",
        // The description is what the counter measures; the title is cut, never refused (see `pinterestPin`).
        maxChars: PINTEREST_DESCRIPTION_MAX,
        length: (text) => pinterestPin(text).description.length,
        extra: (text) => ((pinterestPin(text).link?.length ?? 0) > PINTEREST_LINK_MAX ? `Pinterest allows a link of up to ${PINTEREST_LINK_MAX} characters.` : undefined),
        maxImages: PINTEREST_CAROUSEL_MAX,
        requiresMedia: true,
        imageMimes: new Set(["image/jpeg", "image/png"]),
        imageBytes: 20 * 1024 * 1024,
        imagePixels: null,
        gifPixels: null,
        video: { maxBytes: VIDEO_TARGET.maxBytes, maxDurationMs: 15 * 60_000, minDurationMs: 4000, maxPixels: null },
      }
    case "slack":
      // chat.postMessage and the block reference (docs.slack.dev, 2026-11): the text rides in a section block, which takes 3,000
      // characters. Images go up as files and show as image blocks (PNG, JPEG, GIF).
      return {
        label: "Slack",
        maxChars: 3000,
        length: (text) => text.length,
        maxImages: 10,
        requiresMedia: false,
        imageMimes: new Set(["image/jpeg", "image/png", "image/gif"]),
        imageBytes: 20 * 1024 * 1024,
        imagePixels: null,
        gifPixels: null,
        video: null,
      }
    case "reddit":
      // Reddit Data API: POST /api/submit and the post requirements (reddit.com/dev/api, 2026-11). Reddit documents no image size cap; 20 MB is PostJr's own.
      return {
        label: "Reddit",
        // A text post's body takes 40,000 characters; the title (the first line) takes 300.
        maxChars: REDDIT_BODY_MAX,
        length: (text) => text.length,
        extra: (text) =>
          redditTitle(text) === "" ? "A Reddit post needs a title: start the text with it."
          : redditTitle(text).length > REDDIT_TITLE_MAX ? `A Reddit title allows ${REDDIT_TITLE_MAX} characters; the first line has ${redditTitle(text).length}. Keep it short and put the rest on the next line.`
          : undefined,
        // One image, posted as an image post. A gallery needs a different endpoint; video needs a poster image PostJr does not make.
        maxImages: 1,
        requiresMedia: false,
        imageMimes: new Set(["image/jpeg", "image/png", "image/gif"]),
        imageBytes: 20 * 1024 * 1024,
        imagePixels: null,
        gifPixels: null,
        video: null,
      }
  }
}

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`)
const minutes = (ms: number) => (ms % 60_000 !== 0 ? `${Math.round(ms / 1000)} seconds` : ms === 60_000 ? "1 minute" : `${ms / 60_000} minutes`)

export const EMPTY_POST = "Write something or attach media."

/** The most characters a post may have: a post with images may have its own limit (TikTok's photo description). */
export const charLimit = (rules: NetworkRules, hasImages: boolean) => (hasImages && rules.photoMaxChars !== undefined ? rules.photoMaxChars : rules.maxChars)

export const validateVariant = (rules: NetworkRules, text: string, media: ReadonlyArray<MediaFacts>): ReadonlyArray<string> => {
  const problems: Array<string> = []
  const images = media.filter((m) => m.kind === "image")
  const videos = media.filter((m) => m.kind === "video")
  const length = rules.length(text)

  if (text.trim().length === 0 && media.length === 0) problems.push(EMPTY_POST)

  const limit = charLimit(rules, images.length > 0)

  if (length > limit) problems.push(`${rules.label} allows ${limit} characters; this has ${length}.`)
  else if (rules.videoMaxChars !== undefined && videos.length > 0 && length > rules.videoMaxChars) problems.push(`${rules.label} allows ${rules.videoMaxChars} characters with a video; this has ${length}.`)
  const extra = rules.extra?.(text)

  if (extra) problems.push(extra)

  if (images.length > rules.maxImages) problems.push(rules.maxImages === 0 ? `${rules.label} takes video only.` : `${rules.label} allows ${rules.maxImages} images.`)
  // A network that takes no images has said so above; format, size and shape limits for them would only repeat it.
  const imageChecks = rules.maxImages === 0 ? [] : images
  const accepted = rules.imageMimes

  if (accepted && imageChecks.some((i) => !accepted.has(i.mime))) {
    problems.push(`${rules.label} takes ${[...accepted].map((m) => m.slice("image/".length).toUpperCase()).join(" or ")} images.`)
  }

  const heavy = imageChecks.find((i) => i.bytes > rules.imageBytes)

  if (heavy) problems.push(`${rules.label} allows images up to ${size(rules.imageBytes)}; one is ${size(heavy.bytes)}.`)

  const tooBig = imageChecks.find((i) => {
    const cap = i.mime === "image/gif" ? rules.gifPixels : rules.imagePixels

    return cap !== null && i.width * i.height > cap
  })

  if (tooBig) problems.push(`${rules.label} does not take a ${tooBig.width}×${tooBig.height} ${tooBig.mime === "image/gif" ? "GIF" : "image"}; make it smaller.`)
  const aspect = rules.imageAspect
  const outsideAspect = aspect && imageChecks.find((i) => i.width / i.height < aspect.min || i.width / i.height > aspect.max)

  if (aspect && outsideAspect) problems.push(`${rules.label} takes images from ${aspect.label}; one is ${outsideAspect.width}×${outsideAspect.height}.`)

  if (videos.length > 0) {
    const v = rules.video

    if (!v) problems.push(`PostJr cannot post video to ${rules.label} yet.`)
    else {
      if (rules.mixedMedia) {
        if (media.length > rules.maxImages) problems.push(`${rules.label} allows ${rules.maxImages} images and videos in one post.`)
      } else if (videos.length > 1 || images.length > 0) problems.push(`${rules.label} takes one video on its own, without other media.`)

      for (const video of videos) {
        if (video.bytes > v.maxBytes) problems.push(`${rules.label} allows videos up to ${size(v.maxBytes)}; this one is ${size(video.bytes)}.`)

        if (v.squareOrTaller && video.width > video.height) problems.push(`${rules.label} needs a vertical or square video${v.maxDurationMs === null ? "" : `, up to ${minutes(v.maxDurationMs)}`}; this one is ${video.width}×${video.height}.`)

        if (v.maxDurationMs !== null && (video.durationMs ?? 0) > v.maxDurationMs) problems.push(`${rules.label} allows videos up to ${minutes(v.maxDurationMs)}.`)

        if (v.minDurationMs !== undefined && (video.durationMs ?? 0) < v.minDurationMs) problems.push(`${rules.label} needs videos of at least ${minutes(v.minDurationMs)}.`)

        if (v.minSide !== undefined && Math.min(video.width, video.height) < v.minSide) problems.push(`${rules.label} needs videos at least ${v.minSide} pixels on each side; this one is ${video.width}×${video.height}.`)

        if (v.maxPixels !== null && video.width * video.height > v.maxPixels) problems.push(`${rules.label} allows videos up to ${v.maxPixels.toLocaleString("en")} pixels per frame; this one is ${video.width}×${video.height}.`)
      }
    }
  }

  if (rules.requiresMedia && media.length === 0) problems.push(`${rules.label} needs ${rules.maxImages === 0 ? "a video" : "an image or a video"}.`)

  return problems
}
