import { CallerAuthorization, type Client, makeClient, toProblem } from "@postjr/client"
import { Api, type BadGateway, type Conflict, type ConnectFailed, type PlanRequired, CreateFeedInput, CreateGroupInput, CreatePostInput, CreateReviewLinkInput, CreateWebhookInput, CURSOR_CHARS, DeleteFromNetworksInput, DeletePostsInput, type Forbidden, Invalid, MAX_BULK, MediaFromUrlInput, type NotFound, PostInput, PreviewFeedInput, ScheduleInput, SEARCH_CHARS, SupportRequestInput, type TooLarge, type TooManyRequests, type Unauthorized, UpdateFeedInput, UpdateGroupInput, UpdatePostInput, View, WaitForPublicationsInput, WEBHOOK_EVENTS } from "@postjr/domain/api"
import { METRICS_REFRESH_WORDS } from "@postjr/domain/billing"
import { metricsReported, readableOn } from "@postjr/domain/networks"
import { InMemoryTransport, type JSONRPCMessage, McpServer, type McpRequestContext } from "@modelcontextprotocol/server"
import { createMcpHandler } from "agents/mcp/server"
import { Context, Effect, Schema } from "effect"
import type { HttpClientError, HttpClientResponse } from "effect/http"
import { HttpApi, OpenApi } from "effect/http-api"
import { resolveCaller } from "./caller.ts"
import { env } from "./env.ts"
import { apiHandler } from "./http.ts"
import { MCP_SCOPES } from "./mcp-auth-options.ts"

/**
 * MCP over Streamable HTTP through Cloudflare's stateless handler. It serves
 * both the 2026-07-28 per-request protocol and 2025-era `initialize` clients,
 * with no Durable Object.
 *
 * Every tool is a presentation of one API endpoint (docs/one-api-many-clients.md):
 * it calls the endpoint through the shared client, in process, with the
 * caller's own bearer token, and answers the API's own body. No tool reaches a
 * service or the database. MCP-only summaries never change REST OpenAPI descriptions.
 */

/**
 * Effect Schema as a Standard Schema with JSON Schema, which the MCP SDK
 * validates and lists. Each JSON Schema is converted once and kept. The SDK
 * converts every tool's schema on each tools/list, and the called tool's before
 * each modern-era tools/call, keeping it only on that request's server, which
 * the stateless handler builds per request. The SDK copies what it gets and
 * does not change it.
 */
const input = <S extends Schema.Codec<any, any, never, never>>(schema: S) => {
  const standard = Schema.toStandardJSONSchemaV1(Schema.toStandardSchemaV1(schema))["~standard"]
  const converted = new Map<string, ReturnType<typeof standard.jsonSchema.input>>()

  const stripDescriptions = (value: Schema.Json): Schema.Json =>
    Array.isArray(value)
      ? value.map(stripDescriptions)
      : Schema.is(Schema.JsonObject)(value)
        ? Object.fromEntries(Object.keys(value).filter((key) => key !== "description").map((key) => [key, stripDescriptions(value[key]!)]))
        : value

  const once = (io: "input" | "output") => (options: Parameters<typeof standard.jsonSchema.input>[0]) => {
    const key = `${io} ${options.target}`
    let json = converted.get(key)

    if (!json) {
      json = Schema.decodeUnknownSync(Schema.JsonObject)(
        stripDescriptions(Schema.decodeUnknownSync(Schema.Json)(standard.jsonSchema[io](options))),
      )
      converted.set(key, json)
    }

    return json
  }

  return { "~standard": { ...standard, jsonSchema: { input: once("input"), output: once("output") } } }
}

/** Each endpoint's description from the contract, read once at startup (no I/O). */
const descriptions = new Map<string, string>()

HttpApi.reflect(Api, {
  onGroup: () => {},
  onEndpoint: ({ group, endpoint, mergedAnnotations }) => {
    const description = Context.getOrUndefined(mergedAnnotations, OpenApi.Description)

    if (description) descriptions.set(`${group.identifier}.${endpoint.identifier}`, description)
  },
})

/**
 * The client, built at startup with each tool's call and input decoder (in
 * `tool` below), so the first tools/call does not build them; none of it does
 * I/O. It has no key of its own; each call carries the caller's
 * (CallerAuthorization), and its fetch is the API handler.
 */
const client = Effect.runSync(makeClient({ baseUrl: env.APP_URL, fetch: (input, init) => apiHandler.handler(new Request(input, init)) }))

/** What a call can fail with: the contract's errors (typed, though response-only mode answers them as responses), a request that got no answer, or arguments the contract refuses. */
type CallError = HttpClientError.HttpClientError | Schema.SchemaError | Unauthorized | Forbidden | NotFound | Conflict | Invalid | TooLarge | TooManyRequests | ConnectFailed | PlanRequired | BadGateway

type Call = Effect.Effect<HttpClientResponse.HttpClientResponse, CallError>

type Group = keyof Client

/** The derived endpoints of a group. Media's hand-written download takes one argument like them, so it is left out by name; upload and describe take two. */
type Endpoint<G extends Group> = Exclude<{ [K in keyof Client[G]]: Client[G][K] extends (request: any) => any ? K : never }[keyof Client[G]], "download">

type RequestOf<G extends Group, K extends Endpoint<G>> = Client[G][K] extends (request: infer R) => any ? Omit<NonNullable<R>, "responseMode"> : never

/**
 * What a client may assume before it runs a tool. Claude's and ChatGPT's directories both require a title and
 * the hints on every tool, so each is spelled out and `tool` cannot be called without them.
 * - readOnlyHint: changes nothing.
 * - destructiveHint: can delete or overwrite, or send something that cannot be taken back (a publish).
 * - idempotentHint: the same call again changes nothing more.
 * - openWorldHint: reaches a network, a feed, a webhook address or a link outside PostJr.
 */
interface Annotations {
  readonly title: string
  readonly readOnlyHint: boolean
  readonly destructiveHint: boolean
  readonly idempotentHint: boolean
  readonly openWorldHint: boolean
}

interface Reach {
  readonly openWorld?: boolean
  readonly idempotent?: boolean
}

const reads = (title: string, { openWorld = false }: Reach = {}): Annotations => ({ title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: openWorld })

/** A write that only adds. */
const adds = (title: string, { openWorld = false, idempotent = false }: Reach = {}): Annotations => ({ title, readOnlyHint: false, destructiveHint: false, idempotentHint: idempotent, openWorldHint: openWorld })

/** A write that can delete, overwrite or publish. */
const changes = (title: string, { openWorld = false, idempotent = false }: Reach = {}): Annotations => ({ title, readOnlyHint: false, destructiveHint: true, idempotentHint: idempotent, openWorldHint: openWorld })

interface Tool {
  readonly name: string
  readonly annotations: Annotations
  /** `group.endpoint` in the contract; listed as `_meta["postjr/endpoint"]` so a client can see what each tool calls. */
  readonly endpoint: string
  readonly input?: ReturnType<typeof input>
  /** Concise MCP-only replacement; REST OpenAPI descriptions are unchanged. */
  readonly summary?: string
  /** Where this tool differs from the endpoint it calls, or names the tools an agent uses where the contract names endpoints. */
  readonly note?: string
  /** The call, derived from the label, so the label and the call cannot disagree; a refusal before any call; or a hand-written client call that answers its decoded body (media's raw endpoints). */
  readonly run: (args: any) => Call | { readonly refused: string } | { readonly value: Effect.Effect<unknown, CallError> }
}

const tool = <S extends Schema.Codec<any, any, never, never>, G extends Group, K extends Endpoint<G>>(o: {
  readonly name: string
  readonly annotations: Annotations
  readonly group: G
  readonly endpoint: K
  readonly schema?: S
  readonly request: (args: S["Type"]) => RequestOf<G, K>
  readonly summary?: string
  readonly note?: string
  /** A problem with the arguments the contract cannot express, answered as Invalid without calling. */
  readonly refuse?: (args: S["Type"]) => string | undefined
}): Tool => {
  // SAFETY: Endpoint<G> names only the group's one-argument calls, and RequestOf<G, K> is that call's request without the response mode set here.
  const call = client[o.group][o.endpoint] as (request: RequestOf<G, K> & { readonly responseMode: "response-only" }) => Call
  const schema = o.schema && input(o.schema)
  // The SDK checks arguments with this decoder, which Effect builds on first use: build it now. The result is discarded.
  void schema?.["~standard"].validate({})

  return {
    name: o.name,
    annotations: o.annotations,
    endpoint: `${o.group}.${String(o.endpoint)}`,
    input: schema,
    summary: o.summary,
    note: o.note,
    run: (args) => {
      const refused = o.refuse?.(args)

      return refused ? { refused } : call({ ...o.request(args), responseMode: "response-only" })
    },
  }
}

const DescribeMedia = input(Schema.Struct({ id: Schema.String, language: Schema.optional(Schema.String) }))

void DescribeMedia["~standard"].validate({})

const Id = Schema.Struct({ id: Schema.String })
const ChannelId = Schema.Struct({ channelId: Schema.String })
const PostId = Schema.Struct({ postId: Schema.String })
const byId = (a: { readonly id: string }) => ({ params: { id: a.id } })

/** The tools: names and argument names are what agents already use. */
const TOOLS: ReadonlyArray<Tool> = [
  tool({
    name: "get_billing", annotations: reads("Get plan and billing status"), group: "billing", endpoint: "status", request: () => ({}),
    summary: "The workspace's plan (Starter, Pro or Agency, monthly or yearly): status, trial end or next charge, accounts used of the limit, how many accounts one post may go to, and whether it can schedule and connect now. Read-only; a refused schedule or connect (402 PlanRequired) is explained here. In the free trial a workspace connects up to its plan's number of different accounts in all, up to 20 posts go out a UTC day, and X numbers are not read until the plan starts.",
  }),
  tool({ name: "whoami", annotations: reads("Show who this key acts for"), group: "account", endpoint: "me", request: () => ({}), summary: "The user and workspace this key acts for." }),
  tool({
    name: "contact_support", annotations: adds("Contact PostJr support"), group: "support", endpoint: "send", schema: SupportRequestInput, request: (a) => ({ payload: a }),
    summary: "Send a bug report, question or idea to PostJr support; they reply by email to this account's address. Required: kind (bug, question, idea) and message (1–5,000 chars). Optional page and context (build, userAgent, viewport). Never include tokens or passwords. At most 10 an hour.",
  }),
  tool({ name: "list_channels", annotations: reads("List connected accounts"), group: "channels", endpoint: "list", request: () => ({}), summary: "List connected channels with network, handle, status and limits." }),
  tool({
    name: "disconnect_channel", annotations: changes("Disconnect an account", { idempotent: true }), group: "channels", endpoint: "disconnect", schema: ChannelId, request: (a) => ({ params: { id: a.channelId } }),
    summary: "Disconnect a channel: deletes its credentials and cancels its scheduled publications. Posts already published stay on the network. Connecting or reconnecting needs the network's consent page in a browser, so it is not a tool. Required: channelId.",
  }),
  tool({ name: "check_channel", annotations: reads("Check an account's connection", { openWorld: true }), group: "channels", endpoint: "check", schema: ChannelId, request: (a) => ({ params: { id: a.channelId } }), summary: "Check a channel's connection. Required: channelId." }),
  tool({ name: "get_reddit_options", annotations: reads("Get Reddit subreddits and flairs", { openWorld: true }), group: "channels", endpoint: "reddit", schema: Schema.Struct({ channelId: Schema.String, subreddit: Schema.optional(Schema.String) }), request: (a) => ({ params: { id: a.channelId }, query: { subreddit: a.subreddit } }), summary: "List the subreddits a Reddit channel follows. Required: channelId. With subreddit (a name, r/name or link) it also returns that subreddit's flairs and flairRequired; a Reddit post needs the subreddit chosen in its reddit variant, and a flairId when flairRequired is true." }),
  tool({ name: "get_tiktok_options", annotations: reads("Get TikTok posting options", { openWorld: true }), group: "channels", endpoint: "tiktok", schema: ChannelId, request: (a) => ({ params: { id: a.channelId } }), summary: "Get TikTok privacy options and limits for a channel. Required: channelId. A TikTok post's privacy must be one of privacyOptions. canInbox says whether mode inbox (a draft for the creator's TikTok inbox) is available; if false the channel must reconnect." }),
  tool({
    name: "list_pinterest_boards", annotations: reads("List Pinterest boards", { openWorld: true }), group: "channels", endpoint: "pinterestBoards", schema: Schema.Struct({ channelId: Schema.String, boardId: Schema.optional(Schema.String) }),
    request: (a) => ({ params: { id: a.channelId }, query: { boardId: a.boardId } }),
    summary: "List the boards of a Pinterest channel, read from Pinterest now. Required: channelId. Give boardId to also get that board's sections. A Pin's boardId must be one of the boards listed; there is no default.",
  }),
  tool({ name: "list_groups", annotations: reads("List account groups"), group: "groups", endpoint: "list", request: () => ({}), summary: "List saved channel groups." }),
  tool({ name: "create_group", annotations: adds("Create an account group"), group: "groups", endpoint: "create", schema: CreateGroupInput, request: (a) => ({ payload: a }), summary: "Create a group. Required: non-empty name (max 200 chars); channelIds must belong to this workspace. Optional startingText and startingVariants (channelId, body and, for an X account, xCommunityId: the X Community link or number its posts go to; members only) are what a new draft starts with when the group is picked in the composer." }),
  tool({
    name: "update_group", annotations: changes("Update an account group", { idempotent: true }), group: "groups", endpoint: "update", schema: Schema.Struct({ id: Schema.String, ...UpdateGroupInput.fields }),
    request: ({ id, ...payload }) => ({ params: { id }, payload }),
    summary: "Update a group. Required: id; optional name, publishTarget, position and expectedRevision. channelIds replaces the full member list; startingText (null clears) and startingVariants (replaces the list; each has channelId, body or null, and for X an xCommunityId) set the starting content; stale expectedRevision returns 409.",
  }),
  tool({ name: "delete_group", annotations: changes("Delete an account group", { idempotent: true }), group: "groups", endpoint: "delete", schema: Id, request: byId, summary: "Delete a group. Its channels stay connected. Required: id." }),
  tool({
    name: "list_feeds", annotations: reads("List followed feeds"), group: "feeds", endpoint: "list", schema: Schema.Struct({ view: View }), request: (a) => ({ query: a }),
    summary: "List followed RSS/Atom feeds with status, last error and draft count. Set view: brief to omit templates and item previews.",
  }),
  tool({
    name: "add_feed", annotations: adds("Follow an RSS or Atom feed", { openWorld: true, idempotent: true }), group: "feeds", endpoint: "create", schema: CreateFeedInput, request: (a) => ({ payload: a }),
    summary: "Follow an RSS/Atom feed (https, public host; 20 per workspace). New items become drafts, never published posts. Required: url. Optional name, template (default \"{title} {link}\"; also {summary}, {author}, {feed}), channelIds or groupId for the drafts' accounts, firstFetch latest (default, drafts the newest item) or none. Checked about every 30 minutes. Re-adding a URL returns the existing feed. Use view: brief for a short answer.",
  }),
  tool({ name: "preview_feed", annotations: reads("Preview a feed", { openWorld: true }), group: "feeds", endpoint: "preview", schema: PreviewFeedInput, request: (a) => ({ payload: a }), summary: "Read a feed's title and newest items with add_feed's checks, without following it or making a draft. Required: url." }),
  tool({
    name: "update_feed", annotations: changes("Update a followed feed", { idempotent: true }), group: "feeds", endpoint: "update", schema: Schema.Struct({ id: Schema.String, ...UpdateFeedInput.fields }),
    request: ({ id, ...payload }) => ({ params: { id }, payload }),
    summary: "Change a feed. Required: id. Optional name, template, channelIds or groupId (setting one clears the other) and status active|paused (a paused feed is not checked). Drafts already made keep their text. Stale expectedRevision returns 409.",
  }),
  tool({ name: "check_feed", annotations: adds("Check a feed for new items", { openWorld: true }), group: "feeds", endpoint: "check", schema: Id, request: byId, summary: "Read a feed now and draft its new items; once a minute per feed, sooner returns 409. A failing feed keeps its error in lastError. Required: id." }),
  tool({ name: "remove_feed", annotations: changes("Stop following a feed", { idempotent: true }), group: "feeds", endpoint: "remove", schema: Id, request: byId, summary: "Stop following a feed. Drafts it made stay. Required: id." }),
  tool({
    name: "list_webhooks", annotations: reads("List webhook endpoints"), group: "webhooks", endpoint: "list", request: () => ({}),
    summary: "List the workspace's webhook endpoints (up to 5) with status, last delivery result and failure count; secrets are never listed. A disabled endpoint stopped receiving events after repeated failures.",
  }),
  tool({
    name: "create_webhook", annotations: adds("Create a webhook endpoint", { openWorld: true }), group: "webhooks", endpoint: "create", schema: CreateWebhookInput, request: (a) => ({ payload: a }),
    summary: `Register an HTTPS URL (public host, no port or credentials; 5 per workspace) that receives ${WEBHOOK_EVENTS.join(", ")} as signed JSON POSTs. Required: url. The answer holds the signing secret once, in secret: keep it, it cannot be read again. Verify each request's PostJr-Signature header (t=<unix>,v1=<hex HMAC-SHA256 of "t.body"> with the secret).`,
  }),
  tool({ name: "test_webhook", annotations: adds("Send a test webhook", { openWorld: true }), group: "webhooks", endpoint: "test", schema: Id, request: byId, summary: "Send one signed webhook.test event now and return what the endpoint answered (ok, status, error). A disabled endpoint that accepts it is enabled again. Required: id." }),
  tool({ name: "delete_webhook", annotations: changes("Delete a webhook endpoint", { idempotent: true }), group: "webhooks", endpoint: "delete", schema: Id, request: byId, summary: "Delete a webhook endpoint and its queued deliveries. Required: id." }),
  tool({ name: "get_media", annotations: reads("Get an uploaded file"), group: "media", endpoint: "get", schema: Id, request: byId, summary: "Get stored media facts. Required: id." }),
  {
    name: "describe_media", annotations: reads("Suggest alt text for an image"), endpoint: "media.describe", input: DescribeMedia,
    summary: "Suggest alt text for an uploaded image: its stored description, else its own caption, else Workers AI. Required: id. Optional language (default en). A video has no frame to read here, so give it alt text through upload_media_from_url or the post's media alt.",
    run: (a: { readonly id: string; readonly language?: string }) => ({ value: client.media.describe(a.id, { language: a.language ?? "en" }) }),
  },
  tool({ name: "upload_media_from_url", annotations: adds("Upload media from a link", { openWorld: true }), group: "media", endpoint: "fromUrl", schema: MediaFromUrlInput, request: (a) => ({ payload: a }), summary: "Fetch and store a public HTTPS image (20 MiB max) or video (95 MB max); at most 3 redirects and 20 seconds. Required: url. Optional alt fills an empty asset description." }),
  tool({
    name: "list_posts", annotations: reads("List posts"), group: "posts", endpoint: "list", schema: Schema.Struct({
      limit: Schema.optional(Schema.Finite),
      offset: Schema.optional(Schema.Finite),
      cursor: Schema.optional(Schema.String.check(Schema.isMaxLength(CURSOR_CHARS))),
      q: Schema.optional(Schema.String.check(Schema.isMaxLength(SEARCH_CHARS))),
      view: View,
    }),
    request: (a) => ({ query: a }),
    summary: "List posts, newest edited first. limit defaults to 50 (max 200); cursor (max 100 chars) is preferred over offset. Optional q searches body text (max 100 chars). Set view: brief to omit content.",
  }),
  tool({ name: "get_post", annotations: reads("Get a post"), group: "posts", endpoint: "get", schema: Schema.Struct({ id: Schema.String, view: View }), request: (a) => ({ params: { id: a.id }, query: { view: a.view } }), summary: "Get a post and its publications. Required: id. Set view: brief to omit content and media." }),
  tool({
    name: "create_post", annotations: changes("Create a post, optionally schedule or publish it", { openWorld: true }), group: "posts", endpoint: "create", schema: Schema.Struct({ ...CreatePostInput.fields, view: View }), request: (a) => ({ payload: a }),
    summary: "Required: body (max 100,000 chars). Optional id must be an uppercase ULID for safe retries. schedule publishes to 1–100 workspace channelIds; send dueAt (UTC ms) or at (ISO 8601 with offset/Z), not both; omit both to publish now. schedule.repeat (daily, weekly, monthly in an IANA timeZone) makes it a series, with the fields schedule_post takes. Up to 4 images or 1 video on X, Bluesky and Mastodon; Instagram takes a carousel of up to 20 images and videos mixed (one video alone is a Reel), Threads and LinkedIn up to 20 images; scheduled media needs resolvable alt text. TikTok: one video, or up to 35 images as a photo carousel (JPEG or WebP, 20 MB each, scaled to 1080p by PostJr; optional tiktok.title up to 90 chars, the text is the description up to 4,000; tiktok.autoAddMusic true has TikTok pick music for a direct photo post); a TikTok copy needs privacy in that channel's tiktok variant, one of the options get_tiktok_options returns (no Duet or Stitch for photos), or set tiktok.mode inbox (needs canInbox) to send a draft to the creator's TikTok inbox: the copy ends published with inbox true, and nothing is posted until the creator finishes it in TikTok; scheduling records agreement to TikTok's music-use terms. YouTube Shorts: one vertical or square video of up to 3 minutes and nothing else; the title is the channel's youtube.title (up to 100 UTF-16 characters, no < or >, refused rather than cut) or, when none is set, the text's first line cut to 100; the whole text is the description (5,000 bytes); by posting the person confirms they have the rights to the video and that it follows YouTube's Terms of Service and Community Guidelines; the channel's youtube variant must set privacy (public, unlisted or private) and madeForKids (true or false), with no default. Telegram: text up to 4096 chars, or an album of up to 10 images, or one video up to 50 MB, with the text as caption (up to 1024 chars); no settings. Pinterest: one Pin, an image, 2 to 5 images or one video of 4 seconds to 15 minutes (text only is refused); title is the first line (100 chars), description (800) the lines after it when the first line fits the title, otherwise the whole text, link the first http(s) address in the text, alt text the image's; the channel's pinterest variant must set boardId, one of the boards list_pinterest_boards returns (no default), optionally boardSectionId. Slack: text up to 3,000 chars and up to 10 images (PNG, JPEG, GIF) in one channel, sent as the PostJr app; later parts are replies in the message's thread. Reddit: the first line of the text is the title (up to 300 chars, never cut), the rest the body; one image makes an image post (title only); no video; the channel's reddit variant must set subreddit (one get_reddit_options lists) and a flairId when that subreddit requires one; nsfw and spoiler are off unless true. Variants override text by channel; shortenLinks true sends each http(s) link in the text as a short link on this app (the post keeps the original text; get_post lists each link's clicks in shortLinks), counted in every thread part; thread lists follow-up parts (each body, media and optional delayMinutes, 1 to 10080: how long after the part before it goes out; omit to send right after; or minLikes / minReplies: wait until the first post has that many (minReplies counts other people's replies, not your own earlier parts; likes readable on " + readableOn("likes") + ", replies on " + readableOn("replies") + "), looked at after 2 min, 5, 15, 30, 1 h, then hourly to 6 h, then every 6 h, given up after 7 days with the copy published and partsNote saying why), sent in order as replies on X, Bluesky, Mastodon and Threads and as comments on Instagram (which needs instagram_manage_comments) and Reddit; TikTok, LinkedIn, YouTube, Telegram and Pinterest send only part 1; variants[].later sets one timing for all later parts on that channel; a thread waiting for a part stays scheduled with betweenParts true until its last part is out; check_post reports each part; canvas max 24 items, notes max 24 (10,000 chars each), and attachedNotes must name them. needsApproval true holds its scheduled copies until a reviewer approves through a link from create_review_link. X posts spend API credits. Use view: brief to omit post content and media.",
  }),
  tool({ name: "check_post", annotations: reads("Check a post against each network's limits"), group: "posts", endpoint: "check", schema: PostInput, request: (a) => ({ payload: a }), summary: "Validate a post without saving; returns each channel's final text, length, limit and problems." }),
  tool({
    name: "create_posts", annotations: changes("Create several posts", { openWorld: true }), group: "posts", endpoint: "bulk", schema: Schema.Struct({ posts: Schema.Array(CreatePostInput), view: View }), request: (a) => ({ payload: a }),
    summary: `Create up to ${MAX_BULK} posts per call; each item has create_post's fields and rules. Give each a canonical uppercase ULID id for safe retries. Use view: brief to omit content and media.`,
  }),
  tool({
    name: "update_post", annotations: changes("Edit a post", { openWorld: true, idempotent: true }), group: "posts", endpoint: "update", schema: Schema.Struct({ postId: Schema.String, ...UpdatePostInput.fields }),
    request: ({ postId, ...payload }) => ({ params: { id: postId }, payload }),
    summary: "Replace a post's content. Required: postId and body (max 100,000 chars). Send media, thread, canvas, notes, attachedNotes, variants, channelIds and shortenLinks to keep them; omitted fields are cleared. Stale expectedRevision returns 409. Scheduling requires expectedRevision and create_post's schedule rules. To send one scheduled copy as a draft instead of publishing it, save without schedule (the copies keep their times) with that channel's variant set to tiktok.mode inbox (needs canInbox) or youtube.privacy private; the copy's sendsAsDraft is then true. Set tiktok.mode direct with a privacy, or a public youtube privacy, to publish it instead.",
  }),
  tool({
    name: "schedule_post", annotations: changes("Schedule or publish a post", { openWorld: true }), group: "posts", endpoint: "schedule", schema: Schema.Struct({ postId: Schema.String, ...ScheduleInput.fields, view: View }),
    request: ({ postId, ...payload }) => ({ params: { id: postId }, payload }),
    summary: "Schedule a post. Required: postId and 1–100 channelIds. Send dueAt (UTC ms) or at (ISO 8601 with offset/Z), not both; omit both to publish now. Optional repeat makes a series: frequency daily|weekly (weekdays mon..sun)|monthly (monthDay 1–31), time HH:MM, timeZone (IANA, required), until (YYYY-MM-DD) or count; the time is then the start. endSeries (a series id from list_series) ends that series in the same write, only if this schedule lands. Missing media alt text must be resolvable. A channel whose variant sets tiktok.mode inbox or youtube.privacy private sends a draft at that time (see update_post). Use view: brief to omit content and media.",
  }),
  tool({ name: "cancel_post", annotations: changes("Move a scheduled post to drafts", { idempotent: true }), group: "posts", endpoint: "cancel", schema: PostId, request: (a) => ({ params: { id: a.postId }, query: {} }), summary: "Cancel the post's scheduled publications. Nothing is sent at their time, and a post with nothing else sent or scheduled returns to Drafts with its text and media (publications' returnsToDrafts says so before you call). Required: postId. For a repeating post this skips that occurrence only, and the post is not a draft; cancel_series ends the series." }),
  tool({
    name: "create_review_link", annotations: adds("Create a client review link", { openWorld: true }), group: "reviews", endpoint: "createLink", schema: Schema.Struct({ postId: Schema.String, ...CreateReviewLinkInput.fields }),
    request: ({ postId, ...payload }) => ({ params: { id: postId }, payload }),
    summary: "Share a post with a client for sign-off. Returns a url anyone can open without an account to see the previews and leave comments, Approve or Request changes; the secret is in the url and shown only now. Required: postId. Optional expiresInDays (1–90, default 14); needsApproval true holds the post's scheduled copies until approved, false lifts the hold.",
  }),
  tool({
    name: "set_review_requirement", annotations: changes("Turn the approval hold on or off", { openWorld: true, idempotent: true }), group: "reviews", endpoint: "settings", schema: Schema.Struct({ postId: Schema.String, needsApproval: Schema.Boolean }),
    request: ({ postId, needsApproval }) => ({ params: { id: postId }, payload: { needsApproval } }),
    summary: "Turn the approval hold on or off for a post. While on and the review is not approved, its scheduled copies stay scheduled and publish the moment it is approved; off releases them. A copy already publishing is not recalled. Required: postId, needsApproval.",
  }),
  tool({ name: "revoke_review_link", annotations: changes("Revoke a client review link", { idempotent: true }), group: "reviews", endpoint: "revokeLink", schema: Id, request: byId, summary: "Stop a review link working at once; its comments and decisions stay. Required: id (from list_review)." }),
  tool({
    name: "list_review", annotations: reads("Get a post's review"), group: "reviews", endpoint: "get", schema: Schema.Struct({ postId: Schema.String, view: View }),
    request: (a) => ({ params: { id: a.postId }, query: { view: a.view } }),
    summary: "A post's review: state (none, waiting, approved, changes_requested), needsApproval, comments and decisions. Required: postId. Set view: brief for the state and unresolved comments only. Editing the post puts a decision back to waiting.",
  }),
  tool({
    name: "resolve_comment", annotations: adds("Resolve or reopen a review comment", { idempotent: true }), group: "reviews", endpoint: "resolveComment", schema: Schema.Struct({ id: Schema.String, resolved: Schema.optional(Schema.Boolean) }),
    request: ({ id, resolved }) => ({ params: { id }, payload: { resolved } }),
    summary: "Mark a reviewer's comment resolved, or reopen it with resolved: false. Required: id (from list_review).",
  }),
  tool({ name: "list_series", annotations: reads("List repeating posts"), group: "series", endpoint: "list", request: () => ({}), summary: "List repeating posts: rule, state, next departure (nextAt) and the postId to edit it through." }),
  tool({ name: "cancel_series", annotations: changes("End a repeating post", { idempotent: true }), group: "series", endpoint: "cancel", schema: Id, request: byId, summary: "End a repeating post and cancel its next departure; published occurrences stay. Required: id (from list_series)." }),
  tool({ name: "delete_posts", annotations: changes("Delete posts", { openWorld: true, idempotent: true }), group: "posts", endpoint: "deleteMany", schema: DeletePostsInput, request: (a) => ({ payload: a }), summary: "Remove up to 100 posts from PostJr. Live posts are refused unless fromNetworks is true; publishing posts are always refused. With fromNetworks, a post that was published stays in PostJr with its copies marked Deleted (status kept); a later delete without fromNetworks removes it once its copies are deleted, or pass thenRemove with fromNetworks to have PostJr remove it as soon as no copy is still on a network (Instagram and TikTok copies are then left for the owner to delete and mark deleted). A post never published is removed (status removed). Copies on Instagram and TikTok cannot be deleted by apps: they are returned in `manual` with their links for the owner to delete by hand." }),
  tool({
    name: "list_publications", annotations: reads("List publications"), group: "publications", endpoint: "list",
    schema: Schema.Struct({
      state: Schema.optional(Schema.String),
      channelId: Schema.optional(Schema.String),
      from: Schema.optional(Schema.Finite),
      to: Schema.optional(Schema.Finite),
      limit: Schema.optional(Schema.Finite),
      offset: Schema.optional(Schema.Finite),
      cursor: Schema.optional(Schema.String.check(Schema.isMaxLength(CURSOR_CHARS))),
      view: View,
    }),
    request: (a) => ({ query: { limit: 20, ...a } }),
    summary: "List publications newest due first (20 by default, max 500). state is comma-separated: scheduled, claimed, publishing, processing, published, failed, unconfirmed, cancelled. state=failed omits failures superseded by a later non-cancelled copy for the same post and channel; a multi-state query retains history. Optional channelId, from (inclusive)/to (exclusive, UTC ms), cursor (max 100 chars) or offset. Use view: brief to omit text and account details.",
  }),
  tool({ name: "get_publication", annotations: reads("Get a publication"), group: "publications", endpoint: "get", schema: Schema.Struct({ id: Schema.String, view: View }), request: (a) => ({ params: { id: a.id }, query: { view: a.view } }), summary: "Get publication state, URL and errors. Required: id. Set view: brief to omit attempts and timestamps." }),
  tool({ name: "wait_for_publications", annotations: reads("Wait for publications to finish"), group: "publications", endpoint: "wait", schema: Schema.Struct({ ...WaitForPublicationsInput.fields, view: View }), request: (a) => ({ payload: a }), summary: "Wait for 1–50 publication ids; timeoutMs defaults to 20,000 and maxes at 25,000. Returns states, URLs and errors." }),
  tool({
    name: "resolve_publication", annotations: changes("Resolve an unconfirmed publication", { openWorld: true }), group: "publications", endpoint: "resolve",
    schema: Schema.Struct({ id: Schema.String, url: Schema.optional(Schema.String), retry: Schema.optional(Schema.Literal(true)), cancel: Schema.optional(Schema.Literal(true)) }),
    refuse: (a) => ([a.url !== undefined, a.retry === true, a.cancel === true].filter(Boolean).length === 1 ? undefined : "Send exactly one of url, retry or cancel."),
    request: ({ id, url, retry, cancel }) => ({ params: { id }, payload: url !== undefined ? { url } : retry ? { retry } : { cancel: cancel! } }),
    summary: "Resolve an unconfirmed publication with exactly one of url, retry: true or cancel: true. Required: id.",
  }),
  tool({ name: "delete_publication", annotations: changes("Delete a published copy from its network", { openWorld: true, idempotent: true }), group: "publications", endpoint: "delete", schema: Id, request: byId, summary: "Delete one published copy from its network; asynchronous. TikTok cannot be deleted through its API. Required: id." }),
  tool({
    name: "refresh_publication_metrics", annotations: adds("Read a post's numbers now", { openWorld: true, idempotent: true }), group: "publications", endpoint: "refreshMetrics", schema: Id, request: byId,
    summary: `Ask the network for one published copy's numbers now, store them and return them (readAt, views, likes, replies, reposts, quotes, saves; null where the network does not report one). Reported: ${metricsReported()}. Once per copy every ${METRICS_REFRESH_WORDS}, a scheduled read counted; sooner returns 429 with retryAfter seconds. 422 for a network PostJr does not read. Every publication already carries its latest numbers in metrics. Required: id.`,
  }),
  tool({
    name: "get_analytics", annotations: reads("Get analytics"), group: "analytics", endpoint: "get", schema: Schema.Struct({ from: Schema.optional(Schema.Finite), to: Schema.optional(Schema.Finite), channelIds: Schema.optional(Schema.String) }), request: (a) => ({ query: a }),
    summary: `Stored numbers, no network call: per-account totals for posts published in the range, the 10 top posts by likes and by views, and each account's follower count by day. Optional from (inclusive) and to (exclusive), UTC ms, default the last 30 days; channelIds comma-separated, default every account. Numbers are read after a post goes out (1 hour, 6 hours, 1, 3, 7 and 30 days; X at 1, 7 and 30 days; Instagram at 2, 7 and 30 days), and readAt says how old they are. Reported: ${metricsReported()}.`,
  }),
  tool({ name: "mark_publication_deleted", annotations: adds("Mark a TikTok copy as deleted", { idempotent: true }), group: "publications", endpoint: "markDeleted", schema: Id, request: byId, summary: "Record that a TikTok copy was deleted manually. Required: id." }),
  tool({
    name: "delete_from_networks", annotations: changes("Delete posts from their networks", { openWorld: true, idempotent: true }), group: "publications", endpoint: "deleteMany", schema: DeleteFromNetworksInput, request: (a) => ({ payload: a }),
    summary: "Start deleting selected publications or all live copies of postIds (up to 100 total). TikTok copies are skipped; get_publication reports the progress.",
  }),
]

/** Runs one tool call as the caller and answers the API's body; a status of 400 or more is an error result. */
const answer = (authorization: string, call: ReturnType<Tool["run"]>) =>
  "refused" in call
    ? Promise.resolve({ content: [{ type: "text" as const, text: JSON.stringify(new Invalid({ message: call.refused })) }], isError: true })
    : Effect.runPromise(
    ("value" in call
      ? Effect.map(call.value, (value) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }], isError: false }))
      : Effect.flatMap(call, (response) => Effect.map(response.text, (text) => ({ content: [{ type: "text" as const, text }], isError: response.status >= 400 })))
    ).pipe(
      // Arguments the contract refuses before sending, or no answer from the handler.
      Effect.catch((error) => Effect.map(toProblem(error), (problem) => ({ content: [{ type: "text" as const, text: JSON.stringify({ error: problem.message, ...problem }) }], isError: true }))),
      Effect.provideService(CallerAuthorization, authorization),
    ),
  )

/** One server per request: its tools carry only that request's bearer token. */
const createServer = ({ authInfo }: McpRequestContext) => {
  const authorization = `Bearer ${authInfo?.token ?? ""}`

  const server = new McpServer(
    { name: "postjr", version: "0.1.0" },
    { instructions: "Draft posts, schedule them to connected channels, and check whether they published. On a TooManyRequests error, stop and wait retryAfter seconds before the next call." },
  )

  for (const t of TOOLS) {
    const description = t.summary ?? [descriptions.get(t.endpoint), t.note].filter(Boolean).join(" ")
    // The SDK reads every key it is given, so a tool without arguments gets no inputSchema key at all.
    const config = { title: t.annotations.title, description, annotations: t.annotations, _meta: { "postjr/endpoint": t.endpoint }, ...(t.input && { inputSchema: t.input }) }
    server.registerTool(t.name, config, (args) => answer(authorization, t.run(args ?? {})))
  }

  return server
}

/**
 * Startup: code that runs only inside a request is compiled on its first run,
 * which made the first tools/call of an isolate cost about 26 ms more than a
 * warm one locally (docs/one-api-many-clients.md, section 10). Startup has its
 * own budget, so the parts that need no I/O run here instead:
 * - the hot calls through a second client whose fetch answers 204 itself, for
 *   the client's request path and each call's encoders;
 * - the SDK over an in-memory transport: an initialize, a tools/list (which
 *   also converts every tool's JSON Schema, kept by `input`) and a
 *   resolve_publication that `refuse` answers before the client.
 * Neither can send anything: workerd refuses I/O, and reading a request body,
 * during startup. An error is logged and the Worker starts anyway. A step that
 * never finishes fails startup (`bun run e2e` catches it), so no step here may
 * reach the client or wait on the network.
 */
const warmUp = async () => {
  const schedule = { channelIds: ["startup"], at: "2026-01-01T00:00:00Z" } as const
  await Effect.runPromise(
    Effect.flatMap(makeClient({ baseUrl: env.APP_URL, fetch: async () => new Response(null, { status: 204 }) }), (warm) =>
      Effect.all([
        warm.posts.create({ payload: { body: "", schedule }, responseMode: "response-only" }),
        warm.posts.schedule({ params: { id: "startup" }, payload: schedule, responseMode: "response-only" }),
        warm.posts.update({ params: { id: "startup" }, payload: { body: "", expectedRevision: 1 }, responseMode: "response-only" }),
        warm.posts.list({ query: { limit: 20 }, responseMode: "response-only" }),
        warm.publications.list({ query: { limit: 20, state: "published" }, responseMode: "response-only" }),
        warm.publications.get({ params: { id: "startup" }, query: {}, responseMode: "response-only" }),
      ]),
    ),
  )
  const [ours, theirs] = InMemoryTransport.createLinkedPair()
  const waiting = new Map<unknown, () => void>()
  ours.onmessage = (message: JSONRPCMessage) => void ("id" in message && waiting.get(message.id)?.())
  const server = createServer({ era: "legacy" })
  await server.connect(theirs)

  const ask = (id: number, method: string, params: Readonly<Record<string, string | Readonly<Record<string, string>>>>) =>
    new Promise<void>((resolve) => {
      waiting.set(id, resolve)
      void ours.send({ jsonrpc: "2.0", id, method, params })
    })

  await ask(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "postjr startup", version: "0" } })
  await ours.send({ jsonrpc: "2.0", method: "notifications/initialized" })
  await ask(2, "tools/list", {})
  await ask(3, "tools/call", { name: "resolve_publication", arguments: { id: "startup" } })
  await server.close()
}

await warmUp().catch((cause: unknown) => console.error("MCP warm-up failed; the first tools/call will be slower.", cause))

const host = new URL(env.APP_URL).hostname

/** Module scope: one handler per isolate. Same-origin only; MCP clients send no Origin. */
const handler = createMcpHandler(createServer, { allowedHostnames: [host], allowedOriginHostnames: [host], corsOptions: false })

/**
 * Better Auth keeps offline_access out of the resource's scopes_supported, but
 * ChatGPT preselects exactly those scopes, so it never received a refresh token.
 */
export const protectedResourceMetadata = async (metadata: Response): Promise<Response> => {
  if (!metadata.ok) return metadata

  const body: object = await metadata.json()
  const headers = new Headers(metadata.headers)

  headers.delete("content-length")

  return Response.json({ ...body, scopes_supported: MCP_SCOPES }, { headers })
}

/**
 * Bearer credentials only. Cookies never authorize MCP or reach the tools.
 * OAuth and API keys resolve through the same caller as the in-process API.
 */
export const handleMcp = async (request: Request): Promise<Response> => {
  const authorization = request.headers.get("authorization")
  const bearer = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1]
  const caller = bearer ? await Effect.runPromise(resolveCaller(new Headers({ authorization: authorization! }))) : null

  if (!caller) return new Response("Sign in with OAuth or send an API key as a bearer token.", { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${env.APP_URL}/.well-known/oauth-protected-resource", scope="${MCP_SCOPES.join(" ")}"` } })

  return handler.fetch(request, { authInfo: { token: bearer!, clientId: caller.userId, scopes: caller.credential.kind === "oauth" ? ["mcp"] : [] } })
}
