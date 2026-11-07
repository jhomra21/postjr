import { Context, Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware } from "effect/http-api"
import { Networks, TikTokPrivacyLevels } from "./networks.ts"
import { DeletionStates, PublicationStates } from "./publication.ts"

// ---------------------------------------------------------------- errors

export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", { message: Schema.String }, { httpApiStatus: 401 }) {}
export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", { message: Schema.String }, { httpApiStatus: 404 }) {}
export class Conflict extends Schema.TaggedError<Conflict>()("Conflict", { message: Schema.String }, { httpApiStatus: 409 }) {}
export class Invalid extends Schema.TaggedError<Invalid>()(
  "Invalid",
  { message: Schema.String, problems: Schema.optional(Schema.Record(Schema.String, Schema.Array(Schema.String))) },
  { httpApiStatus: 422 },
) {}
export class TooLarge extends Schema.TaggedError<TooLarge>()("TooLarge", { message: Schema.String }, { httpApiStatus: 413 }) {}
/** Networks whose accounts connect through the network's own consent page. */
export const OAuthNetwork = Schema.Literals(["threads", "instagram", "tiktok", "x"])

/** The network refused a request made for the owner: a connect attempt (bad password, unknown instance), or reading an account's options. */
export class ConnectFailed extends Schema.TaggedError<ConnectFailed>()("ConnectFailed", { message: Schema.String }, { httpApiStatus: 400 }) {}

// ---------------------------------------------------------------- models

export const Network = Schema.Literals(Networks)
export const PublicationState = Schema.Literals(PublicationStates)
export const DeletionState = Schema.Literals(DeletionStates)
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
  /** Per-network limits, already resolved for this channel (Mastodon reads them from its instance). */
  limits: Schema.Struct({
    maxChars: Schema.Finite,
    maxImages: Schema.Finite,
    urlLength: Schema.Finite,
    imageBytes: Schema.Finite,
    /** Width times height; null means no cap. */
    imagePixels: Schema.NullOr(Schema.Finite),
    videoBytes: Schema.Finite,
    videoPixels: Schema.NullOr(Schema.Finite),
  }),
})
export type Channel = typeof Channel.Type

export const MediaRef = Schema.Struct({ assetId: Schema.String, alt: Schema.optional(Schema.String) })
export type MediaRef = typeof MediaRef.Type

export const MediaKind = Schema.Literals(["image", "video"])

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
})

export const TikTokPrivacy = Schema.Literals(TikTokPrivacyLevels)

export const TikTokSettings = Schema.Struct({
  privacy: TikTokPrivacy,
  allowComment: Schema.optional(Schema.Boolean),
  allowDuet: Schema.optional(Schema.Boolean),
  allowStitch: Schema.optional(Schema.Boolean),
  yourBrand: Schema.optional(Schema.Boolean),
  brandedContent: Schema.optional(Schema.Boolean),
  aiGenerated: Schema.optional(Schema.Boolean),
}).annotate({
  description: "Required for a TikTok channel. `privacy` has no default: choose one of the account's privacyOptions (GET /v1/channels/:id/tiktok). "
    + "Comments, Duet, Stitch, the brand disclosures (`yourBrand`: promotes yourself; `brandedContent`: promotes a third party, which cannot be SELF_ONLY) "
    + "and the AI-generated label are off unless true. Scheduling a TikTok post records your agreement to TikTok's Music Usage Confirmation, "
    + "and with brandedContent its Branded Content Policy.",
})

/** What a TikTok account may post: read from TikTok before each post, as TikTok requires. */
export const TikTokCreator = Schema.Struct({
  nickname: Schema.String,
  username: Schema.String,
  privacyOptions: Schema.Array(TikTokPrivacy),
  commentDisabled: Schema.Boolean,
  duetDisabled: Schema.Boolean,
  stitchDisabled: Schema.Boolean,
  maxDurationSec: Schema.Finite,
})

export const Variant = Schema.Struct({
  channelId: Schema.String,
  /** null means the post's shared text. */
  body: Nullable(Schema.String),
  tiktok: Schema.optional(TikTokSettings),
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

export const Publication = Schema.Struct({
  id: Schema.String,
  postId: Schema.String,
  channelId: Schema.String,
  network: Network,
  handle: Schema.String,
  revision: Schema.Finite,
  text: Schema.String,
  dueAt: Millis,
  state: PublicationState,
  /** Set once deleting the published post from its network is requested. */
  deletion: Nullable(DeletionState),
  attemptCount: Schema.Finite,
  externalId: Nullable(Schema.String),
  externalUrl: Nullable(Schema.String),
  errorCode: Nullable(Schema.String),
  errorMessage: Nullable(Schema.String),
  updatedAt: Millis,
})
export type Publication = typeof Publication.Type

export const PublicationDetail = Schema.Struct({ ...Publication.fields, attempts: Schema.Array(Attempt) })

export const Post = Schema.Struct({
  id: Schema.String,
  body: Schema.String,
  media: Schema.Array(MediaRef),
  revision: Schema.Finite,
  variants: Schema.Array(Variant),
  publications: Schema.Array(Publication),
  createdAt: Millis,
  updatedAt: Millis,
  /** Set while "delete everywhere" waits for the networks; the post is deleted when its last copy is gone. */
  deleteRequestedAt: Nullable(Millis),
})
export type Post = typeof Post.Type

export const ScheduleInput = Schema.Struct({
  channelIds: Schema.NonEmptyArray(Schema.String),
  /** UTC milliseconds. Omit to publish now. */
  dueAt: Schema.optional(Millis),
})

export const PostInput = Schema.Struct({
  body: Schema.String,
  media: Schema.optional(Schema.Array(MediaRef)),
  variants: Schema.optional(Schema.Array(Variant)),
  schedule: Schema.optional(ScheduleInput),
})

export const CreatePostInput = Schema.Struct({
  ...PostInput.fields,
  id: Schema.optional(Schema.String),
}).annotate({
  description: "Save and optionally schedule in one atomic batch. Optional id must be a canonical uppercase ULID (otherwise 422). "
    + "An existing id returns the current post with 200 and no writes only in the same workspace with the same last save intent; otherwise 409. "
    + "Body and ordered media compare exactly; omitted media/variants are empty, variants with a null body and no tiktok settings are ignored, variants sort by channel, "
    + "and schedule compares unique sorted channelIds and the original optional dueAt, not the clamped time. A later save, schedule or cancel supersedes replay eligibility.",
})

/** Up to 20 posts, each created and scheduled on its own (see POST /posts/bulk). */
export const BulkCreateInput = Schema.Struct({ posts: Schema.Array(CreatePostInput) })
export const BatchError = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
  problems: Schema.optional(Schema.Record(Schema.String, Schema.Array(Schema.String))),
})
export const BulkCreateResult = Schema.Struct({
  results: Schema.Array(Schema.Struct({ index: Schema.Finite, post: Schema.optional(Post), error: Schema.optional(BatchError) })),
})

/** Up to 100 posts. `fromNetworks` also deletes their live copies first. */
export const DeletePostsInput = Schema.Struct({ postIds: Schema.Array(Schema.String), fromNetworks: Schema.optional(Schema.Boolean) })
export const DeletePostsResult = Schema.Struct({
  results: Schema.Array(
    Schema.Struct({ postId: Schema.String, status: Schema.Literals(["deleted", "deleting", "refused"]), message: Schema.optional(Schema.String) }),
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
    + "Body and ordered media compare exactly; omitted media/variants are empty, variants with a null body and no tiktok settings are ignored, variants sort by channel, "
    + "and schedule compares unique sorted channelIds and the original optional dueAt. Explicit schedule replaces scheduled targets; omitting it preserves their times and channels. "
    + "A later save, schedule or cancel supersedes replay eligibility.",
})

export const ApiKey = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  prefix: Schema.String,
  createdAt: Millis,
  lastUsedAt: Nullable(Millis),
})

// ---------------------------------------------------------------- middleware

/** Resolves the caller from the session cookie or an `Authorization: Bearer jp_...` key. */
export class Authenticated extends HttpApiMiddleware.Service<Authenticated, { provides: CurrentWorkspace }>()("Authenticated", {
  error: Unauthorized,
}) {}

export class CurrentWorkspace extends Context.Service<CurrentWorkspace, {
  readonly workspaceId: string
  readonly userId: string
  /** What signed this request in: an API key or a session, by id. */
  readonly credential: { readonly kind: "key" | "session"; readonly id: string }
}>()(
  "CurrentWorkspace",
) {}

// ---------------------------------------------------------------- groups

const Id = { id: Schema.String }

export class System extends HttpApiGroup.make("system").add(
  HttpApiEndpoint.get("health", "/health", {
    success: Schema.Struct({
      ok: Schema.Boolean,
      /** Social sign-in methods this instance has credentials for. */
      signIn: Schema.Struct({ github: Schema.Boolean, google: Schema.Boolean }),
      /** This instance can send mail, so it offers password reset and email verification. */
      mail: Schema.Boolean,
      /** Networks that need the owner's developer app, and whether this instance has it. */
      networks: Schema.Struct({ threads: Schema.Boolean, instagram: Schema.Boolean, tiktok: Schema.Boolean, x: Schema.Boolean }),
      /** True only in local end-to-end runs. */
      testNetwork: Schema.Boolean,
    }),
  }),
) {}

export class Account extends HttpApiGroup.make("account")
  .add(HttpApiEndpoint.get("me", "/me", { success: Me }))
  .add(HttpApiEndpoint.get("listKeys", "/api-keys", { success: Schema.Array(ApiKey) }))
  .add(
    HttpApiEndpoint.post("createKey", "/api-keys", {
      payload: Schema.Struct({ name: Schema.NonEmptyString }),
      success: Schema.Struct({ ...ApiKey.fields, key: Schema.String }),
    }),
  )
  .add(HttpApiEndpoint.delete("revokeKey", "/api-keys/:id", { params: Id, success: Schema.Void, error: NotFound }))
  .middleware(Authenticated) {}

export class Channels extends HttpApiGroup.make("channels")
  .add(HttpApiEndpoint.get("list", "/channels", { success: Schema.Array(Channel) }))
  .add(
    HttpApiEndpoint.post("connectFake", "/channels/fake", {
      payload: Schema.Struct({ handle: Schema.NonEmptyString }),
      success: Channel,
      error: [NotFound, ConnectFailed],
    }),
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
      error: [NotFound, ConnectFailed],
    }),
  )
  .add(
    HttpApiEndpoint.post("startMastodon", "/channels/mastodon/connect", {
      payload: Schema.Struct({ instance: Schema.NonEmptyString }),
      success: Schema.Struct({ url: Schema.String }),
      error: ConnectFailed,
    }),
  )
  .add(
    HttpApiEndpoint.get("finishMastodon", "/channels/mastodon/callback", {
      query: { code: Schema.optional(Schema.String), state: Schema.String, error: Schema.optional(Schema.String) },
      success: Schema.Void,
    }),
  )
  /** Networks that connect through their own consent page: answers the page to send the browser to. */
  .add(
    HttpApiEndpoint.post("startOAuth", "/channels/oauth/:network/connect", {
      params: { network: OAuthNetwork },
      success: Schema.Struct({ url: Schema.String }),
      error: ConnectFailed,
    }),
  )
  /** Where the network's consent page sends the browser back; redirects to /channels with the outcome. */
  .add(
    HttpApiEndpoint.get("finishOAuth", "/channels/oauth/:network/callback", {
      params: { network: OAuthNetwork },
      query: { code: Schema.optional(Schema.String), state: Schema.String, error: Schema.optional(Schema.String), error_description: Schema.optional(Schema.String) },
      success: Schema.Void,
    }),
  )
  /**
   * Starts connecting this channel again through its network's consent page,
   * for networks with one (Mastodon and the OAuth networks). The callback
   * refuses a different account instead of adding it. Bluesky reconnects
   * through connectBluesky with channelId.
   */
  .add(
    HttpApiEndpoint.post("reconnect", "/channels/:id/reconnect", {
      params: Id,
      success: Schema.Struct({ url: Schema.String }),
      error: [NotFound, ConnectFailed],
    }),
  )
  .add(HttpApiEndpoint.post("check", "/channels/:id/check", { params: Id, success: Channel, error: NotFound }))
  /** A TikTok channel's posting options, read from TikTok now. Show them before posting, as TikTok requires. */
  .add(HttpApiEndpoint.get("tiktok", "/channels/:id/tiktok", { params: Id, success: TikTokCreator, error: [NotFound, ConnectFailed] }))
  .add(HttpApiEndpoint.delete("disconnect", "/channels/:id", { params: Id, success: Schema.Void, error: NotFound }))
  .middleware(Authenticated) {}

export class MediaGroup extends HttpApiGroup.make("media")
  /**
   * The raw file is the body, typed by Content-Type. Images: JPEG, PNG, WebP or
   * GIF up to 20 MB. Video: MP4 or QuickTime up to VIDEO_TARGET.maxBytes, with
   * Content-Length and the headers x-media-width, x-media-height and
   * x-media-duration-ms. J-Post does not process media: send files already
   * sized for the networks you post to (the web composer does this).
   */
  .add(HttpApiEndpoint.post("upload", "/media", { success: Media, error: [Invalid, TooLarge] }))
  .add(HttpApiEndpoint.get("get", "/media/:id", { params: Id, success: Media, error: NotFound }))
  .add(HttpApiEndpoint.get("file", "/media/:id/file", { params: Id, success: Schema.Void, error: NotFound }))
  .add(HttpApiEndpoint.post("describe", "/media/:id/describe", { params: Id, success: Schema.Struct({ alt: Schema.String }), error: [Invalid, NotFound] }))
  .middleware(Authenticated) {}

export class Posts extends HttpApiGroup.make("posts")
  .add(
    HttpApiEndpoint.get("list", "/posts", {
      query: { limit: Schema.optional(Schema.FiniteFromString), offset: Schema.optional(Schema.FiniteFromString) },
      success: Schema.Array(Post),
    }),
  )
  .add(HttpApiEndpoint.post("create", "/posts", { payload: CreatePostInput, success: Post, error: [Invalid, Conflict] }))
  /**
   * Creates up to 20 posts, each on its own: one bad item fails alone with its
   * problems, and a retry with the same client ids changes nothing. Send more
   * requests for more posts (the cap keeps each request inside the Free plan's CPU).
   */
  .add(HttpApiEndpoint.post("bulk", "/posts/bulk", { payload: BulkCreateInput, success: BulkCreateResult, error: Invalid }))
  /**
   * Deletes up to 100 posts. Without `fromNetworks`, a post still live on a
   * network is refused; with it, its scheduled copies are cancelled, its live
   * copies are deleted from the networks, and the post goes when the last is
   * gone ("deleting"). A post still publishing is always refused, and so is
   * one with a copy on a network that cannot delete posts (TikTok) until that
   * copy is marked deleted. A copy marked published by its link alone has no
   * network id, so it stays on its network and does not hold the post.
   */
  .add(HttpApiEndpoint.post("deleteMany", "/posts/delete", { payload: DeletePostsInput, success: DeletePostsResult, error: Invalid }))
  .add(HttpApiEndpoint.get("get", "/posts/:id", { params: Id, success: Post, error: NotFound }))
  .add(HttpApiEndpoint.patch("update", "/posts/:id", { params: Id, payload: UpdatePostInput, success: Post, error: [NotFound, Invalid, Conflict] }))
  .add(HttpApiEndpoint.post("schedule", "/posts/:id/schedule", { params: Id, payload: ScheduleInput, success: Post, error: [NotFound, Invalid] }))
  .add(HttpApiEndpoint.post("cancel", "/posts/:id/cancel", { params: Id, success: Post, error: NotFound }))
  /**
   * Deletes a post or draft with its scheduled publications. 409 while any copy
   * is live on a network (delete it there with POST /publications/:id/delete,
   * or by hand and then POST /publications/:id/mark-deleted on TikTok) or
   * still publishing.
   */
  .add(HttpApiEndpoint.delete("delete", "/posts/:id", { params: Id, success: Schema.Void, error: [NotFound, Conflict] }))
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
      },
      success: Schema.Array(Publication),
    }),
  )
  .add(HttpApiEndpoint.get("get", "/publications/:id", { params: Id, success: PublicationDetail, error: NotFound }))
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
    }),
  )
  /** Deletes a published copy from its network, in the background. 409 on a network whose API cannot delete posts (TikTok): use mark-deleted. */
  .add(HttpApiEndpoint.post("delete", "/publications/:id/delete", { params: Id, success: PublicationDetail, error: [NotFound, Conflict] }))
  /**
   * Records that you deleted a published copy yourself, on a network whose API
   * cannot delete posts (TikTok). Its J-Post post can then be deleted. 409 for
   * any other copy.
   */
  .add(HttpApiEndpoint.post("markDeleted", "/publications/:id/mark-deleted", { params: Id, success: PublicationDetail, error: [NotFound, Conflict] }))
  /** Deletes from the networks, keeping the J-Post posts: publications by id and every live copy of the posts named. */
  .add(HttpApiEndpoint.post("deleteMany", "/publications/delete", { payload: DeleteFromNetworksInput, success: DeleteFromNetworksResult, error: Invalid }))
  .middleware(Authenticated) {}

export class Api extends HttpApi.make("j-post")
  .add(System)
  .add(Account)
  .add(Channels)
  .add(MediaGroup)
  .add(Posts)
  .add(Publications)
  .prefix("/v1") {}

export type Me = typeof Me.Type
export type Media = typeof Media.Type
export type ApiKey = typeof ApiKey.Type
export type PublicationDetail = typeof PublicationDetail.Type
