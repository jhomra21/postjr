import { Context, Schema } from "effect"
import { ABUSE } from "./abuse.ts"
import { IMAGE_MODEL_IDS, IMAGE_MODELS, IMAGE_PROMPT_MAX, IMAGES_PER_DAY } from "./images.ts"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, OpenApi } from "effect/http-api"
import { metricsReported, Networks, readableOn, TikTokModes, TikTokPrivacyLevels, VIDEO_TARGET, YouTubePrivacyLevels } from "./networks.ts"
import { DeletionStates, PublicationStates } from "./publication.ts"
import { BillingStatuses, GRACE_DAYS, Intervals, METRICS_REFRESH_WORDS, PlanIds, PLANS, TRIAL_DAYS, TRIAL_DESCRIPTIONS_PER_DAY, TRIAL_POSTS_PER_DAY } from "./billing.ts"
import { RepeatRule } from "./recurrence.ts"
import { excerpt } from "./text.ts"

// ---------------------------------------------------------------- errors

export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", { message: Schema.String }, { httpApiStatus: 401 }) {}

/** Signed in, but this kind of credential may not do this (an API key managing API keys). */
export class Forbidden extends Schema.TaggedError<Forbidden>()("Forbidden", { message: Schema.String }, { httpApiStatus: 403 }) {}

export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", { message: Schema.String }, { httpApiStatus: 404 }) {}

export class Conflict extends Schema.TaggedError<Conflict>()("Conflict", { message: Schema.String }, { httpApiStatus: 409 }) {}

export class Invalid extends Schema.TaggedError<Invalid>()(
  "Invalid",
  { message: Schema.String, problems: Schema.optional(Schema.Record(Schema.String, Schema.Array(Schema.String))) },
  { httpApiStatus: 422 },
) {}

/** A list parameter the list cannot read, such as a cursor it did not give out. */
export class BadRequest extends Schema.TaggedError<BadRequest>()("BadRequest", { message: Schema.String }, { httpApiStatus: 400 }) {}

export class TooLarge extends Schema.TaggedError<TooLarge>()("TooLarge", { message: Schema.String }, { httpApiStatus: 413 }) {}

/** A request budget (a minute's requests, a day's posts or uploads, the review and support limits) is spent. `retryAfter` is whole seconds until a retry can succeed, also sent as the Retry-After header. */
export class TooManyRequests extends Schema.TaggedError<TooManyRequests>()("TooManyRequests", { message: Schema.String, retryAfter: Schema.Finite }, { httpApiStatus: 429 }) {}

/** Networks whose accounts connect through the network's own consent page. */
export const OAuthNetwork = Schema.Literals(["threads", "instagram", "tiktok", "x", "linkedin", "youtube", "discord", "pinterest", "slack"])

/** The network refused a request made for the owner: a connect attempt (bad password, unknown instance), or reading an account's options. */
export class ConnectFailed extends Schema.TaggedError<ConnectFailed>()("ConnectFailed", { message: Schema.String }, { httpApiStatus: 400 }) {}

/** The plan does not allow this: `reason` says whether it is missing, lapsed (past_due after its grace, canceled) or full (account_limit), or a post to more accounts than the plan sends to (post_limit), or more different accounts than the free trial allows (trial_limit). Nothing was changed. */
export class PlanRequired extends Schema.TaggedError<PlanRequired>()(
  "PlanRequired",
  { message: Schema.String, reason: Schema.Literals(["no_plan", "past_due", "canceled", "account_limit", "post_limit", "trial_limit"]) },
  { httpApiStatus: 402 },
) {}

/** Stripe did not answer, or refused a call PostJr made for the owner. */
export class BadGateway extends Schema.TaggedError<BadGateway>()("BadGateway", { message: Schema.String }, { httpApiStatus: 502 }) {}

// ---------------------------------------------------------------- models

export const Network = Schema.Literals(Networks)
export const PublicationState = Schema.Literals(PublicationStates)
export const DeletionState = Schema.Literals(DeletionStates)

/** none: never shared; waiting: shared, no decision for the current revision; an edit puts a decision back to waiting. */
export const ReviewState = Schema.Literals(["none", "waiting", "approved", "changes_requested"])

export const ChannelStatus = Schema.Literals(["active", "needs_reconnect", "disconnected"])
const Nullable = Schema.NullOr
const Millis = Schema.Finite

export const Me = Schema.Struct({
  userId: Schema.String,
  email: Schema.String,
  /** Proven by a verification link; a GitHub or Google sign-in with this email can then join the account. */
  emailVerified: Schema.Boolean,
  name: Schema.String,
  workspaceId: Schema.String,
  workspaceName: Schema.String,
  /** Networks this workspace cannot connect yet because the network has not approved PostJr's app (NETWORKS_IN_REVIEW); shown as "Awaiting approval". Empty for a review workspace. */
  inReview: Schema.Array(Schema.String),
})

/** Per-network limits, already resolved for a channel (Mastodon reads them from its instance). */
export const ChannelLimits = Schema.Struct({
  maxChars: Schema.Finite,
  maxImages: Schema.Finite,
  urlLength: Schema.Finite,
  imageBytes: Schema.Finite,
  /** Width times height; null means no cap. */
  imagePixels: Schema.NullOr(Schema.Finite),
  videoBytes: Schema.Finite,
  videoPixels: Schema.NullOr(Schema.Finite),
})

export const Channel = Schema.Struct({
  id: Schema.String,
  network: Network,
  handle: Schema.String,
  displayName: Nullable(Schema.String),
  avatarUrl: Nullable(Schema.String),
  instanceDomain: Nullable(Schema.String),
  status: ChannelStatus,
  lastCheckedAt: Nullable(Millis),
  lastError: Nullable(Schema.String),
  /** The day the sign-in ends, on networks that cannot renew it (LinkedIn); null elsewhere. */
  reconnectBy: Nullable(Millis),
  /** False for a TikTok account connected before PostJr asked for the permissions to read its numbers (it must reconnect); true elsewhere. */
  readsNumbers: Schema.Boolean,
  limits: ChannelLimits,
})

export type Channel = typeof Channel.Type

/**
 * What one request may carry. The networks' own rules judge each copy; these
 * only keep a request from being unbounded, so each is generous for every
 * network. A request over one fails to decode (400), and the OpenAPI document
 * and the MCP tools state it as maxLength.
 */
export const LIMITS = {
  /** Mastodon servers set their own cap, some well past X Premium's 25,000. */
  textChars: 100_000,
  /** Bluesky takes 2,000, X and Instagram 1,000, and Mastodon servers set their own. */
  altChars: 5_000,
  /** Most networks take 4 images or 1 video; Instagram, Threads and LinkedIn take 20, TikTok 35, and a Mastodon server may allow more. */
  media: 32,
  /** Channels one post, variant list, schedule or group names: a workspace has a few. */
  channels: 100,
  nameChars: 200,
  /** An account's handle as a network gives it: a Mastodon `@user@server` can reach 320. Longer is clamped when the account is saved. */
  handleChars: 320,
  /** An account's display name; longer is clamped when the account is saved. */
  displayNameChars: 100,
  /** Parts after the first in one thread. */
  threadParts: 24,
  /** Longest wait before a thread part: 7 days. */
  threadDelayMinutes: 7 * 24 * 60,
  /** Most likes or replies a later part can wait for. */
  partCount: 1_000_000,
} as const

export { ABUSE }

export const NO_ALT_TEXT = "Every image and video needs alt text."

const Text = Schema.String.check(Schema.isMaxLength(LIMITS.textChars))
const Name = Schema.NonEmptyString.check(Schema.isMaxLength(LIMITS.nameChars))
const ChannelIds = Schema.Array(Schema.String).check(Schema.isMaxLength(LIMITS.channels))

export const MediaRef = Schema.Struct({ assetId: Schema.String, alt: Schema.optional(Schema.String.check(Schema.isMaxLength(LIMITS.altChars))) })

export type MediaRef = typeof MediaRef.Type

export const MediaKind = Schema.Literals(["image", "video"])

const Delay = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: LIMITS.threadDelayMinutes }))
const CountGate = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: LIMITS.partCount }))

/** When a later part goes: right away (all omitted), after a wait, or once the first post has this many likes or replies. */
export const PartTiming = Schema.Struct({
  /** Minutes to wait after the part before this one is on the network; 0 or omitted sends it right after. With a count below, the wait comes before the first look at the count. */
  delayMinutes: Schema.optional(Delay),
  /** Wait until the first post has this many likes. Offered where PostJr can read the count (PART_COUNTS). Given up after 7 days. */
  minLikes: Schema.optional(CountGate),
  /** Wait until the first post has this many replies from other people (the author's own earlier parts are not counted), where PART_COUNTS lists replies. With minLikes, either one starts the part. */
  minReplies: Schema.optional(CountGate),
})

/** A follow-up part of a thread: its own text and media, sent as a reply to the part before it (a comment on Instagram). */
export const ThreadPart = Schema.Struct({
  body: Text,
  media: Schema.optional(Schema.Array(MediaRef).check(Schema.isMaxLength(LIMITS.media))),
  ...PartTiming.fields,
})

export type ThreadPart = typeof ThreadPart.Type

/** The follow-up parts, in order; part 1 is the post's own body and media. */
const Thread = Schema.Array(ThreadPart).check(Schema.isMaxLength(LIMITS.threadParts))

export const Media = Schema.Struct({
  id: Schema.String,
  kind: MediaKind,
  mime: Schema.String,
  bytes: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  /** Video only. */
  durationMs: Nullable(Millis),
  url: Schema.String,
  /** Present only on an image PostJr generated: the model's id and the prompt it was given. */
  generated: Schema.optional(Schema.Struct({ model: Schema.String, prompt: Schema.String })),
})

export const TikTokPrivacy = Schema.Literals(TikTokPrivacyLevels)

export const TikTokSettings = Schema.Struct({
  mode: Schema.optional(Schema.Literals(TikTokModes)),
  privacy: Schema.optional(TikTokPrivacy),
  title: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  allowComment: Schema.optional(Schema.Boolean),
  allowDuet: Schema.optional(Schema.Boolean),
  allowStitch: Schema.optional(Schema.Boolean),
  yourBrand: Schema.optional(Schema.Boolean),
  brandedContent: Schema.optional(Schema.Boolean),
  aiGenerated: Schema.optional(Schema.Boolean),
  autoAddMusic: Schema.optional(Schema.Boolean),
}).annotate({
  description: "Required for a TikTok channel. What the post carries decides its kind: one video is a video post, images (JPEG, WebP or PNG, 20 MB each, up to 35 by API; the post holds up to 32) are a photo carousel. PostJr serves TikTok each photo scaled to fit 1080p, never enlarged, and a PNG as a JPEG, so larger images are accepted. "
    + "`mode` is \"direct\" (default: posts to the profile; needs the video.publish permission) or \"inbox\" (uploads a draft to the creator's TikTok inbox; needs video.upload; the creator must open TikTok and finish it, so nothing is posted by PostJr, "
    + "the copy ends published with `inbox: true`, and a video's text is not sent because TikTok takes none for inbox videos: the published copy carries `captionToPaste`, the words for the person to paste in TikTok). "
    + "For a direct post `privacy` is required and has no default: choose one of the account's privacyOptions (GET /v1/channels/:id/tiktok); an inbox draft takes none of the choices below, the creator makes them in TikTok. "
    + "Comments, Duet (video only), Stitch (video only), the brand disclosures (`yourBrand`: promotes yourself; `brandedContent`: promotes a third party, which cannot be SELF_ONLY) "
    + "and the AI-generated label are off unless true. `autoAddMusic` (photo posts in direct mode only, off unless true) has TikTok pick a track for the photos; in inbox mode the creator picks music in TikTok. For a photo post the text is the description (4000 characters) and `title` the title (up to 90, optional). "
    + "Scheduling a direct TikTok post records your agreement to TikTok's Music Usage Confirmation, and with brandedContent its Branded Content Policy.",
})

export const YouTubeSettings = Schema.Struct({
  privacy: Schema.optional(Schema.Literals(YouTubePrivacyLevels)),
  madeForKids: Schema.optional(Schema.Boolean),
  title: Schema.optional(Schema.String),
}).annotate({
  description: "Required for a YouTube Shorts channel, which posts one vertical or square video of up to 3 minutes (no images, no threads: later parts are left out). "
    + "`privacy` (public, unlisted or private) and `madeForKids` (YouTube's selfDeclaredMadeForKids, true or false) have no defaults: choose both. "
    + "`title` is the video's title (1 to 100 characters, no < or >; one that does not fit is refused, never cut); without it the title is the post's first line, cut to 100 characters. "
    + "The description is the whole text (up to 5,000 bytes, no < or >). By posting to YouTube the person confirms they have the rights to the video and that it follows YouTube's Terms of Service and Community Guidelines. PostJr adds no #Shorts tag.",
})

export const PinterestSettings = Schema.Struct({
  boardId: Schema.optional(Schema.String.check(Schema.isPattern(/^\d{1,30}$/))),
  boardSectionId: Schema.optional(Nullable(Schema.String.check(Schema.isPattern(/^\d{1,30}$/)))),
}).annotate({
  description: "Required for a Pinterest account, which posts one Pin: an image, a carousel of 2 to 5 images, or one video (4 seconds to 15 minutes; no thread, later parts are left out). "
    + "`boardId` has no default: choose one of the account's boards (GET /v1/channels/:id/pinterest/boards); `boardSectionId` optionally names one of that board's sections. "
    + "The title is the post's first line (cut to 100 characters). The description (up to 800) is the lines after the first line when it fits the title, otherwise the whole text. The Pin's link is the first http(s) address in the text. The alt text is the image's.",
})

/** What a TikTok account may post: read from TikTok before each post, as TikTok requires. */
export const TikTokCreator = Schema.Struct({
  nickname: Schema.String,
  username: Schema.String,
  privacyOptions: Schema.Array(TikTokPrivacy),
  /** False when PostJr's TikTok app is not audited yet and the account is public, so TikTok refuses every direct post; use mode "inbox" or make the account private. */
  canPostDirect: Schema.Boolean,
  commentDisabled: Schema.Boolean,
  duetDisabled: Schema.Boolean,
  stitchDisabled: Schema.Boolean,
  maxDurationSec: Schema.Finite,
  /** Whether the account gave PostJr video.upload, which `mode: "inbox"` needs. When false, reconnect the account and allow it. */
  canInbox: Schema.Boolean,
})

/** The channels of a Discord server the PostJr bot can post in, for the owner to choose from after adding the bot. */
export const DiscordChoices = Schema.Struct({
  server: Schema.String,
  channels: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String, added: Schema.Boolean })),
})

export const Variant = Schema.Struct({
  channelId: Schema.String,
  /** null means the post's shared text. */
  body: Nullable(Text),
  /** This account's own media, with the same limits as the post's. Omitted or null means the post's shared media; an empty list means no media for this account. */
  media: Schema.optional(Nullable(Schema.Array(MediaRef).check(Schema.isMaxLength(LIMITS.media)))),
  tiktok: Schema.optional(TikTokSettings),
  youtube: Schema.optional(YouTubeSettings),
  pinterest: Schema.optional(PinterestSettings),
  /** An X channel only: the X Community every post of this account goes to. The community's link (https://x.com/i/communities/<id>) or its number; saved as the number. Omitted or null: no community. */
  xCommunityId: Schema.optional(Nullable(Schema.String.check(Schema.isMaxLength(200)))),
  /** When this account's later parts go; replaces every part's own timing for this account. Omitted or null: each part's own. */
  later: Schema.optional(Nullable(PartTiming)),
})

export const Attempt = Schema.Struct({
  id: Schema.String,
  startedAt: Millis,
  finishedAt: Nullable(Millis),
  outcome: Nullable(Schema.String),
  httpStatus: Nullable(Schema.Finite),
  providerCode: Nullable(Schema.String),
  detail: Nullable(Schema.String),
})

export const SeriesState = Schema.Literals(["active", "ended", "cancelled", "stopped"])

/** The series a publication belongs to, when its post is one occurrence of a repeating post. */
export const SeriesRef = Schema.Struct({ id: Schema.String, state: SeriesState, rule: RepeatRule })

const Count = Nullable(Schema.Finite)

/** What a network said about a post; null for a number the network does not report, which is not the same as 0. */
const MetricValues = { views: Count, likes: Count, replies: Count, reposts: Count, quotes: Count, saves: Count }

/** The latest numbers read for a copy, and when the next read is due (null once reads have ended). */
export const PostMetrics = Schema.Struct({ readAt: Millis, nextReadAt: Nullable(Millis), ...MetricValues })

export const Publication = Schema.Struct({
  id: Schema.String,
  postId: Schema.String,
  series: Nullable(SeriesRef),
  channelId: Schema.String,
  network: Network,
  handle: Schema.String,
  revision: Schema.Finite,
  /** The first part's text. */
  text: Schema.String,
  /** Parts this copy sends: 1 for a plain post, more for a thread on a network that sends threads. */
  partCount: Schema.Finite,
  /** The parts already on the network, in order (index counts from 1): after a failure, the retry sends the parts that are not here. Empty for a plain post. */
  parts: Schema.Array(Schema.Struct({ index: Schema.Finite, externalId: Schema.String, externalUrl: Schema.String })),
  /** When each part goes, part 1 first (it names no wait): a number of minutes after the part before it, or a count of the first post's likes or replies to wait for. */
  partPlan: Schema.Array(Schema.Struct({ delayMinutes: Schema.Finite, minLikes: Nullable(Schema.Finite), minReplies: Nullable(Schema.Finite) })),
  /** Parts after the first are comments on the post (Instagram), not replies. */
  comments: Schema.Boolean,
  /** Looks at the first post's counts so far, while a part waits for them. */
  gateChecks: Schema.Finite,
  /** Why the rest of a thread was not sent ("Did not reach 50 likes in 7 days"); the copy is published all the same. */
  partsNote: Nullable(Schema.String),
  dueAt: Millis,
  state: PublicationState,
  /** True on a published TikTok copy that was sent to the creator's inbox as a draft: TikTok has it, but nothing is posted until the creator finishes it in the TikTok app. False until the copy is published; before then `sendsAsDraft` says whether it will go as a draft. Read it with `state`; never call such a copy posted. */
  inbox: Schema.Boolean,
  /** A thread with some parts on the network that waits to send the next one (its delay, or a retry): `dueAt` is when that part goes, and the post is not published until the last is out. State stays "scheduled". */
  betweenParts: Schema.Boolean,
  /** Set once deleting the published post from its network is requested. */
  deletion: Nullable(DeletionState),
  attemptCount: Schema.Finite,
  externalId: Nullable(Schema.String),
  externalUrl: Nullable(Schema.String),
  errorCode: Nullable(Schema.String),
  errorMessage: Nullable(Schema.String),
  /** The network refused this post's content (its media or text): sending it again unchanged fails the same way, so the next step is to edit it. False for a timeout, a rate limit, a lost connection or a refused account. */
  contentRejected: Schema.Boolean,
  /** Scheduled but waiting for its post's approval: not published until a reviewer approves, however late its time. */
  held: Schema.Boolean,
  /** Its post's review state, for lists that show a copy without the post. */
  review: ReviewState,
  /** The copy's saved settings send it as a draft: TikTok `mode: "inbox"` (the creator finishes it in TikTok) or YouTube `privacy: "private"` (the person finishes it in YouTube Studio). */
  sendsAsDraft: Schema.Boolean,
  /** On a TikTok video copy sent as a draft: the caption to paste in TikTok, because TikTok takes no text with a video draft. The post's text for this account, with short links when the post shortens links. Null otherwise. */
  captionToPaste: Nullable(Schema.String),
  /** Cancelling the copies due at this copy's time would leave the post with nothing sent, scheduled or repeating, so it returns to Drafts with its text and media. False while another time is still scheduled, anything went out, or the post repeats. */
  returnsToDrafts: Schema.Boolean,
  /** On a published TikTok draft: the id of a newer copy of the same post and account that is published or on its way. PostJr cannot see or delete the earlier draft in TikTok's inbox, so it stays there until the creator deletes it; this says only that a newer one was sent. Null otherwise, and again once the newer copy fails or is cancelled. */
  replacedBy: Nullable(Schema.String),
  /** Its post's first media, for lists that draw a thumbnail: the file is at `/v1/media/{id}/file`. */
  media: Nullable(Schema.Struct({ id: Schema.String, kind: Schema.Literals(["image", "video"]) })),
  /** The copy's latest numbers, or null when it has never been read (not published yet, on a network PostJr does not read, or the first read is not due). */
  metrics: Nullable(PostMetrics),
  /** When the copy went out, or null while it has not. A TikTok draft counts toward TikTok's limit of unfinished drafts from this time. */
  publishedAt: Nullable(Millis),
  updatedAt: Millis,
})

export type Publication = typeof Publication.Type

/** One account's numbers for the posts published in a range: the sum of each post's latest values, null where no post reported that number. */
export const AnalyticsAccount = Schema.Struct({
  channelId: Schema.String,
  network: Network,
  handle: Schema.String,
  /** Posts published in the range, and how many of them have been read at least once. */
  posts: Schema.Finite,
  read: Schema.Finite,
  ...MetricValues,
})

export const AnalyticsPost = Schema.Struct({
  publicationId: Schema.String,
  postId: Schema.String,
  channelId: Schema.String,
  network: Network,
  handle: Schema.String,
  /** The first part's text. */
  text: Schema.String,
  externalUrl: Nullable(Schema.String),
  publishedAt: Millis,
  ...PostMetrics.fields,
})

export const FollowerSeries = Schema.Struct({
  channelId: Schema.String,
  /** One point per UTC day the daily check read a count, oldest first. */
  points: Schema.Array(Schema.Struct({ day: Schema.String, followers: Schema.Finite })),
})

export const Analytics = Schema.Struct({
  from: Millis,
  to: Millis,
  accounts: Schema.Array(AnalyticsAccount),
  topByLikes: Schema.Array(AnalyticsPost),
  topByViews: Schema.Array(AnalyticsPost),
  followers: Schema.Array(FollowerSeries),
})

export const WaitForPublicationsInput = Schema.Struct({
  ids: Schema.NonEmptyArray(Schema.String).check(Schema.isMaxLength(50)),
  timeoutMs: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(25_000))),
})

export const WaitPublication = Schema.Struct({
  id: Schema.String,
  postId: Schema.String,
  channelId: Schema.String,
  state: PublicationState,
  /** True on a published TikTok copy sent to the creator's inbox as a draft: not posted until they finish it in TikTok. False until the copy is published. */
  inbox: Schema.Boolean,
  externalUrl: Nullable(Schema.String),
  error: Nullable(Schema.String),
})

export const WaitForPublicationsResult = Schema.Struct({
  done: Schema.Boolean,
  publications: Schema.Array(WaitPublication),
})

export const PublicationDetail = Schema.Struct({ ...Publication.fields, attempts: Schema.Array(Attempt) })

/** Compact agent-facing publication fields; full REST answers remain the default. */
export const PublicationBrief = Schema.Struct({
  id: Schema.String,
  postId: Schema.String,
  channelId: Schema.String,
  state: PublicationState,
  /** True on a published TikTok copy sent to the creator's inbox as a draft: not posted until they finish it in TikTok. False until the copy is published. */
  inbox: Schema.Boolean,
  deletion: Nullable(DeletionState),
  dueAt: Millis,
  held: Schema.Boolean,
  review: ReviewState,
  externalUrl: Nullable(Schema.String),
  errorCode: Nullable(Schema.String),
  errorMessage: Nullable(Schema.String),
  /** The first 80 characters of the copy's text, cut on a word; "" for a copy with no words. */
  excerpt: Schema.String,
})

export const PostBrief = Schema.Struct({
  id: Schema.String,
  /** The first 80 characters of the post's text, cut on a word; "" for a post with no words. */
  excerpt: Schema.String,
  publications: Schema.Array(PublicationBrief),
})

export const WaitForPublicationsBrief = Schema.Struct({
  done: Schema.Boolean,
  publications: Schema.Array(WaitPublication),
})

export const BriefView = Schema.Literal("brief").annotate({ description: "Return only ids, the first words of the text (excerpt), publication states, due times, external URLs, errors and actionable problems." })
export const View = Schema.optional(BriefView)

export const toBriefPublication = (publication: Publication) => ({
  id: publication.id,
  postId: publication.postId,
  channelId: publication.channelId,
  state: publication.state,
  inbox: publication.inbox,
  deletion: publication.deletion,
  dueAt: publication.dueAt,
  held: publication.held,
  review: publication.review,
  externalUrl: publication.externalUrl,
  errorCode: publication.errorCode,
  errorMessage: publication.errorMessage,
  excerpt: excerpt(publication.text),
})

export const toBriefWait = (result: typeof WaitForPublicationsResult.Type) => ({
  done: result.done,
  publications: result.publications.map(({ id, postId, channelId, state, inbox, externalUrl, error }) => ({ id, postId, channelId, state, inbox, externalUrl, error })),
})

/** A piece of media on the compose canvas, kept with the draft and not published. World pixels; z orders overlaps. */
export const CanvasMediaItem = Schema.Struct({ assetId: Schema.String, x: Schema.Finite, y: Schema.Finite, w: Schema.Finite, h: Schema.Finite, z: Schema.Int })
export const MAX_NOTE_CHARS = 10_000
export const MAX_NOTES = 24
export const MAX_NOTE_NAME = 200

/** A text file or canvas note kept with the draft. Its text joins the post text only while `attachedNotes` names it. */
export const Note = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  text: Schema.String,
})

export const CanvasNoteItem = Schema.Struct({ noteId: Schema.String, x: Schema.Finite, y: Schema.Finite, w: Schema.Finite, h: Schema.Finite, z: Schema.Int })
export const CanvasItem = Schema.Union([CanvasMediaItem, CanvasNoteItem])

export type CanvasItem = typeof CanvasItem.Type

export const isCanvasMedia = (item: CanvasItem): item is typeof CanvasMediaItem.Type => "assetId" in item

/** Items one canvas holds. The server refuses more (422); the web app says so. */
export const MAX_CANVAS_ITEMS = 24

/** What client review accepts. The server refuses a request over one (422); the OpenAPI document and the MCP tools state it. */
export const REVIEW = {
  commentChars: 2_000,
  nameChars: 80,
  /** Comments per post. */
  commentsPerPost: 200,
  /** Decisions per version of a post: an edit starts the count again. */
  decisionsPerPost: 100,
  /** Live links per post: a revoked or expired one does not count. */
  linksPerPost: 20,
  defaultDays: 14,
  maxDays: 90,
} as const

/**
 * On every post. While `needsApproval` is on and `state` is not "approved", the
 * post's scheduled copies are held: they stay scheduled and are not published.
 */
export const ReviewStatus = Schema.Struct({
  state: ReviewState,
  needsApproval: Schema.Boolean,
  /** Comments not yet resolved. */
  openComments: Schema.Finite,
})

export const ReviewDecision = Schema.Literals(["approved", "changes_requested"])

export const ReviewComment = Schema.Struct({
  id: Schema.String,
  author: Schema.String,
  body: Schema.String,
  /** The post revision the commenter saw. */
  revision: Schema.Finite,
  createdAt: Millis,
  resolvedAt: Nullable(Millis),
})

export const ReviewDecided = Schema.Struct({
  id: Schema.String,
  decision: ReviewDecision,
  author: Schema.String,
  revision: Schema.Finite,
  createdAt: Millis,
})

export const ReviewLink = Schema.Struct({ id: Schema.String, createdAt: Millis, expiresAt: Millis, revokedAt: Nullable(Millis) })

export const Review = Schema.Struct({
  ...ReviewStatus.fields,
  /** The post's current revision; a decision counts only for the revision it was made on. */
  revision: Schema.Finite,
  links: Schema.Array(ReviewLink),
  comments: Schema.Array(ReviewComment),
  decisions: Schema.Array(ReviewDecided),
})

/** Compact agent view: the state, and the comments still open. */
export const ReviewBrief = Schema.Struct({
  ...ReviewStatus.fields,
  revision: Schema.Finite,
  comments: Schema.Array(Schema.Struct({ id: Schema.String, author: Schema.String, body: Schema.String })),
})

export const CreateReviewLinkInput = Schema.Struct({
  /** Defaults to 14. */
  expiresInDays: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(REVIEW.maxDays))),
  /** Turns the approval gate on or off in the same call; omitted leaves it as it is. */
  needsApproval: Schema.optional(Schema.Boolean),
})

/** The link's address holds its secret token: shown here once, and never stored in readable form. */
export const ReviewLinkCreated = Schema.Struct({ ...ReviewLink.fields, url: Schema.String, review: ReviewStatus })

const ReviewName = Schema.String.check(Schema.isMaxLength(REVIEW.nameChars))
const ReviewText = Schema.String.check(Schema.isMaxLength(REVIEW.commentChars))

/** A network's copy as the reviewer sees it: the account's public handle, never its id or credentials. */
export const ReviewTarget = Schema.Struct({
  network: Network,
  handle: Schema.String,
  displayName: Nullable(Schema.String),
  avatarUrl: Nullable(Schema.String),
  instanceDomain: Nullable(Schema.String),
  limits: ChannelLimits,
  /** The text this account posts: its own copy or the shared text, with attached notes. */
  text: Schema.String,
  /** True when this account has its own copy instead of the shared text. */
  custom: Schema.Boolean,
})

export const ReviewMedia = Schema.Struct({
  /** A sealed link that expires after two hours. */
  url: Schema.String,
  kind: Schema.Literals(["image", "video"]),
  mime: Schema.String,
  bytes: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  durationMs: Nullable(Millis),
  alt: Schema.String,
})

/** Everything the public review page shows, and nothing else of the workspace. */
export const PublicReview = Schema.Struct({
  state: ReviewState,
  revision: Schema.Finite,
  expiresAt: Millis,
  /** Who shared the link: the workspace owner's display name, never an email. */
  sender: Schema.String,
  /** When the post's first copy still waiting is due; null when nothing is scheduled. */
  plannedAt: Nullable(Millis),
  /** The shared text, for a post with no account chosen yet. */
  body: Schema.String,
  targets: Schema.Array(ReviewTarget),
  /** The post's media, in order. */
  media: Schema.Array(ReviewMedia),
  comments: Schema.Array(Schema.Struct({ id: Schema.String, author: Schema.String, body: Schema.String, createdAt: Millis, resolved: Schema.Boolean })),
  decisions: Schema.Array(Schema.Struct({ decision: ReviewDecision, author: Schema.String, revision: Schema.Finite, createdAt: Millis })),
})

export const ReviewCommentInput = Schema.Struct({
  /** A canonical uppercase ULID the client makes; sending the same comment again with it adds nothing. */
  id: Schema.optional(Schema.String),
  author: ReviewName,
  body: ReviewText,
})

export const ReviewDecisionInput = Schema.Struct({
  decision: ReviewDecision,
  author: ReviewName,
  /** The revision the reviewer is looking at; a post edited since answers 409. */
  revision: Schema.Int,
})

/** A link of a post that was published as a short link: the URL in its text, the address networks received, and the visits so far. */
export const ShortLink = Schema.Struct({ url: Schema.String, short: Schema.String, clicks: Schema.Finite })

export const Post = Schema.Struct({
  id: Schema.String,
  body: Schema.String,
  media: Schema.Array(MediaRef),
  canvas: Schema.Array(CanvasItem),
  notes: Schema.Array(Note),
  attachedNotes: Schema.Array(Schema.String),
  /** Follow-up parts of a thread, in order. Networks that send threads reply part to part; the others send part 1 only. */
  thread: Schema.Array(Schema.Struct({ body: Schema.String, media: Schema.Array(MediaRef), delayMinutes: Schema.Finite, minLikes: Schema.optional(Schema.Finite), minReplies: Schema.optional(Schema.Finite) })),
  /** The channels the draft is addressed to, in the order chosen; a schedule names its own. */
  channelIds: Schema.Array(Schema.String),
  /** The time the draft was planned for (UTC milliseconds), kept so a reopened draft offers it again; null publishes now. */
  plannedAt: Nullable(Millis),
  revision: Schema.Finite,
  /** The series this post is an occurrence of; null for a post that does not repeat. */
  seriesId: Nullable(Schema.String),
  /** Whether links in the text are sent as short links (see PostInput). */
  shortenLinks: Schema.Boolean,
  /** One entry per distinct link sent as a short link so far, each with its click count; empty until a copy has been sent. */
  shortLinks: Schema.Array(ShortLink),
  variants: Schema.Array(Variant),
  publications: Schema.Array(Publication),
  review: ReviewStatus,
  createdAt: Millis,
  updatedAt: Millis,
})

export type Post = typeof Post.Type

export const toBriefPost = (post: Post) => ({
  id: post.id,
  excerpt: excerpt(post.body),
  publications: post.publications.map(toBriefPublication),
})

export const toBriefBulk = (result: typeof BulkCreateResult.Type) => ({
  results: result.results.map((item) => {
    if (item.post && item.error) return { index: item.index, post: toBriefPost(item.post), error: item.error }

    if (item.post) return { index: item.index, post: toBriefPost(item.post) }

    if (item.error) return { index: item.index, error: item.error }

    return { index: item.index }
  }),
})

export const ScheduleInput = Schema.Struct({
  channelIds: Schema.NonEmptyArray(Schema.String).check(Schema.isMaxLength(LIMITS.channels)),
  /** UTC milliseconds. Send this or `at`, or neither to publish now. */
  dueAt: Schema.optional(Millis),
  /** ISO 8601 time with an offset or Z, such as 2026-11-07T09:30:00Z. Send this or `dueAt`, or neither to publish now. */
  at: Schema.optional(Schema.String),
  /** Repeats the post. Then `dueAt`/`at` is the start: the first occurrence is the first match of the rule at or after it (none means now). */
  repeat: Schema.optional(RepeatRule),
  /** The id of an active series of this workspace (from list_series) to end in the same write as this schedule. If the schedule does not land, the series is untouched. */
  endSeries: Schema.optional(Schema.String),
})

/** One repeating post: the next occurrence is always scheduled, and the one after it is created when that one departs. */
export const Series = Schema.Struct({
  id: Schema.String,
  state: SeriesState,
  rule: RepeatRule,
  /** The newest occurrence's post: edit or cancel the next departure through it. */
  postId: Schema.String,
  /** Occurrences created so far, the next one included. */
  createdCount: Schema.Finite,
  /** When the next occurrence departs; null once the series is no longer active. */
  nextAt: Nullable(Millis),
  channelIds: Schema.Array(Schema.String),
  /** Why a stopped series stopped. */
  stopReason: Nullable(Schema.String),
  createdAt: Millis,
})

export type Series = typeof Series.Type

/** A full ISO 8601 time with an offset or Z. A time without one would read differently on each client's clock. */
const ISO_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-](\d{2}):(\d{2}))$/

/**
 * The time a schedule names, in UTC milliseconds: `dueAt`, or `at` read as an
 * ISO 8601 time. Neither means now (undefined). The server reads every
 * schedule through this and answers a problem as Invalid.
 * `at` must be exact: Date.parse alone also takes "tomorrow 9" (a time in
 * 2001, which the server would move up to now) and rolls 30 February over.
 */
export const dueAtOf = (schedule: { readonly dueAt?: number | undefined; readonly at?: string | undefined }): number | undefined | { readonly problem: string } => {
  if (schedule.at === undefined) return schedule.dueAt

  if (schedule.dueAt !== undefined) return { problem: "Send dueAt or at, not both." }
  const parts = ISO_TIME.exec(schedule.at)?.slice(1).map((p) => (p === undefined ? 0 : Number(p)))
  const [year, month, day, hour, minute, second, offsetHour, offsetMinute] = parts ?? []
  // Date.UTC rolls an impossible date over, so a date that comes back changed did not exist.
  const date = parts ? new Date(Date.UTC(year!, month! - 1, day!)) : null
  const exact = date !== null && date.getUTCMonth() === month! - 1 && date.getUTCDate() === day! && hour! < 24 && minute! < 60 && second! < 60 && offsetHour! < 24 && offsetMinute! < 60

  return exact ? Date.parse(schedule.at) : { problem: `Cannot read the time "${schedule.at}". Send an ISO 8601 time with an offset or Z, such as 2026-11-07T09:30:00Z.` }
}

export const PostInput = Schema.Struct({
  body: Text,
  media: Schema.optional(Schema.Array(MediaRef).check(Schema.isMaxLength(LIMITS.media))),
  canvas: Schema.optional(Schema.Array(CanvasItem)),
  notes: Schema.optional(Schema.Array(Note)),
  attachedNotes: Schema.optional(Schema.Array(Schema.String)),
  /** Follow-up parts, in order; omitted means none. Each is sent as a reply to the part before it on X, Bluesky, Mastodon and Threads, and as a comment on the post on Instagram. */
  thread: Schema.optional(Thread),
  /** Channels of this workspace; one that needs reconnecting may be kept here but not scheduled. */
  channelIds: Schema.optional(ChannelIds),
  /** The time the draft is planned for (UTC milliseconds); omitted or null means none. A schedule names its own time. */
  plannedAt: Schema.optional(Nullable(Millis)),
  variants: Schema.optional(Schema.Array(Variant).check(Schema.isMaxLength(LIMITS.channels))),
  /**
   * Off by default. On, each http(s) link in the text of every copy is sent as `<APP_URL>/l/<code>` (one code per distinct link
   * per post; the post keeps the original text), and the post lists each link's clicks in `shortLinks`. Networks that count a link's
   * words (Bluesky) count the short one. Like the rest of a save, an update that omits it turns it off.
   */
  shortenLinks: Schema.optional(Schema.Boolean),
  schedule: Schema.optional(ScheduleInput),
})

export const CreatePostInput = Schema.Struct({
  ...PostInput.fields,
  id: Schema.optional(Schema.String),
  /** Holds scheduling and publishing until a reviewer approves (see the review endpoints). Not carried by later saves, which keep the setting. */
  needsApproval: Schema.optional(Schema.Boolean),
}).annotate({
  description: "Save and optionally schedule in one atomic batch. Optional id must be a canonical uppercase ULID (otherwise 422). "
    + "An existing id returns the current post with 200 and no writes only in the same workspace with the same last save intent; otherwise 409. "
    + "Body and ordered media compare exactly; omitted media/variants/channelIds are empty, variants with a null body, no tiktok settings and no own media are ignored, variants and channelIds sort by channel, "
    + "and schedule compares unique sorted channelIds and the original optional dueAt, not the clamped time. A later save, schedule or cancel supersedes replay eligibility.",
})

/**
 * Posts one bulk create takes. It keeps each request inside the Free plan's
 * 10 ms of CPU; send more requests for more posts. The handler checks it, so
 * a request over it is Invalid (422).
 */
export const MAX_BULK = 20

/** Up to MAX_BULK posts, each created and scheduled on its own (see POST /posts/bulk). */
export const BulkCreateInput = Schema.Struct({ posts: Schema.Array(CreatePostInput) })

export const BatchError = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
  problems: Schema.optional(Schema.Record(Schema.String, Schema.Array(Schema.String))),
  /** On a TooManyRequests item: seconds to wait before creating more. */
  retryAfter: Schema.optional(Schema.Finite),
})

export const BulkCreateResult = Schema.Struct({
  results: Schema.Array(Schema.Struct({ index: Schema.Finite, post: Schema.optional(Post), error: Schema.optional(BatchError) })),
})

export const BulkCreateBriefResult = Schema.Struct({
  results: Schema.Array(Schema.Struct({ index: Schema.Finite, post: Schema.optional(PostBrief), error: Schema.optional(BatchError) })),
})

/**
 * Up to 100 posts. `fromNetworks` deletes the live copies of a published post from its networks and keeps the post. With `thenRemove` as
 * well, the post is removed from PostJr once no copy of it is still on a network.
 */
export const DeletePostsInput = Schema.Struct({ postIds: Schema.Array(Schema.String), fromNetworks: Schema.optional(Schema.Boolean), thenRemove: Schema.optional(Schema.Boolean) })

/**
 * A live copy on a network whose API cannot delete posts. PostJr no longer lists it; the owner deletes it there by hand at `url`
 * (TikTok returns only the profile's URL), or null when the network gave none.
 */
export const ManualDeletion = Schema.Struct({
  publicationId: Schema.String,
  network: Network,
  handle: Schema.String,
  url: Nullable(Schema.String),
})

export const DeletePostsResult = Schema.Struct({
  results: Schema.Array(
    Schema.Struct({
      postId: Schema.String,
      /** `removed`: the post is gone from PostJr. `kept`: it was published, so it stays, its copies marked Deleted (or being deleted). */
      status: Schema.Literals(["removed", "kept", "refused"]),
      message: Schema.optional(Schema.String),
      /** Networks the post's copies are being deleted from through their APIs; omitted when none. */
      deletedFrom: Schema.optional(Schema.Array(Network)),
      /** Copies the owner must delete by hand; omitted when none. */
      manual: Schema.optional(Schema.Array(ManualDeletion)),
    }),
  ),
})

/** Publications by id, and every live copy of the posts named. Up to 100 in all. */
export const DeleteFromNetworksInput = Schema.Struct({
  publicationIds: Schema.optional(Schema.Array(Schema.String)),
  postIds: Schema.optional(Schema.Array(Schema.String)),
})

export const DeleteFromNetworksResult = Schema.Struct({
  results: Schema.Array(Schema.Struct({ publicationId: Schema.String, status: Schema.Literals(["pending", "skipped"]), message: Schema.optional(Schema.String) })),
})

export const UpdatePostInput = Schema.Struct({
  ...PostInput.fields,
  expectedRevision: Schema.optional(Schema.Int),
}).annotate({
  description: "Save and optionally schedule in one atomic batch. schedule requires expectedRevision, the revision edited (otherwise 422). "
    + "A revision mismatch returns 409 unless the last save committed this same content and schedule from expectedRevision; then return the current post with 200 and no writes, even after publication. "
    + "Body and ordered media compare exactly; omitted media/variants/channelIds are empty, variants with a null body, no tiktok settings and no own media are ignored, variants and channelIds sort by channel, "
    + "and schedule compares unique sorted channelIds and the original optional dueAt. Explicit schedule replaces scheduled targets; omitting it preserves their times and channels. "
    + "A later save, schedule or cancel supersedes replay eligibility.",
})

/** Every field of a post is optional here; `expectedRevision` is not. A field that is sent replaces that field whole. */
export const PatchPostInput = Schema.Struct({
  ...PostInput.fields,
  body: Schema.optional(Text),
  expectedRevision: Schema.Int,
})

export const ApiKey = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  prefix: Schema.String,
  createdAt: Millis,
  lastUsedAt: Nullable(Millis),
})

export const ConnectedAgent = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  approvedAt: Millis,
  lastUsedAt: Nullable(Millis),
  softwareVersion: Nullable(Schema.String),
  uri: Nullable(Schema.String),
})

/** What one member starts with: its own text (null keeps the group's), and for an X account the X Community its posts go to (the link or the number; saved as the number). */
const GroupVariant = Schema.Struct({
  channelId: Schema.String,
  body: Nullable(Text),
  xCommunityId: Schema.optional(Nullable(Schema.String.check(Schema.isMaxLength(200)))),
})

const startingFields = {
  /** Null clears it. */
  startingText: Schema.optional(Nullable(Text)),
  /** Replaces the list. Each channel must be a member of the group. */
  startingVariants: Schema.optional(Schema.Array(GroupVariant).check(Schema.isMaxLength(LIMITS.channels))),
}

/** A named set of the workspace's channels. A publish still names channel ids; a group is a saved set of them. It can also hold starting text. */
export const Group = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** Offered as one choice when composing: picking it schedules to every channel in it. */
  publishTarget: Schema.Boolean,
  /** Sort order among the workspace's groups; lower comes first. */
  position: Schema.Finite,
  /** In the group's own order. Disconnected channels leave the group. */
  channelIds: Schema.Array(Schema.String),
  /** Text a new draft starts with when the group is picked in the composer; null for none. */
  startingText: Nullable(Text),
  /** An own starting text for some members, which replaces `startingText` for that account. Only members have one. */
  startingVariants: Schema.Array(GroupVariant),
  revision: Schema.Finite,
  createdAt: Millis,
  updatedAt: Millis,
})

export type Group = typeof Group.Type

export const CreateGroupInput = Schema.Struct({
  name: Name,
  publishTarget: Schema.optional(Schema.Boolean),
  /** Channels of this workspace; any other is refused (422). */
  channelIds: Schema.optional(ChannelIds),
  /** Defaults to after the last group. */
  position: Schema.optional(Schema.Finite),
  ...startingFields,
})

export const UpdateGroupInput = Schema.Struct({
  name: Schema.optional(Name),
  publishTarget: Schema.optional(Schema.Boolean),
  /** Replaces the members, in this order. */
  channelIds: Schema.optional(ChannelIds),
  position: Schema.optional(Schema.Finite),
  ...startingFields,
  /** The revision edited; a stale one answers 409. */
  expectedRevision: Schema.optional(Schema.Int),
})

// ---------------------------------------------------------------- feeds

/** Feeds a workspace may follow. */
export const MAX_FEEDS = 20

/** The least time between two checks of one feed, and what a failing feed waits: doubling from this to a day. */
export const FEED_INTERVAL_MS = 30 * 60 * 1000
export const FEED_MAX_BACKOFF_MS = 24 * 60 * 60 * 1000

/** Checks that fail in a row before PostJr pauses a feed (about six days with the backoff above). Only its owner resumes it. */
export const FEED_PAUSE_AFTER = 10

/** Longest feed URL and template. */
export const FEED_URL_CHARS = 2048
export const FEED_TEMPLATE_CHARS = 1000
export const DEFAULT_FEED_TEMPLATE = "{title} {link}"

const FeedUrl = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(FEED_URL_CHARS))
const FeedTemplate = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(FEED_TEMPLATE_CHARS))

/** One entry of a feed as last read. */
export const FeedItem = Schema.Struct({
  title: Schema.String,
  link: Nullable(Schema.String),
  /** UTC milliseconds; null when the feed gave none. */
  publishedAt: Nullable(Millis),
})

/** A feed whose new items become drafts. A feed never publishes. */
export const Feed = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  name: Schema.String,
  /** Text of each draft: {title}, {link}, {summary}, {author} and {feed} are filled in. */
  template: Schema.String,
  /** Accounts the drafts are addressed to, when no group is set. */
  channelIds: Schema.Array(Schema.String),
  /** The group whose members the drafts are addressed to; null when channelIds is used. */
  groupId: Nullable(Schema.String),
  /** What the first fetch imports: the newest item, or nothing. */
  firstFetch: Schema.Literals(["latest", "none"]),
  status: Schema.Literals(["active", "paused"]),
  lastCheckedAt: Nullable(Millis),
  lastSuccessAt: Nullable(Millis),
  /** Earliest the next scheduled check may run; a failing feed's moves out with each failure. */
  nextCheckAt: Millis,
  /** Checks that failed in a row; 0 after one succeeds. */
  failures: Schema.Finite,
  lastError: Nullable(Schema.String),
  /** The newest few items of the last good fetch. */
  latest: Schema.Array(FeedItem),
  /** Drafts this feed has created. */
  drafts: Schema.Finite,
  revision: Schema.Finite,
  createdAt: Millis,
  updatedAt: Millis,
})

export type Feed = typeof Feed.Type

export const FeedBrief = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  url: Schema.String,
  status: Schema.Literals(["active", "paused"]),
  failures: Schema.Finite,
  lastError: Nullable(Schema.String),
  drafts: Schema.Finite,
})

export const toBriefFeed = (feed: Feed) => ({
  id: feed.id, name: feed.name, url: feed.url, status: feed.status, failures: feed.failures, lastError: feed.lastError, drafts: feed.drafts,
})

export const CreateFeedInput = Schema.Struct({
  url: FeedUrl,
  /** Defaults to the feed's own title. */
  name: Schema.optional(Name),
  /** Defaults to "{title} {link}". */
  template: Schema.optional(FeedTemplate),
  /** Connected channels of this workspace. Not with groupId. */
  channelIds: Schema.optional(ChannelIds),
  groupId: Schema.optional(Schema.String),
  /** "latest" (the default) drafts the newest item at once; "none" waits for the next one. Older items are never imported. */
  firstFetch: Schema.optional(Schema.Literals(["latest", "none"])),
  view: View,
})

export const UpdateFeedInput = Schema.Struct({
  name: Schema.optional(Name),
  template: Schema.optional(FeedTemplate),
  /** Replaces the accounts; setting them clears the group. */
  channelIds: Schema.optional(ChannelIds),
  /** Sets the group (clearing the accounts), or null to clear it. */
  groupId: Schema.optional(Nullable(Schema.String)),
  status: Schema.optional(Schema.Literals(["active", "paused"])),
  /** The revision edited; a stale one answers 409. */
  expectedRevision: Schema.optional(Schema.Int),
})

export const PreviewFeedInput = Schema.Struct({ url: FeedUrl })

export const FeedPreview = Schema.Struct({ title: Schema.String, items: Schema.Array(FeedItem) })

// ---------------------------------------------------------------- middleware

/** Resolves the caller from the session cookie or an `Authorization: Bearer jp_...` key. */
export class Authenticated extends HttpApiMiddleware.Service<Authenticated, { provides: CurrentWorkspace }>()("Authenticated", {
  error: [Unauthorized, TooManyRequests],
}) {}

export class CurrentWorkspace extends Context.Service<CurrentWorkspace, {
  readonly workspaceId: string
  readonly userId: string
  /** What signed this request in, by credential id. */
  readonly credential: { readonly kind: "key" | "session" | "oauth"; readonly id: string }
}>()(
  "CurrentWorkspace",
) {}

// ---------------------------------------------------------------- groups

const Id = { id: Schema.String }

/** Summary and description of an endpoint, for the OpenAPI document and the MCP tools that call it. */
const doc = (summary: string, description?: string) => OpenApi.annotations({ summary, description })

/** What a plan refuses, for every endpoint that adds an account or schedules a post. */
const PLAN_GATE = `A workspace without a plan (no subscription, a payment failed more than ${GRACE_DAYS} days ago, or cancelled), or one at its plan's account limit, or a post to more accounts than its plan allows (Starter ${PLANS.starter.accounts}, Pro ${PLANS.pro.accounts}, Agency ${PLANS.agency.accounts}), is refused with 402 PlanRequired and nothing changes. In the free trial, connecting more different accounts than the plan's limit over the whole trial (disconnecting one frees no place; reconnecting the same account is fine) is refused the same way with reason trial_limit, and a schedule that would put more than ${TRIAL_POSTS_PER_DAY} copies on one UTC day before the trial ends is refused with 422. See GET /v1/billing.`

const KEEPS_ID = "A waiting copy keeps its publication id when its text or time changes, so an id you hold stays good. A new id is made for an account that had no waiting copy, and in place of a copy that was already tried, that failed, or that has sent part of a thread: that copy is cancelled."

/** What a plan means for webhooks: they follow the same entitlement as scheduling. */
const PLAN_GATE_DELIVERY = "Deliveries follow the plan: a workspace that may not schedule (402 PlanRequired) gets no new events, and cannot add an endpoint or send a test. Events already queued are still delivered."

/** Publications one list call answers: by default, and at most. */
export const PUBLICATIONS_PAGE = { default: 100, max: 500 } as const

/** Longest `cursor` a list takes, and the longest `q` the posts list searches for. */
export const CURSOR_CHARS = 100
export const SEARCH_CHARS = 100

/** The response header that names where the next page of a list starts. */
export const NEXT_CURSOR = "x-next-cursor"

/** The response header that names the deploy's web build, so an open tab can tell it runs an older bundle. */
export const BUILD_HEADER = "x-postjr-build"

/** How the lists page: by cursor, or by `offset` for clients that already do. */
const PAGING =
  "When more rows follow, the response carries an `x-next-cursor` header; send its value as `cursor` to get the rows after the last one returned. A cursor holds its place when rows change in between, an `offset` does not. A cursor this list did not give out is refused with 400."

/** What this instance offers, for clients deciding what to show. */
export const Health = Schema.Struct({
  ok: Schema.Boolean,
  /** Social sign-in methods this instance has credentials for. */
  signIn: Schema.Struct({ github: Schema.Boolean, google: Schema.Boolean }),
  /** This instance can send mail, so it offers password reset and email verification. */
  mail: Schema.Boolean,
  /** Networks that need the owner's developer app, and whether this instance has it. */
  networks: Schema.Struct({ threads: Schema.Boolean, instagram: Schema.Boolean, tiktok: Schema.Boolean, x: Schema.Boolean, linkedin: Schema.Boolean, youtube: Schema.Boolean, discord: Schema.Boolean, telegram: Schema.Boolean, pinterest: Schema.Boolean, slack: Schema.Boolean }),
  /** Meta's apps are live, so Threads and Instagram can connect. False shows them as "Awaiting approval". */
  metaLive: Schema.Boolean,
  /** PostJr reads TikTok's numbers on this instance (TIKTOK_READS). False keeps TikTok among the networks it reads none from. */
  tiktokReads: Schema.Boolean,
  /** Origin of the public site that holds the privacy, terms and data-deletion pages. */
  siteUrl: Schema.String,
  /** True only in local end-to-end runs. */
  testNetwork: Schema.Boolean,
  /** The Cloudflare Turnstile site key the sign-up form must run, or null when sign-up asks for no check. */
  captchaSiteKey: Nullable(Schema.String),
})

export class System extends HttpApiGroup.make("system").add(
  HttpApiEndpoint.get("health", "/health", { success: Health }).annotateMerge(doc("Instance status", "Whether the instance is up, which sign-in methods and networks it has keys for, whether it can send mail, and whether the test network is on. Needs no sign-in.")),
) {}

/** API keys are managed by a person signed in, so a leaked key cannot mint more keys or keep itself alive. */
const SESSION_ONLY = "Needs a signed-in session: an API key gets 403 Forbidden. Make the first key in the web app's Settings."

export class Account extends HttpApiGroup.make("account")
  .add(HttpApiEndpoint.get("me", "/me", { success: Me }).annotateMerge(doc("Who is calling", "The user behind the session or API key, and their workspace.")))
  .add(
    HttpApiEndpoint.get("listKeys", "/api-keys", { success: Schema.Array(ApiKey), error: Forbidden })
      .annotateMerge(doc("List API keys", `The workspace's API keys, without their secrets. ${SESSION_ONLY}`)),
  )
  .add(
    HttpApiEndpoint.get("listConnectedAgents", "/connected-agents", { success: Schema.Array(ConnectedAgent), error: Forbidden })
      .annotateMerge(doc("List connected agent apps", `Lists approved MCP clients and their recent use. ${SESSION_ONLY}`)),
  )
  .add(
    HttpApiEndpoint.post("createKey", "/api-keys", {
      payload: Schema.Struct({ name: Name }),
      success: Schema.Struct({ ...ApiKey.fields, key: Schema.String }),
      error: [Forbidden, Invalid],
    }).annotateMerge(doc("Create an API key", `Answers the secret once, in \`key\`. Send it as a bearer token to /v1 and /mcp. A workspace has up to ${ABUSE.apiKeys} API keys; past that, 422. ${SESSION_ONLY}`)),
  )
  .add(
    HttpApiEndpoint.delete("revokeKey", "/api-keys/:id", { params: Id, success: Schema.Void, error: [NotFound, Forbidden] })
      .annotateMerge(doc("Revoke an API key", `The key stops working at once. ${SESSION_ONLY}`)),
  )
  .middleware(Authenticated) {}

/** What a person needs to connect a Telegram chat: the code to send, the bot to add, and a link that opens the admin picker for channels. */
export const TelegramConnect = Schema.Struct({
  code: Schema.String,
  botUsername: Schema.String,
  /** https://t.me/<bot>?startchannel&admin=post_messages+edit_messages+delete_messages: Telegram's "add as admin" dialog for channels. */
  channelLink: Schema.String,
  /** The same for groups, with the code as the start parameter so Telegram sends it by itself. */
  groupLink: Schema.String,
  expiresAt: Schema.Finite,
})

export const TELEGRAM_CODE_MINUTES = 30

/** Where a consent page sends the browser back. */
const CALLBACK = "Redirects to /accounts with `connected` (a new channel), `reconnected` (the same channel again), `choose` (a Slack workspace is signed in and its channels are waiting to be chosen, with `network=slack`) or `error`."

/** The destinations one sign-in reaches, such as a Slack workspace's channels, waiting for the person to choose which become accounts. */
export const PendingChoice = Schema.Struct({
  workspace: Schema.String,
  channels: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String, isPrivate: Schema.Boolean, connected: Schema.Boolean })),
})

export type PendingChoice = typeof PendingChoice.Type

export class Channels extends HttpApiGroup.make("channels")
  .add(
    HttpApiEndpoint.get("list", "/channels", { success: Schema.Array(Channel) })
      .annotateMerge(doc("List channels", "Connected social accounts with their network, handle, status and text limits. A workspace can hold several accounts on one network.")),
  )
  .add(
    HttpApiEndpoint.post("connectFake", "/channels/fake", {
      payload: Schema.Struct({ handle: Schema.NonEmptyString }),
      success: Channel,
      error: [NotFound, ConnectFailed, PlanRequired],
    }).annotateMerge(doc("Connect a test channel", "Local end-to-end runs only.")),
  )
  .add(
    HttpApiEndpoint.post("connectBluesky", "/channels/bluesky", {
      payload: Schema.Struct({
        identifier: Schema.NonEmptyString,
        appPassword: Schema.NonEmptyString,
        /** PDS or entryway, defaults to https://bsky.social. */
        service: Schema.optional(Schema.String),
        /** Reconnects this channel: refused unless the identifier signs in as the same account. */
        channelId: Schema.optional(Schema.String),
      }),
      success: Channel,
      error: [NotFound, ConnectFailed, PlanRequired],
    }).annotateMerge(doc(
      "Connect Bluesky",
      `Signs in with a handle and an app password, never the main password. With \`channelId\`, reconnects that channel on its own server and refuses a different account. ${PLAN_GATE}`,
    )),
  )
  .add(
    HttpApiEndpoint.post("startTelegram", "/channels/telegram/connect", {
      payload: Schema.Struct({
        /** Reconnects this channel: refused unless the code is sent in the same chat. */
        channelId: Schema.optional(Schema.String),
      }),
      success: TelegramConnect,
      error: [NotFound, ConnectFailed, PlanRequired],
    }).annotateMerge(doc(
      "Start connecting a Telegram channel or group",
      `Answers a one-time code (valid ${TELEGRAM_CODE_MINUTES} minutes) and PostJr's bot. Add the bot to the channel or group as an administrator who can post messages, then send \`/connect <code>\` there. PostJr learns the chat from Telegram's webhook and adds it as a channel, and open tabs refetch; poll GET /v1/channels to see it. One code connects one chat. With \`channelId\`, the code reconnects that channel and refuses a different chat. ${PLAN_GATE}`,
    )),
  )
  .add(
    HttpApiEndpoint.post("startMastodon", "/channels/mastodon/connect", {
      payload: Schema.Struct({ instance: Schema.NonEmptyString }),
      success: Schema.Struct({ url: Schema.String }),
      error: [ConnectFailed, PlanRequired],
    }).annotateMerge(doc(
      "Start connecting Mastodon",
      `Registers PostJr with the server if needed and answers the consent page to send the browser to. The server signs in whoever the browser is signed in as there. ${PLAN_GATE}`,
    )),
  )
  .add(
    HttpApiEndpoint.get("finishMastodon", "/channels/mastodon/callback", {
      query: { code: Schema.optional(Schema.String), state: Schema.String, error: Schema.optional(Schema.String) },
      success: Schema.Void,
    }).annotateMerge(doc("Mastodon callback", CALLBACK)),
  )
  .add(
    HttpApiEndpoint.post("startOAuth", "/channels/oauth/:network/connect", {
      params: { network: OAuthNetwork },
      success: Schema.Struct({ url: Schema.String }),
      error: [ConnectFailed, PlanRequired],
    }).annotateMerge(doc(
      "Start connecting Threads, Instagram, TikTok, X, LinkedIn, YouTube, Discord, Pinterest or Slack",
      `Answers the network's consent page to send the browser to. Each network signs in whoever the browser is signed in as there. Threads and Instagram are refused until the instance's Meta apps are live (/health \`metaLive\`). A network the instance lists in NETWORKS_IN_REVIEW is refused the same way for every workspace but the ones in REVIEW_WORKSPACES (\`/me\` \`inReview\` names them); reconnecting is refused too, and channels already connected keep working. ${PLAN_GATE}`,
    )),
  )
  .add(
    HttpApiEndpoint.get("finishOAuth", "/channels/oauth/:network/callback", {
      params: { network: OAuthNetwork },
      query: { code: Schema.optional(Schema.String), state: Schema.String, error: Schema.optional(Schema.String), error_description: Schema.optional(Schema.String), guild_id: Schema.optional(Schema.String), permissions: Schema.optional(Schema.String) },
      success: Schema.Void,
    }).annotateMerge(doc("Network callback", `${CALLBACK} Discord redirects with \`discordPick\` instead of \`connected\`: the server is added and the channels are still to be chosen (GET /v1/channels/discord/:pick).`)),
  )
  .add(
    HttpApiEndpoint.get("discordChannels", "/channels/discord/:pick", { params: { pick: Schema.String }, success: DiscordChoices, error: [NotFound, ConnectFailed] })
      .annotateMerge(doc("List a Discord server's channels", "After the PostJr bot was added to a server, answers the server's name and the text and announcement channels the bot can post in, each with `added` (already a PostJr account). `pick` is the `discordPick` value of the callback; it works for 10 minutes.")),
  )
  .add(
    HttpApiEndpoint.post("connectDiscord", "/channels/discord/:pick", {
      params: { pick: Schema.String },
      payload: Schema.Struct({ channelIds: Schema.NonEmptyArray(Schema.String) }),
      success: Schema.Array(Channel),
      error: [NotFound, ConnectFailed, PlanRequired],
    }).annotateMerge(doc("Connect Discord channels", `Makes one account of each chosen channel of the server (handle \`#channel\`, name the server's). A channel that is already an account is kept. ${PLAN_GATE}`)),
  )
  .add(
    HttpApiEndpoint.get("pendingChoice", "/channels/oauth/:network/choose/:state", {
      params: { network: OAuthNetwork, state: Schema.String },
      success: PendingChoice,
      error: [NotFound],
    }).annotateMerge(doc(
      "List the channels to choose from",
      "After Slack's consent page, its callback redirects to /accounts with `choose` and `network=slack`. This lists that workspace's channels (public ones, and private ones the PostJr app was invited to), valid for 10 minutes; `connected` marks channels that are already accounts.",
    )),
  )
  .add(
    HttpApiEndpoint.post("choose", "/channels/oauth/:network/choose/:state", {
      params: { network: OAuthNetwork, state: Schema.String },
      payload: Schema.Struct({ channelIds: Schema.NonEmptyArray(Schema.String) }),
      success: Schema.Array(Channel),
      error: [NotFound, ConnectFailed, PlanRequired],
    }).annotateMerge(doc(
      "Connect the chosen channels",
      `Makes one account of each chosen channel (a Slack channel is an account: its id is the account's id, its handle "#name"). ${PLAN_GATE}`,
    )),
  )
  .add(
    HttpApiEndpoint.post("reconnect", "/channels/:id/reconnect", {
      params: Id,
      success: Schema.Struct({ url: Schema.String }),
      error: [NotFound, ConnectFailed, PlanRequired],
    }).annotateMerge(doc(
      "Reconnect a channel",
      "Answers the consent page to sign the channel's account in again, for Mastodon and the OAuth networks. The callback refuses a different account instead of adding it. Bluesky reconnects through POST /v1/channels/bluesky with channelId.",
    )),
  )
  .add(
    HttpApiEndpoint.post("check", "/channels/:id/check", { params: Id, success: Channel, error: NotFound })
      .annotateMerge(doc("Check a channel", "Asks the network whether the channel's sign-in still works, refreshing it first when it is about to expire, and records the result in its status.")),
  )
  .add(
    HttpApiEndpoint.get("tiktok", "/channels/:id/tiktok", { params: Id, success: TikTokCreator, error: [NotFound, ConnectFailed] }).annotateMerge(doc(
      "Read a TikTok channel's posting options",
      "Read from TikTok now: the account's nickname, the privacy levels it offers, interactions it turned off, its longest video in seconds, `canInbox` (whether PostJr holds the video.upload permission that sending a draft to its TikTok inbox needs; false for a channel connected before PostJr asked for it, which must reconnect), and `canPostDirect` (false when PostJr's TikTok app is not audited yet and the account is public, so TikTok refuses every direct post; use mode \"inbox\" or make the account private). Show them to the person and let them choose before scheduling a TikTok post, as TikTok requires.",
    )),
  )
  .add(
    HttpApiEndpoint.get("pinterestBoards", "/channels/:id/pinterest/boards", {
      params: Id,
      query: { boardId: Schema.optional(Schema.String) },
      success: Schema.Struct({
        boards: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String, privacy: Schema.String })),
        sections: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
      }),
      error: [NotFound, ConnectFailed],
    }).annotateMerge(doc(
      "Read a Pinterest account's boards",
      "Read from Pinterest now (PostJr does not keep them): the boards the account can pin to, with their privacy (PUBLIC, PROTECTED or SECRET), and, when `boardId` is given, that board's sections. Choose one board per Pinterest copy before scheduling; there is no default.",
    )),
  )
  .add(
    HttpApiEndpoint.delete("disconnect", "/channels/:id", { params: Id, success: Schema.Void, error: NotFound })
      .annotateMerge(doc("Disconnect a channel", "Deletes its credentials and cancels its scheduled publications.")),
  )
  .middleware(Authenticated) {}

export const MediaFromUrlInput = Schema.Struct({ url: Schema.String, alt: Schema.optional(Schema.String) })

/** Links one `from-urls` request takes: each is buffered whole while it is stored, so the count keeps one request's memory bounded. */
export const MAX_MEDIA_URLS = 10

export const MediaFromUrlsInput = Schema.Struct({ urls: Schema.Array(Schema.String) })

export const MediaFromUrlsResult = Schema.Struct({
  results: Schema.Array(Schema.Struct({ index: Schema.Finite, media: Schema.optional(Media), error: Schema.optional(BatchError) })),
})

export const GenerateImageInput = Schema.Struct({
  /** Up to IMAGE_PROMPT_MAX characters; the handler refuses a longer one in words, which the schema's own 400 cannot. */
  prompt: Schema.String,
  model: Schema.Literals(IMAGE_MODEL_IDS),
  /** The post whose accounts choose the shape: 9:16 when one is TikTok, else 4:5. */
  postId: Schema.optional(Schema.String),
  /** Accounts that choose the shape when there is no post yet; added to the post's. */
  channelIds: Schema.optional(Schema.Array(Schema.String)),
})

/** The models this install can run for the workspace now, and the day's count against its limit (a model counts its weight). */
export const ImageModels = Schema.Struct({
  models: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
  used: Schema.Finite,
  limit: Schema.Finite,
})

/** A sealed address the file of one upload is sent to without credentials, and when it stops working. */
export const MediaUploadLink = Schema.Struct({ uploadUrl: Schema.String, expiresAt: Millis })

export class MediaGroup extends HttpApiGroup.make("media")
  .add(
    HttpApiEndpoint.post("fromUrl", "/media/from-url", { payload: MediaFromUrlInput, success: Media, error: [Invalid, TooLarge] })
      .annotateMerge(doc("Upload media from a URL", "Fetches an HTTPS image or video from a public destination, validates and stores it just like a raw upload, with at most three redirects and a 20-second overall deadline.")),
  )
  .add(
    HttpApiEndpoint.post("fromUrls", "/media/from-urls", { payload: MediaFromUrlsInput, success: MediaFromUrlsResult, error: Invalid })
      .annotateMerge(doc("Upload media from several URLs", `Like \`POST /media/from-url\` for 1 to ${MAX_MEDIA_URLS} links, three fetched at a time. \`results\` has one item per link, in the order sent: \`media\` when it was stored, else \`error\` (code, message) saying why; one failing link does not stop the others. More than ${MAX_MEDIA_URLS} links, or none, is 422.`)),
  )
  .add(
    HttpApiEndpoint.post("generate", "/media/generate", { payload: GenerateImageInput, success: Media, error: [Invalid, TooManyRequests, BadGateway, NotFound] })
      .annotateMerge(doc("Generate an image", `Makes one image from \`prompt\` (up to ${IMAGE_PROMPT_MAX} characters) with \`model\` (an id from \`GET /media/models\`) and stores it like an upload: a JPEG, 9:16 when the post's accounts include TikTok, else 4:5. The shape comes from \`postId\` and \`channelIds\` together; with neither it is 4:5. The answer is the stored media, with \`generated\` holding the model and the prompt. A workspace may make ${IMAGES_PER_DAY.free} images in 24 hours without a plan and ${IMAGES_PER_DAY.paid} with one; a Gemini image counts ${IMAGE_MODELS.find((m) => m.id === "gemini")!.weight}. At the limit the answer is 429 with \`retryAfter\` in seconds. A call that fails is not counted. The \`gemini\` model is for paid workspaces on an install that has a Gemini key.`)),
  )
  .add(
    HttpApiEndpoint.get("models", "/media/models", { success: ImageModels })
      .annotateMerge(doc("List image models", "The models this install can run for this workspace, and `used` of `limit` images made in the last 24 hours (a Gemini image counts 5).")),
  )
  .add(
    HttpApiEndpoint.post("createUpload", "/media/upload-link", { success: MediaUploadLink, error: Invalid })
      .annotateMerge(doc("Get an upload link", "Returns `uploadUrl`, an address that takes raw files with no Authorization header, until `expiresAt` (10 minutes). Send the file as in `POST /media` (the body is the file, typed by Content-Type; a video also sends the x-media-* headers) with POST or PUT to `uploadUrl`; the answer is the stored media. The link is not one-time: until it expires it takes more files, each counted in this workspace's upload limits. Anyone who has the link can upload to this workspace until then, so keep it private.")),
  )
  .add(
    HttpApiEndpoint.post("upload", "/media", {
      // Declared as text so the handler, not the schema, answers a bad value (Invalid, 422).
      headers: {
        "x-media-width": Schema.optional(Schema.String),
        "x-media-height": Schema.optional(Schema.String),
        "x-media-duration-ms": Schema.optional(Schema.String),
      },
      success: Media,
      error: [Invalid, TooLarge],
    }).annotateMerge(doc(
      "Upload an image or video",
      `The raw file is the body, typed by Content-Type. Images: JPEG, PNG, WebP or GIF up to 20 MB. Video: MP4 or QuickTime up to ${VIDEO_TARGET.maxBytes / 1_000_000} MB, with Content-Length and the headers x-media-width, x-media-height and x-media-duration-ms. PostJr does not process media: send files already sized for the networks you post to (the web composer does this).`,
    )),
  )
  .add(
    HttpApiEndpoint.get("get", "/media/:id", { params: Id, success: Media, error: NotFound })
      .annotateMerge(doc("Get media", "An uploaded file's kind, type, size, dimensions and description.")),
  )
  .add(
    HttpApiEndpoint.get("file", "/media/:id/file", { params: Id, success: Schema.Void, error: NotFound })
      .annotateMerge(doc("Download media", "The stored file, with byte ranges.")),
  )
  .add(
    HttpApiEndpoint.post("describe", "/media/:id/describe", { params: Id, success: Schema.Struct({ alt: Schema.String }), error: [Invalid, NotFound] })
      .annotateMerge(doc("Suggest alt text", `From the image's own caption, else from Workers AI. Scheduling fills missing alt text the same way; a draft save does not call the model. In the free trial, up to ${TRIAL_DESCRIPTIONS_PER_DAY} descriptions a day are written this way (422 after that; alt text you type yourself is never limited).`)),
  )
  .middleware(Authenticated) {}

/** What a schedule's time accepts, for every endpoint that takes one. */
const WHEN = "`dueAt` (UTC milliseconds) or `at` (ISO 8601 with an offset or Z), at most one; neither publishes now. `repeat` (frequency daily, weekly with weekdays, or monthly with monthDay; time HH:MM; an IANA timeZone; optional until date or count) makes it a series: the time is then the start, and the first departure is the first match of the rule at or after it."

/** What `canvas` holds, for the endpoints that save a post. */
const CANVAS = `\`canvas\` lists media kept with the draft but not posted, with where each sits on the compose canvas (up to ${MAX_CANVAS_ITEMS}); omitted means none.`

/** What `channelIds` holds, for the endpoints that save a post. */
/** When alt text is required, for the endpoints that save or schedule a post. */
const ALT = "A draft save keeps each media item's `alt` as sent (an image's own caption fills a blank one) and calls no model, so it never fails for missing alt text. "
  + "A save that schedules, and a save of a post that has scheduled copies, needs alt text on every image and video: a blank one is taken from the asset's stored description, "
  + "else written by Workers AI for an image, and the call answers 422 when none can be had (describe a video first with POST /v1/media/:id/describe and a frame)."

const CHANNELS = "`channelIds` lists the channels the draft is addressed to, in the order chosen, so another device opens it with the same accounts; they must be this workspace's channels (otherwise 422, with the ids under `problems`), and one that needs reconnecting may be kept but not scheduled. Omitted means none; a schedule names its own channels."

export class Posts extends HttpApiGroup.make("posts")
  .add(
    HttpApiEndpoint.get("list", "/posts", {
      query: {
        limit: Schema.optional(Schema.FiniteFromString),
        offset: Schema.optional(Schema.FiniteFromString),
        cursor: Schema.optional(Schema.String.check(Schema.isMaxLength(CURSOR_CHARS))),
        q: Schema.optional(Schema.String.check(Schema.isMaxLength(SEARCH_CHARS))),
        view: View,
      },
      success: Schema.Union([Schema.Array(Post), Schema.Array(PostBrief)]),
      error: BadRequest,
    }).annotateMerge(doc(
      "List posts",
      `Most recently edited first (ties by id), 50 by default and at most 200 (\`limit\`), with their variants and publications. Set \`view=brief\` to return only post and publication ids, states, due times, URLs and errors. ${PAGING} \`q\` keeps posts whose text contains it, ignoring case for A to Z only: other letters must match exactly (up to ${SEARCH_CHARS} characters).`,
    )),
  )
  .add(
    HttpApiEndpoint.post("check", "/posts/check", {
      payload: PostInput,
      success: Schema.Struct({
        channels: Schema.Array(Schema.Struct({
          channelId: Schema.String,
          network: Network,
          text: Schema.String,
          length: Schema.Finite,
          limit: Schema.Finite,
          problems: Schema.Array(Schema.String),
          /** What this channel sends, part by part: one entry for a plain post or a network that sends part 1 only, else one per part. A part's problems are also in `problems`, starting "Part N:". */
          parts: Schema.Array(Schema.Struct({ index: Schema.Finite, text: Schema.String, length: Schema.Finite, limit: Schema.Finite, problems: Schema.Array(Schema.String) })),
          /** Things that are not errors, such as a network that sends only part 1 of a thread, or a TikTok draft that may be the sixth waiting in the inbox. */
          notes: Schema.Array(Schema.String),
        })),
        problems: Schema.Record(Schema.String, Schema.Array(Schema.String)),
      }),
      error: Invalid,
    }).annotateMerge(doc(
      "Check a post",
      "Validates a post without saving it, part by part for a thread. An optional schedule also checks its time and channels.",
    )),
  )
  .add(
    HttpApiEndpoint.post("create", "/posts", { payload: Schema.Struct({ ...CreatePostInput.fields, view: View }), success: Schema.Union([Post, PostBrief]), error: [Invalid, Conflict, PlanRequired] }).annotateMerge(doc(
      "Create a post",
      `Optional \`schedule\` saves and schedules atomically: \`channelIds\` and ${WHEN} ${PLAN_GATE} Supply an optional ULID \`id\` for safe retries of identical content and schedule. \`body\` is the shared text; \`variants\` overrides it per channel id; \`media\` lists uploaded media ids with optional alt text: up to 4 images or one video on its own (X, Bluesky); each network sets its own cap: Instagram takes a carousel of up to 20 images and videos mixed (one video alone is a Reel), Threads and LinkedIn 20 images, TikTok 35 photos. A TikTok channel takes one video or images (a photo carousel), and its variant needs \`tiktok\` settings: \`mode\` direct with a privacy the person chose from the channel's TikTok options (GET /v1/channels/:id/tiktok; there is no default), or \`mode\` inbox to send a draft to the creator's TikTok inbox (needs \`canInbox\`; the copy ends \`published\` with \`inbox: true\` and is not posted until the creator finishes it in TikTok); scheduling a direct post records their agreement to TikTok's Music Usage Confirmation. A YouTube channel takes one vertical or square video of up to 3 minutes and nothing else (a Short): the title is the variant's \`youtube.title\` (up to 100 UTF-16 characters, no < or >; refused, never cut) or, when it sets none, the text's first line cut to 100, and the whole text is the description. Its variant needs \`youtube\` settings: \`privacy\` (public, unlisted or private) and \`madeForKids\`, both chosen by the person, with no default. Posting to YouTube confirms that the person has the rights to the video and that it follows YouTube's Terms of Service and Community Guidelines. A Telegram channel takes text of up to 4,096 characters, or an album of up to 10 images, or one video of up to 50 MB, with the text as its caption (up to 1,024 characters); it has no settings of its own. A Pinterest account makes one Pin: an image, 2 to 5 images as a carousel, or one video (4 seconds to 15 minutes); a text-only copy is refused. The title is the first line (cut to 100 characters), the description (up to 800) the lines after it when the first line fits the title and otherwise the whole text, the Pin's link the first http(s) address in the text, and the alt text the image's. Its variant needs \`pinterest.boardId\`, chosen from GET /v1/channels/:id/pinterest/boards with no default, and may add \`boardSectionId\`. Each X post spends the instance's X API credits (about 1.5 cents, 20 with a link). ${ALT} ${CANVAS} \`notes\` holds up to 24 text notes; \`attachedNotes\` names which notes join each copy's text, in order. \`thread\` lists up to ${LIMITS.threadParts} follow-up parts, each with its own \`body\` and \`media\`, and an optional \`delayMinutes\` (up to ${LIMITS.threadDelayMinutes}, 7 days): X, Bluesky, Mastodon, Threads and Discord send them as replies, in order; Instagram sends them as comments on the post (text only; its login configuration needs instagram_manage_comments); each is checked against that network's limits; TikTok, LinkedIn, YouTube and Pinterest send part 1 only. A part goes right away, \`delayMinutes\` after the part before it (the first part goes at the post's time), or, with \`minLikes\` and/or \`minReplies\`, once the first post has that many likes (readable on ${readableOn("likes")}) or comments from other people (readable on ${readableOn("replies")}; your own earlier parts are not counted); a network that cannot be read, such as LinkedIn, sends its part right away. PostJr looks after 2 minutes, 5, 15, 30, 1 hour, then hourly up to 6 hours, then every 6 hours, and gives up after 7 days: the copy is then \`published\` with \`partsNote\` ("Did not reach 50 likes in 7 days"), never failed. \`variants[].later\` (\`delayMinutes\`, \`minLikes\`, \`minReplies\`) sets one timing for every later part on that channel in place of the parts' own. A thread waiting for a part keeps state \`scheduled\` with \`betweenParts: true\` and \`dueAt\` at its next time (\`partPlan\` lists each part's timing, \`gateChecks\` the looks so far), and is \`published\` only when every part is out or the wait ended; a failed part retries itself and the parts after it, never the ones sent, except an Instagram comment Instagram refuses, which ends the thread with \`partsNote\` while the post stays published. ${CHANNELS} Upload with POST /v1/media; PostJr does not resize, crop or trim, so send files that already fit the networks. \`view: "brief"\` returns only ids, states, due times, URLs, errors and problems; full is the default.`,
    )),
  )
  .add(
    HttpApiEndpoint.post("bulk", "/posts/bulk", { payload: Schema.Struct({ ...BulkCreateInput.fields, view: View }), success: Schema.Union([BulkCreateResult, BulkCreateBriefResult]), error: Invalid }).annotateMerge(doc(
      "Create several posts",
      `Creates up to ${MAX_BULK} posts, each exactly like POST /v1/posts and each on its own: one bad item fails alone with its problems, and the result lists every item by index with its post or its error. Give each item an \`id\` (ULID) so a retry of the whole call never duplicates a post. Send more requests for more posts (the cap keeps each request inside the Free plan's CPU). \`view: "brief"\` returns only ids, states, due times, URLs, errors and problems; full is the default.`,
    )),
  )
  .add(
    HttpApiEndpoint.post("deleteMany", "/posts/delete", { payload: DeletePostsInput, success: DeletePostsResult, error: Invalid }).annotateMerge(doc(
      "Delete posts",
      "Deletes up to 100 PostJr posts and their scheduled publications. Without `fromNetworks`, a post still live on a network is refused and the networks are never touched; with it, a post that was published is kept (\"kept\"): its scheduled copies are cancelled and its live copies are deleted from the networks, and its copies read deleted. Remove it from PostJr afterwards with DELETE /v1/posts/:id. A post that was never published is removed (\"removed\"). A post still publishing is always refused. A copy on a network that cannot delete posts (Instagram, TikTok) never blocks it: with `fromNetworks` the copy is marked deleted in PostJr only and listed in the result's `manual` with its `url`, for the owner to delete by hand (TikTok gives only the profile's URL); `deletedFrom` lists the networks deleted through their APIs. Without `fromNetworks`, such a copy keeps the post until it is marked deleted. A copy marked published by its link alone has no network id, so it stays on its network and does not hold the post. With `thenRemove` (and `fromNetworks`) the post is also removed from PostJr as soon as no copy of it is still on a network: at once if none is, else when the last network deletion succeeds or the last copy on Instagram or TikTok is marked deleted (those copies are then not marked for you). A failed network deletion leaves the post in place.",
    )),
  )
  .add(
    HttpApiEndpoint.get("get", "/posts/:id", { params: Id, query: { view: View }, success: Schema.Union([Post, PostBrief]), error: NotFound })
      .annotateMerge(doc("Get a post", "With its variants and publications.")),
  )
  .add(
    HttpApiEndpoint.patch("update", "/posts/:id", { params: Id, payload: UpdatePostInput, success: Post, error: [NotFound, Invalid, Conflict, PlanRequired] }).annotateMerge(doc(
      "Edit a post",
      `Replaces its body, media, thread, canvas, notes, attachedNotes, variants and channelIds. Notes named by \`attachedNotes\` join each account's own text in tile order. ${ALT} ${CANVAS} ${CHANNELS} With \`schedule\` (\`channelIds\` and ${WHEN}) it saves and schedules atomically and needs \`expectedRevision\`; a stale revision answers 409, and so does a schedule, cancel or other save that lands while this one validates: reload the post and save again. ${KEEPS_ID}`,
    )),
  )
  .add(
    HttpApiEndpoint.post("patch", "/posts/:id/patch", { params: Id, payload: PatchPostInput, success: Post, error: [NotFound, Invalid, Conflict, PlanRequired] }).annotateMerge(doc(
      "Change some fields of a post",
      `Changes only the fields sent, each replaced whole (\`media: []\` clears the media; \`variants\` replaces every variant, so a copy's TikTok settings are sent again with it). Fields left out, and the times of scheduled copies, stay as they are. ${KEEPS_ID} \`expectedRevision\` is required: a stale one answers 409 and writes nothing. It is checked like an edit (PATCH /v1/posts/:id), which replaces the whole post.`,
    )),
  )
  .add(
    HttpApiEndpoint.post("schedule", "/posts/:id/schedule", { params: Id, payload: Schema.Struct({ ...ScheduleInput.fields, view: View }), success: Schema.Union([Post, PostBrief]), error: [NotFound, Invalid, Conflict, PlanRequired] }).annotateMerge(doc(
      "Schedule a post",
      `Schedules the post to \`channelIds\` at ${WHEN} ${PLAN_GATE} Missing alt text is filled from the asset's stored description or Workers AI first, and refused (422) when none can be had. A save, schedule or cancel that lands while it validates answers 409: reload the post and schedule again. ${KEEPS_ID} The post's revision does not change when it is scheduled. \`view: "brief"\` returns only ids, states, due times, URLs and errors; full is the default.`,
    )),
  )
  .add(
    HttpApiEndpoint.post("cancel", "/posts/:id/cancel", { params: Id, query: { dueAt: Schema.optional(Schema.FiniteFromString) }, success: Post, error: [NotFound, Conflict] })
      .annotateMerge(doc("Move a scheduled post to drafts (cancel its scheduled publications)", "Cancels every scheduled publication of the post that has not started publishing, so nothing is sent at their time. A post with nothing else sent or scheduled returns to Drafts with its text and media (each publication's `returnsToDrafts` says so). `dueAt` (UTC milliseconds) keeps the post's other departures and cancels only those due then; the post then stays scheduled and is not a draft. For a repeating post this skips this occurrence only: the series goes on with the next one (end it with POST /v1/series/:id/cancel).")),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/posts/:id", { params: Id, success: Schema.Void, error: [NotFound, Conflict] }).annotateMerge(doc(
      "Delete a post",
      "Removes a post or draft from PostJr with its scheduled publications and history. A published post whose copies are all deleted can be removed. 409 while any copy is live on a network (delete it there with POST /v1/publications/:id/delete, or by hand and then POST /v1/publications/:id/mark-deleted on TikTok) or still publishing.",
    )),
  )
  .middleware(Authenticated) {}

export class Publications extends HttpApiGroup.make("publications")
  .add(
    HttpApiEndpoint.get("list", "/publications", {
      query: {
        state: Schema.optional(Schema.String),
        channelId: Schema.optional(Schema.String),
        from: Schema.optional(Schema.FiniteFromString),
        to: Schema.optional(Schema.FiniteFromString),
        limit: Schema.optional(Schema.FiniteFromString),
        offset: Schema.optional(Schema.FiniteFromString),
        cursor: Schema.optional(Schema.String.check(Schema.isMaxLength(CURSOR_CHARS))),
        view: View,
      },
      success: Schema.Union([Schema.Array(Publication), Schema.Array(PublicationBrief)]),
      error: BadRequest,
    }).annotateMerge(doc(
      "List publications",
      `Newest due time first (ties by id), ${PUBLICATIONS_PAGE.default} by default and at most ${PUBLICATIONS_PAGE.max} (\`limit\`). Set \`view=brief\` to return only ids, states, due times, URLs and errors. ${PAGING} \`state\` takes one or more states separated by commas: scheduled, claimed, publishing, processing (waiting on the network), published, failed, unconfirmed (needs review), cancelled. A failed-only query (\`state=failed\`) is the attention queue; scheduling a replacement cancels the failed copy, which remains in multi-state history. Editing or rescheduling a post changes its waiting copies in place, under the same ids. A cancelled copy that was never attempted and has no error is left out once a newer copy of the same post and channel exists. Copies you cancelled with nothing after them, and failed copies cancelled by a retry, are listed. \`channelId\` keeps one channel; \`from\` (inclusive) and \`to\` (exclusive) bound the due time in UTC milliseconds.`,
    )),
  )
  .add(
    HttpApiEndpoint.get("get", "/publications/:id", { params: Id, query: { view: View }, success: Schema.Union([PublicationDetail, PublicationBrief]), error: NotFound }).annotateMerge(doc(
      "Get a publication",
      "Its state, live URL once published, last error, and every attempt. Each publication finishes on its own; fetch it again to follow one. Set `view=brief` to omit attempts and unrequested timestamps.",
    )),
  )
  .add(
    HttpApiEndpoint.post("wait", "/publications/wait", { payload: Schema.Struct({ ...WaitForPublicationsInput.fields, view: View }), success: Schema.Union([WaitForPublicationsResult, WaitForPublicationsBrief]), error: [Invalid, NotFound] }).annotateMerge(doc(
      "Wait for publications",
      "Waits for 1 to 50 workspace publications to finish, returning immediately when all are published, failed, cancelled, or need review (`unconfirmed`). A waiting copy keeps its id when its post is edited or rescheduled, so the wait goes on across the change. Defaults to 20 seconds and accepts at most 25 seconds. Uses publication events rather than repeated reads. Set `view: \"brief\"` to return only ids, states, URLs and errors.",
    )),
  )
  .add(
    HttpApiEndpoint.post("resolve", "/publications/:id/resolve", {
      params: Id,
      payload: Schema.Union([
        Schema.Struct({ url: Schema.String }),
        Schema.Struct({ retry: Schema.Literal(true) }),
        Schema.Struct({ cancel: Schema.Literal(true) }),
      ]),
      success: PublicationDetail,
      error: [NotFound, Conflict],
    }).annotateMerge(doc(
      "Resolve an unconfirmed publication",
      "For a publication PostJr could not confirm: send the live `url` if it went out, `retry` to publish it again, or `cancel`.",
    )),
  )
  .add(
    HttpApiEndpoint.post("delete", "/publications/:id/delete", { params: Id, success: PublicationDetail, error: [NotFound, Conflict] }).annotateMerge(doc(
      "Delete a published copy from its network",
      "Runs in the background: `deletion` goes from pending to deleted, or to failed with the reason in errorMessage. A failed deletion can be requested again. 409 on a network whose API cannot delete posts (TikTok): use mark-deleted.",
    )),
  )
  .add(
    HttpApiEndpoint.post("refreshMetrics", "/publications/:id/metrics/refresh", { params: Id, success: PostMetrics, error: [NotFound, Invalid, TooManyRequests, BadGateway] }).annotateMerge(doc(
      "Read a post's numbers now",
      `Reads this published copy from its network now, stores what came back and returns it: ${metricsReported()}. A number a network does not report is null. Each copy can be read once every ${METRICS_REFRESH_WORDS}, a scheduled read counted; sooner answers 429 with \`retryAfter\` seconds. It does not change the schedule of later reads. 422 for a copy that is not published, one on a network PostJr does not read (Discord, Slack, Telegram, LinkedIn, Pinterest, and TikTok unless this instance sets TIKTOK_READS), a TikTok account that has not given PostJr the permissions to read (it must reconnect), a TikTok copy with no public video (a draft in the inbox, or a private post), an X copy while the workspace is in its free trial (X numbers start when the plan starts), or one the network no longer returns. 502 when the network does not answer.`,
    )),
  )
  .add(
    HttpApiEndpoint.post("markDeleted", "/publications/:id/mark-deleted", { params: Id, success: PublicationDetail, error: [NotFound, Conflict] }).annotateMerge(doc(
      "Mark a copy deleted",
      "Records that you deleted a published copy yourself, on a network whose API cannot delete posts (TikTok). Its PostJr post can then be deleted. 409 for any other copy.",
    )),
  )
  .add(
    HttpApiEndpoint.post("deleteMany", "/publications/delete", { payload: DeleteFromNetworksInput, success: DeleteFromNetworksResult, error: Invalid }).annotateMerge(doc(
      "Delete from the networks",
      "Keeps the PostJr posts: deletes publications by id, and every live copy of the posts named (up to 100 in all). Runs in the background; follow each with GET /v1/publications/:id until `deletion` is deleted or failed. TikTok copies are skipped: TikTok cannot delete through its API.",
    )),
  )
  .middleware(Authenticated) {}

export class AnalyticsGroup extends HttpApiGroup.make("analytics")
  .add(
    HttpApiEndpoint.get("get", "/analytics", {
      query: { from: Schema.optional(Schema.FiniteFromString), to: Schema.optional(Schema.FiniteFromString), channelIds: Schema.optional(Schema.String) },
      success: Analytics,
      error: Invalid,
    }).annotateMerge(doc(
      "Get analytics",
      `Reads only stored numbers, never a network. \`from\` (inclusive) and \`to\` (exclusive) are UTC milliseconds and default to the last 30 days; \`channelIds\` is a comma-separated list and defaults to every connected account. \`accounts\` sums the latest numbers of each account's posts published in the range (\`posts\` counts them, \`read\` those read at least once; a sum is null when no post reported that number). \`topByLikes\` and \`topByViews\` list up to 10 posts each. \`followers\` has one point per UTC day for each account, from its daily check. Posts are read on a fixed schedule after they go out (1 hour, 6 hours, 1, 3, 7 and 30 days; X at 1, 7 and 30 days; Instagram at 2, 7 and 30 days), so \`readAt\` tells how old a number is. Which numbers exist: ${metricsReported()}.`,
    )),
  )
  .middleware(Authenticated) {}

export class SeriesGroup extends HttpApiGroup.make("series")
  .add(
    HttpApiEndpoint.get("list", "/series", { success: Schema.Array(Series) }).annotateMerge(doc(
      "List repeating posts",
      "Active series first, then the others, newest first (at most 200). A series repeats a post by a rule in an IANA time zone: its next occurrence is always scheduled as an ordinary post (`postId`), and the one after it is created when that one departs. Create one by sending `repeat` with a schedule. Edit the next departure through `postId`; published occurrences keep their content.",
    )),
  )
  .add(
    HttpApiEndpoint.post("cancel", "/series/:id/cancel", { params: Id, success: Series, error: NotFound }).annotateMerge(doc(
      "Cancel a whole series",
      "Ends the series and cancels its scheduled occurrence. Published occurrences stay. Safe to repeat. To skip only the next departure, use POST /v1/posts/:id/cancel: the series continues with the following one.",
    )),
  )
  .middleware(Authenticated) {}

export class Groups extends HttpApiGroup.make("groups")
  .add(
    HttpApiEndpoint.get("list", "/groups", { success: Schema.Array(Group) })
      .annotateMerge(doc("List groups", "The workspace's channel groups in position order, each with its channel ids. A group marked publishTarget is offered as one choice when composing.")),
  )
  .add(
    HttpApiEndpoint.post("create", "/groups", { payload: CreateGroupInput, success: Group, error: Invalid }).annotateMerge(doc(
      "Create a group",
      "A named set of this workspace's channels. `channelIds` must be connected channels of the workspace (otherwise 422, with the ids under `problems`); `position` defaults to after the last group.",
    )),
  )
  .add(
    HttpApiEndpoint.patch("update", "/groups/:id", { params: Id, payload: UpdateGroupInput, success: Group, error: [NotFound, Invalid, Conflict] }).annotateMerge(doc(
      "Edit a group",
      "Changes what is sent: `name`, `publishTarget`, `position`, or `channelIds` (which replaces the members in that order). With `expectedRevision`, a group edited since answers 409.",
    )),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/groups/:id", { params: Id, success: Schema.Void, error: NotFound })
      .annotateMerge(doc("Delete a group", "Removes the group and its memberships. The channels stay connected.")),
  )
  .middleware(Authenticated) {}

export class Feeds extends HttpApiGroup.make("feeds")
  .add(
    HttpApiEndpoint.get("list", "/feeds", { query: { view: View }, success: Schema.Union([Schema.Array(Feed), Schema.Array(FeedBrief)]) }).annotateMerge(doc(
      "List feeds",
      "The workspace's RSS and Atom feeds, newest first, each with its last error, back-off and the newest items it read. Set `view=brief` for ids, names, status and errors only.",
    )),
  )
  .add(
    HttpApiEndpoint.post("create", "/feeds", { payload: CreateFeedInput, success: Schema.Union([Feed, FeedBrief]), error: Invalid }).annotateMerge(doc(
      "Follow a feed",
      `Reads the feed once and follows it: up to ${MAX_FEEDS} per workspace; each new item becomes a draft, never a published post. The URL must be https on a public host and answer RSS 2.0, RSS 1.0 or Atom, else 422. Drafts go to \`channelIds\` or to the members of \`groupId\` (not both), with text from \`template\` (default "{title} {link}"; {title}, {link}, {summary}, {author} and {feed} are filled in) and a note naming the feed and holding the item link. \`firstFetch\` "latest" (default) drafts the newest item now and none of the older ones; "none" drafts nothing until a new item appears. Feeds are checked about every ${FEED_INTERVAL_MS / 60_000} minutes (never sooner), a failing one backs off up to a day. Following a URL already followed returns that feed, so a retry is safe. \`view: "brief"\` answers ids, name, status and errors only.`,
    )),
  )
  .add(
    HttpApiEndpoint.post("preview", "/feeds/preview", { payload: PreviewFeedInput, success: FeedPreview, error: Invalid }).annotateMerge(doc(
      "Preview a feed",
      "Fetches a feed URL with the same checks as following it and answers its title and newest items. Saves nothing and creates no draft.",
    )),
  )
  .add(
    HttpApiEndpoint.patch("update", "/feeds/:id", { params: Id, payload: UpdateFeedInput, success: Feed, error: [NotFound, Invalid, Conflict] }).annotateMerge(doc(
      "Edit a feed",
      "Changes `name`, `template`, the accounts or the group the drafts go to (setting one clears the other), or `status`: paused feeds are not checked, and resuming one checks it at the next run. Drafts already made keep their text. With `expectedRevision`, a feed edited since answers 409.",
    )),
  )
  .add(
    HttpApiEndpoint.post("check", "/feeds/:id/check", { params: Id, success: Feed, error: [NotFound, Conflict] }).annotateMerge(doc(
      "Check a feed now",
      "Reads the feed now instead of waiting, and drafts its new items. One check a minute per feed: sooner answers 409. A feed that fails keeps its error in `lastError`; this call still answers it.",
    )),
  )
  .add(
    HttpApiEndpoint.delete("remove", "/feeds/:id", { params: Id, success: Schema.Void, error: NotFound })
      .annotateMerge(doc("Stop following a feed", "Removes the feed and its record of items seen. Drafts it made stay.")),
  )
  .middleware(Authenticated) {}

// ---------------------------------------------------------------- webhooks

/** Endpoints a workspace may register. */
export const MAX_WEBHOOKS = 5

export const WEBHOOK_URL_CHARS = 2048

/** The events a webhook receives, all of them at every endpoint (docs/webhooks.md). */
export const WEBHOOK_EVENTS = ["publication.published", "publication.failed", "publication.unconfirmed", "post.scheduled", "post.deleted"] as const

/** An endpoint is disabled when this many deliveries in a row fail for good: a 4xx answer, or every retry used up. */
export const WEBHOOK_DISABLE_AFTER = 3

/** One registered endpoint. The signing secret is never part of it: it is answered once, when the endpoint is created. */
export const WebhookEndpoint = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  /** The first characters of the secret, to tell endpoints apart. */
  secretHint: Schema.String,
  status: Schema.Literals(["active", "disabled"]),
  /** Deliveries that failed for good in a row; 0 after one succeeds. */
  failures: Schema.Finite,
  /** Why it was disabled; null while active. */
  disabledReason: Nullable(Schema.String),
  lastAttemptAt: Nullable(Millis),
  /** The HTTP status of the last attempt; null when no answer came. */
  lastStatus: Nullable(Schema.Finite),
  lastError: Nullable(Schema.String),
  lastSuccessAt: Nullable(Millis),
  /** Events of the last 7 days that were not sent because the endpoint was disabled. Turning it back on does not send them. */
  notSent: Schema.Finite,
  createdAt: Millis,
})

export type WebhookEndpoint = typeof WebhookEndpoint.Type

export const CreateWebhookInput = Schema.Struct({
  url: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(WEBHOOK_URL_CHARS)),
})

/** What a test send answered. A test that fails is not an error of this call: `ok` says so. */
export const WebhookTestResult = Schema.Struct({
  ok: Schema.Boolean,
  status: Nullable(Schema.Finite),
  error: Nullable(Schema.String),
  endpoint: WebhookEndpoint,
})

export class Webhooks extends HttpApiGroup.make("webhooks")
  .add(
    HttpApiEndpoint.get("list", "/webhooks", { success: Schema.Array(WebhookEndpoint) }).annotateMerge(doc(
      "List webhook endpoints",
      `The workspace's endpoints, newest first (up to ${MAX_WEBHOOKS}), with their status and last delivery result, never their secrets.`,
    )),
  )
  .add(
    HttpApiEndpoint.post("create", "/webhooks", { payload: CreateWebhookInput, success: Schema.Struct({ ...WebhookEndpoint.fields, secret: Schema.String }), error: [Invalid, Conflict, PlanRequired] }).annotateMerge(doc(
      "Add a webhook endpoint",
      `Registers an HTTPS URL that receives ${WEBHOOK_EVENTS.join(", ")} as POSTs signed with the endpoint's own secret: up to ${MAX_WEBHOOKS} per workspace. The URL must be on a public host, without credentials or a port (else 422); redirects are never followed. Answers the signing secret once, in \`secret\`. A URL already registered answers 409. ${PLAN_GATE_DELIVERY}`,
    )),
  )
  .add(
    HttpApiEndpoint.post("test", "/webhooks/:id/test", { params: Id, success: WebhookTestResult, error: [NotFound, PlanRequired] }).annotateMerge(doc(
      "Send a test event",
      "Sends one signed `webhook.test` event now, without retries, and answers what the endpoint replied. It does not count toward disabling the endpoint; a test the endpoint accepts enables a disabled endpoint again.",
    )),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/webhooks/:id", { params: Id, success: Schema.Void, error: NotFound })
      .annotateMerge(doc("Delete a webhook endpoint", "Removes the endpoint and its pending deliveries at once.")),
  )
  .middleware(Authenticated) {}

const HELD = "While `needsApproval` is on and the state is not `approved`, the post's scheduled copies are held: they stay scheduled and publish the moment it is approved."

export class Reviews extends HttpApiGroup.make("reviews")
  .add(
    HttpApiEndpoint.post("createLink", "/posts/:id/review-links", { params: Id, payload: CreateReviewLinkInput, success: ReviewLinkCreated, error: [NotFound, Invalid] }).annotateMerge(doc(
      "Share a post for review",
      `Makes a link anyone can open without an account: a read-only page of the post's previews and media where they leave comments under a name and Approve or Request changes. \`url\` holds the secret token and is answered only now. It expires after \`expiresInDays\` (default ${REVIEW.defaultDays}, at most ${REVIEW.maxDays}) and can be revoked. A post has at most ${REVIEW.linksPerPost} live links (revoked and expired ones do not count). The first link sets the review state to waiting. \`needsApproval\` turns the approval gate on or off in the same call. ${HELD}`,
    )),
  )
  .add(
    HttpApiEndpoint.get("get", "/posts/:id/review", { params: Id, query: { view: View }, success: Schema.Union([Review, ReviewBrief]), error: NotFound }).annotateMerge(doc(
      "Get a post's review",
      "The review state, the post's links without their tokens, and every comment and decision with its author and the revision it was left on. `view=brief` answers the state and the unresolved comments only. A decision counts for the revision it was made on: editing the post puts approved or changes_requested back to waiting.",
    )),
  )
  .add(
    HttpApiEndpoint.patch("settings", "/posts/:id/review", { params: Id, payload: Schema.Struct({ needsApproval: Schema.Boolean }), success: ReviewStatus, error: NotFound }).annotateMerge(doc(
      "Require approval before publishing",
      `Turns the approval gate on or off. ${HELD} Turning it off releases held copies. A copy already publishing is not recalled.`,
    )),
  )
  .add(
    HttpApiEndpoint.delete("revokeLink", "/review-links/:id", { params: Id, success: Schema.Void, error: NotFound }).annotateMerge(doc(
      "Revoke a review link",
      "The link stops working at once. Its comments and decisions stay.",
    )),
  )
  .add(
    HttpApiEndpoint.post("resolveComment", "/review-comments/:id/resolve", { params: Id, payload: Schema.Struct({ resolved: Schema.optional(Schema.Boolean) }), success: ReviewComment, error: NotFound }).annotateMerge(doc(
      "Resolve a comment",
      "Marks a reviewer's comment as dealt with; `resolved: false` reopens it. Resolving does not change the review state.",
    )),
  )
  .middleware(Authenticated) {}

/** The public side of review: the link's token is the only credential, and every answer is limited to that one post. */
export class ReviewPublic extends HttpApiGroup.make("reviewPublic")
  .add(
    HttpApiEndpoint.get("page", "/review/:token", { params: { token: Schema.String }, success: PublicReview, error: [NotFound, TooManyRequests] }).annotateMerge(doc(
      "Open a review link",
      "No sign-in. The post's per-network text, media and the comments so far. An unknown, expired or revoked link answers 404. Rate limited by caller and by link.",
    )),
  )
  .add(
    HttpApiEndpoint.post("comment", "/review/:token/comments", { params: { token: Schema.String }, payload: ReviewCommentInput, success: Schema.Struct({ id: Schema.String }), error: [NotFound, Invalid, Conflict, TooManyRequests] }).annotateMerge(doc(
      "Comment on a review",
      `No sign-in. \`author\` is a display name (up to ${REVIEW.nameChars} characters) and \`body\` up to ${REVIEW.commentChars}. A post holds at most ${REVIEW.commentsPerPost} comments (422 after). Send a ULID \`id\` to retry safely.`,
    )),
  )
  .add(
    HttpApiEndpoint.post("decide", "/review/:token/decision", { params: { token: Schema.String }, payload: ReviewDecisionInput, success: PublicReview, error: [NotFound, Invalid, Conflict, TooManyRequests] }).annotateMerge(doc(
      "Approve or request changes",
      "No sign-in. `revision` must be the revision the page showed (409 if the post changed meanwhile). Approving releases the post's held copies; either decision can be changed by sending the other.",
    )),
  ) {}

/** A workspace's plan, as every client reads it (docs/billing.md). */
export const BillingStatus = Schema.Struct({
  /** False when this instance has no Stripe key: every workspace may do everything. */
  enabled: Schema.Boolean,
  /** Named in BILLING_EXEMPT_WORKSPACES: always entitled, with no plan to manage. */
  exempt: Schema.Boolean,
  status: Schema.Literals(BillingStatuses),
  /** While trialing: the day the card is charged (UTC ms). */
  trialEnd: Nullable(Millis),
  /** The day the current period ends and the next charge is due (UTC ms). */
  currentPeriodEnd: Nullable(Millis),
  /** Cancelled in the portal: the plan runs to the end of the period, then stops. */
  cancelAtPeriodEnd: Schema.Boolean,
  /** While a payment has failed: when scheduling and connecting stop (UTC ms). */
  graceEndsAt: Nullable(Millis),
  /** A payment failed and its grace has ended: scheduling and connecting are closed until the card is fixed. */
  lapsed: Schema.Boolean,
  /** The first checkout starts a free trial; a workspace that had one is charged at once. */
  trialAvailable: Schema.Boolean,
  /** The last checkout was cancelled at once because its card had already had a free trial (for another workspace): starting the plan now charges at once. */
  trialRefused: Schema.Boolean,
  accountsUsed: Schema.Int,
  /** Null when there is no limit. Also the most accounts one post may go to. */
  accountLimit: Nullable(Schema.Int),
  /** The plan the subscription is on (Starter until there is one) and how often it bills. */
  plan: Schema.Literals(PlanIds),
  interval: Schema.Literals(Intervals),
  /** The least minutes between two reads of one post's numbers on this plan. */
  metricsRefreshMinutes: Schema.Int,
  /** The plans this instance sells, with the intervals that have a price. */
  offered: Schema.Array(Schema.Struct({ plan: Schema.Literals(PlanIds), intervals: Schema.Array(Schema.Literals(Intervals)) })),
  canSchedule: Schema.Boolean,
  canConnect: Schema.Boolean,
})

export const BillingUrl = Schema.Struct({ url: Schema.String })

export const PlanChoiceInput = Schema.Struct({ plan: Schema.Literals(PlanIds), interval: Schema.Literals(Intervals) })

export class Billing extends HttpApiGroup.make("billing")
  .add(
    HttpApiEndpoint.get("status", "/billing", { success: BillingStatus }).annotateMerge(doc(
      "Billing status",
      `The workspace's plan: status (none, trialing, active, past_due, canceled, incomplete), the trial end or next charge, accounts used of the plan's limit, the plan (starter, pro, agency) and interval (month, year), the plans on offer, and whether it can schedule and connect now. Posts already scheduled keep publishing while a payment is past due; after ${GRACE_DAYS} days, and when cancelled, new scheduling and new connections are refused with 402. Written only from Stripe's signed webhooks.`,
    )),
  )
  .add(
    HttpApiEndpoint.post("checkout", "/billing/checkout", { payload: PlanChoiceInput, success: BillingUrl, error: [Conflict, BadGateway] }).annotateMerge(doc(
      "Start a plan",
      `Answers the Stripe Checkout page to send the browser to, for \`plan\` (starter $${PLANS.starter.monthlyCents / 100} a month, pro $${PLANS.pro.monthlyCents / 100}, agency $${PLANS.agency.monthlyCents / 100}; about 20% less a year) and \`interval\` (month or year). ${TRIAL_DAYS}-day free trial (once per workspace and per card), card required. During the trial a workspace may connect as many different accounts as its plan's limit in all (disconnecting one does not free a place), ${TRIAL_POSTS_PER_DAY} posts may go out per UTC day, X numbers are not read, and ${TRIAL_DESCRIPTIONS_PER_DAY} alt texts a day are written with AI. 409 when this instance has no billing, the workspace is exempt, it already has a plan, or it does not sell that plan and interval.`,
    )),
  )
  .add(
    HttpApiEndpoint.post("changePlan", "/billing/plan", { payload: PlanChoiceInput, success: BillingStatus, error: [Conflict, BadGateway] }).annotateMerge(doc(
      "Change plan",
      "Moves a running plan to another plan or interval through Stripe, at once, prorated. Going up a plan charges the difference for what is left of the period straight away; going down, or changing interval, credits the unused time of the old price to the next invoice (Stripe's default). A plan in its free trial keeps the trial and is charged nothing yet. A card that is declined leaves the plan as it was (409). Nothing is disconnected on a downgrade: accounts stay connected, but one post may go to at most the new plan's accounts, and no account is added while the plan is full. Answers the new status. 409 when there is no running plan, it is already on that plan and interval, or this instance does not sell it.",
    )),
  )
  .add(
    HttpApiEndpoint.post("endTrial", "/billing/trial/end", { success: BillingStatus, error: [Conflict, BadGateway] }).annotateMerge(doc(
      "Start the plan now",
      "Ends the free trial at once: Stripe charges the first period now, and the trial's limits stop. Answers the new status. 409 when the workspace is not in its free trial.",
    )),
  )
  .add(
    HttpApiEndpoint.post("portal", "/billing/portal", { success: BillingUrl, error: [Conflict, BadGateway] }).annotateMerge(doc(
      "Manage billing",
      "Answers Stripe's customer portal, where the card changes and the plan cancels. 409 until the workspace has started a plan.",
    )),
  )
  .middleware(Authenticated) {}

export const SUPPORT = { messageChars: 5000, pageChars: 500, contextChars: 300, perHour: 10 } as const

export const SupportKind = Schema.Literals(["bug", "question", "idea"])

const SupportContext = Schema.Struct({
  build: Schema.optional(Schema.String.check(Schema.isMaxLength(SUPPORT.contextChars))),
  userAgent: Schema.optional(Schema.String.check(Schema.isMaxLength(SUPPORT.contextChars))),
  viewport: Schema.optional(Schema.String.check(Schema.isMaxLength(SUPPORT.contextChars))),
})

export const SupportRequestInput = Schema.Struct({
  kind: SupportKind,
  message: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(SUPPORT.messageChars)),
  page: Schema.optional(Schema.String.check(Schema.isMaxLength(SUPPORT.pageChars))),
  context: Schema.optional(SupportContext),
})

export const SupportReceipt = Schema.Struct({ id: Schema.String, receivedAt: Millis })

export class Support extends HttpApiGroup.make("support")
  .add(
    HttpApiEndpoint.post("send", "/support", { payload: SupportRequestInput, success: SupportReceipt, error: [Invalid, TooManyRequests] }).annotateMerge(doc(
      "Contact support",
      `Sends a bug report (\`bug\`), a question (\`question\`) or an idea (\`idea\`) to the people who run PostJr. \`message\` is 1 to ${SUPPORT.messageChars} characters; \`page\` (the path the person was on, max ${SUPPORT.pageChars}) and \`context\` (build, userAgent, viewport) are optional. The request is stored, then emailed to the support inbox with the caller's email as Reply-To, so the answer comes by email. Never put tokens or passwords in \`message\`. The call answers 200 with an \`id\` and \`receivedAt\` even when the email could not be sent. At most ${SUPPORT.perHour} per user per hour, then 429; a blank message is 422.`,
    )),
  )
  .middleware(Authenticated) {}

export class Api extends HttpApi.make("postjr")
  .add(System)
  .add(Account)
  .add(Support)
  .add(Billing)
  .add(Channels)
  .add(Groups)
  .add(Feeds)
  .add(Webhooks)
  .add(MediaGroup)
  .add(Posts)
  .add(Reviews)
  .add(ReviewPublic)
  .add(Publications)
  .add(AnalyticsGroup)
  .add(SeriesGroup)
  .annotateMerge(OpenApi.annotations({
    description: `Limits: a workspace may make ${ABUSE.requestsPerMinute} requests a minute (${ABUSE.writesPerMinute} that are not GET or HEAD), ${ABUSE.postsPerDay} posts and ${ABUSE.uploadsPerDay} uploads (${ABUSE.uploadBytesPerDay / 1_000_000_000} GB) in 24 hours, and ${ABUSE.postsWaiting} scheduled posts waiting. A workspace with no plan may make ${ABUSE.postsPerDayNoPlan} posts and upload ${ABUSE.uploadBytesPerDayNoPlan / 1_000_000} MB a day. On 429, stop and wait \`retryAfter\` seconds (also the Retry-After header) before the next call.`,
  }))
  .prefix("/v1") {}

export type Me = typeof Me.Type

export type BillingStatus = typeof BillingStatus.Type

export type Media = typeof Media.Type

export type ApiKey = typeof ApiKey.Type

export type ConnectedAgent = typeof ConnectedAgent.Type
