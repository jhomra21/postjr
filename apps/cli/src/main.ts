#!/usr/bin/env bun
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { type Client, makeClient, toProblem } from "@postjr/client"
import { OAuthNetwork, Post, type ScheduleInput } from "@postjr/domain/api"
import { Intervals, METRICS_REFRESH_WORDS, PlanIds } from "@postjr/domain/billing"
import { IMAGE_MODEL_IDS } from "@postjr/domain/images"
import { metricsReported, readableOn } from "@postjr/domain/networks"
import { RepeatRule } from "@postjr/domain/recurrence"
import { Array as Arr, Data, Effect, Option, Predicate, Schema } from "effect"
import { Argument, CliError, CliOutput, Command, Flag } from "effect/cli"
import { readFileSync, writeFileSync } from "node:fs"
import { extname } from "node:path"
import { DEFAULT_URL, readConfig, writeConfig } from "./config.ts"

/**
 * postjr: the PostJr API from a terminal. Every command is one call through
 * @postjr/client, so it sends what the web app and the MCP tools send.
 * Output is JSON on stdout; a failure, a mistyped command included, prints its
 * problem as JSON on stderr and exits 1. Only --help and --version print text. Configure it with `postjr login`, or POSTJR_API_KEY (with POSTJR_URL for another instance).
 * It runs on Node as well as Bun (npm publishes it as `postjr`, see ../npm), so nothing here may use a Bun global.
 * API keys are made in the web app's Settings (the API refuses a key that
 * manages keys).
 */

/** A problem with the command or the machine it runs on, found before or beside any call. */
class BadUsage extends Data.TaggedError("BadUsage")<{ readonly message: string }> {}

const client = Effect.suspend(() => {
  const config = readConfig()

  return Predicate.isString(config) ? Effect.fail(new BadUsage({ message: config })) : makeClient({ baseUrl: config.url, apiKey: config.apiKey })
})

/** A local file operation, failing as BadUsage with the system's own reason. */
const local = <A>(what: string, run: () => A) => Effect.try({ try: run, catch: (cause) => new BadUsage({ message: `${what}: ${Predicate.isError(cause) ? cause.message : String(cause)}` }) })

/**
 * Writes one JSON line. Not console.log or console.error: Bun colors those
 * when FORCE_COLOR is set (as in CI), and scripts parse this output.
 */
const print = <A>(stream: NodeJS.WriteStream, value: A) => Effect.sync(() => void stream.write(`${JSON.stringify(value ?? null)}\n`))

/** Prints a failure's problem on stderr and exits 1, so scripts can tell. */
const failed = (cause: unknown) =>
  Effect.flatMap(
    cause instanceof BadUsage ? Effect.succeed({ kind: "usage", message: cause.message }) : toProblem(cause),
    (problem) => print(process.stderr, problem).pipe(Effect.andThen(Effect.sync(() => void (process.exitCode = 1)))),
  )

/** Runs one call and prints its answer as JSON. */
const out = <A, E>(call: (client: Client) => Effect.Effect<A, E>) =>
  Effect.flatMap(client, call).pipe(
    Effect.flatMap((value) => print(process.stdout, value)),
    Effect.catch(failed),
  )

const id = Argument.String("id")
const channels = Flag.String("channel").pipe(Flag.atLeast(0), Flag.withDescription("A channel id; repeat for several"))
const at = Flag.String("at").pipe(Flag.optional, Flag.withDescription("When to publish, ISO 8601 with an offset or Z; leave out to publish now"))
const opt = <A>(o: Option.Option<A>) => Option.getOrUndefined(o)

/** The whole of stdin, trimmed: how secrets reach the CLI without a flag. */
const stdin = Effect.promise(async () => {
  let text = ""
  process.stdin.setEncoding("utf8")

  for await (const chunk of process.stdin) text += chunk

  return text.trim()
})

/**
 * A secret typed at a terminal, never echoed. The prompt goes to stderr, so
 * stdout carries only the command's JSON even when it is redirected. Enter
 * ends it, backspace erases, and Ctrl-C cancels.
 */
const typed = (message: string) =>
  Effect.callback<string, BadUsage>((resume) => {
    const input = process.stdin
    let value = ""

    const stop = () => {
      input.off("data", onData)
      input.setRawMode(false)
      input.pause()
      process.stderr.write("\n")
    }

    const finish = (result: Effect.Effect<string, BadUsage>) => {
      stop()
      resume(result)
    }

    const onData = (chunk: Buffer) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\r" || char === "\n") return finish(Effect.succeed(value))

        if (char === "\u0003") return finish(Effect.fail(new BadUsage({ message: "Cancelled." })))
        value = char === "\u007f" || char === "\b" ? value.slice(0, -1) : value + char
      }
    }

    process.stderr.write(`${message}: `)
    input.setRawMode(true)
    input.on("data", onData)
    input.resume()

    return Effect.sync(stop)
  })

/** A secret from a terminal, or from stdin in a pipe. */
const secret = (message: string) => (process.stdin.isTTY ? typed(message) : stdin)

/** The flags that make a schedule repeat; --repeat names the frequency and the rest complete the rule. */
const endSeriesFlag = Flag.String("end-series").pipe(Flag.optional, Flag.withDescription("A series id (from series list) to end in the same write, only if this schedule lands"))

const repeatFlags = {
  repeat: Flag.String("repeat").pipe(Flag.optional, Flag.withDescription("Repeat daily, weekly or monthly; the time becomes the start")),
  repeatTime: Flag.String("repeat-time").pipe(Flag.optional, Flag.withDescription("Local time of day, HH:MM")),
  repeatZone: Flag.String("repeat-zone").pipe(Flag.optional, Flag.withDescription("IANA time zone, such as Europe/Madrid")),
  repeatDays: Flag.String("repeat-days").pipe(Flag.optional, Flag.withDescription("Weekly: weekdays, comma-separated, such as mon,thu")),
  repeatDay: Flag.Int("repeat-day").pipe(Flag.optional, Flag.withDescription("Monthly: day of the month")),
  repeatUntil: Flag.String("repeat-until").pipe(Flag.optional, Flag.withDescription("Last local date, YYYY-MM-DD")),
  repeatCount: Flag.Int("repeat-count").pipe(Flag.optional, Flag.withDescription("Total occurrences")),
}

interface RepeatFlags {
  readonly repeat: Option.Option<string>
  readonly repeatTime: Option.Option<string>
  readonly repeatZone: Option.Option<string>
  readonly repeatDays: Option.Option<string>
  readonly repeatDay: Option.Option<number>
  readonly repeatUntil: Option.Option<string>
  readonly repeatCount: Option.Option<number>
}

/** The rule the --repeat flags describe, read through the contract so a mistake is reported in its words. */
const repeatOf = (f: RepeatFlags): Effect.Effect<RepeatRule | undefined, BadUsage> =>
  Option.isNone(f.repeat)
    ? Effect.undefined
    : Schema.decodeUnknownEffect(RepeatRule)(
        Object.fromEntries(
          Object.entries({
            frequency: f.repeat.value, time: opt(f.repeatTime), timeZone: opt(f.repeatZone), weekdays: opt(f.repeatDays)?.split(","),
            monthDay: opt(f.repeatDay), until: opt(f.repeatUntil), count: opt(f.repeatCount),
          }).filter(([, value]) => value !== undefined),
        ),
      ).pipe(Effect.mapError((cause) => new BadUsage({ message: `--repeat: ${cause.message}` })))

/** The JSON in a file, as the contract's own input. The API checks it when the call encodes it. */
const jsonFile = (file: string) => local(`${file} is not JSON`, () => JSON.parse(readFileSync(file, "utf8")))

const postFile = Flag.String("file").pipe(Flag.optional, Flag.withDescription("A JSON file with the whole post input (variants, TikTok, YouTube and Pinterest settings, canvas, notes, plannedAt, ...), as POST /v1/posts takes it, in place of the text and flags"))

/** A schedule from --channel and --at; --at alone is a mistake, not a draft. */
const scheduleOf = (channel: ReadonlyArray<string>, at: Option.Option<string>, repeat?: RepeatRule, endSeries?: string): Effect.Effect<typeof ScheduleInput.Type | undefined, BadUsage> =>
  Arr.isReadonlyArrayNonEmpty(channel) ? Effect.succeed({ channelIds: channel, at: opt(at), repeat, endSeries }) : Option.isSome(at) ? Effect.fail(new BadUsage({ message: "--at needs at least one --channel." })) : Effect.undefined

// ---------------------------------------------------------------- account

const status = Command.make("status", {}, () => out((c) => c.system.health())).pipe(Command.withDescription("What the instance offers"))
const whoami = Command.make("whoami", {}, () => out((c) => c.account.me())).pipe(Command.withDescription("The user and workspace of the API key"))

const support = Command.make(
  "support",
  { message: Argument.String("message"), kind: Flag.Literals("kind", ["bug", "question", "idea"]).pipe(Flag.withDefault("question"), Flag.withDescription("bug, question or idea")), page: Flag.String("page").pipe(Flag.optional) },
  ({ message, kind, page }) => out((c) => c.support.send({ payload: { kind, message, page: opt(page), context: { userAgent: "postjr-cli" } } })),
).pipe(Command.withDescription("Send a bug report, question or idea to PostJr support; they reply by email. Never include tokens or passwords"))

const planArgs = {
  plan: Argument.Literals("plan", PlanIds),
  interval: Flag.Literals("interval", Intervals).pipe(Flag.withDefault("month"), Flag.withDescription("month or year")),
}

const billing = Command.make("billing").pipe(
  Command.withDescription("The workspace's plan"),
  Command.withSubcommands([
    Command.make("status", {}, () => out((c) => c.billing.status())).pipe(
      Command.withDescription("Status, plan and interval, trial end or next charge, accounts used, the plans on offer, and whether it can schedule and connect"),
    ),
    Command.make("start", planArgs, ({ plan, interval }) => out((c) => c.billing.checkout({ payload: { plan, interval } }))).pipe(
      Command.withDescription("Start a plan (starter, pro or agency): prints the Stripe Checkout link to open in a browser; the 7-day trial is once per workspace and per card"),
    ),
    Command.make("end-trial", {}, () => out((c) => c.billing.endTrial())).pipe(
      Command.withDescription("End the free trial now: Stripe charges the first period and the trial's limits stop"),
    ),
    Command.make("change", planArgs, ({ plan, interval }) => out((c) => c.billing.changePlan({ payload: { plan, interval } }))).pipe(
      Command.withDescription("Move a running plan to another plan or interval, prorated by Stripe; a downgrade disconnects nothing but limits one post to the new plan's accounts"),
    ),
  ]),
)

const login = Command.make(
  "login",
  { url: Flag.String("url").pipe(Flag.withDefault(DEFAULT_URL), Flag.withDescription(`Another instance, such as https://postjr.example.workers.dev (default ${DEFAULT_URL})`)) },
  ({ url }) =>
    Effect.gen(function* () {
      const apiKey = yield* secret("API key (made in Settings)")
      const me = yield* Effect.flatMap(makeClient({ baseUrl: url, apiKey }), (c) => c.account.me())
      yield* local("The config could not be saved", () => writeConfig({ url, apiKey }))
      yield* print(process.stdout, me)
    }).pipe(Effect.catch(failed)),
).pipe(Command.withDescription("Check an API key against an instance (GET /v1/me) and save both; the key comes from a prompt or stdin"))

// ---------------------------------------------------------------- channels

const channelsCommand = Command.make("channels").pipe(
  Command.withDescription("Connected social accounts"),
  Command.withSubcommands([
    Command.make("list", {}, () => out((c) => c.channels.list())),
    Command.make("check", { id }, ({ id }) => out((c) => c.channels.check({ params: { id } }))),
    Command.make("tiktok", { id }, ({ id }) => out((c) => c.channels.tiktok({ params: { id } }))).pipe(Command.withDescription("A TikTok channel's posting options: privacy levels, limits, and canInbox (whether a draft can be sent to its TikTok inbox; false means reconnect the channel), and canPostDirect (false means a public account that cannot take direct posts until TikTok audits PostJr; use the inbox)")),
    Command.make(
      "pinterest-boards",
      { id, board: Flag.String("board").pipe(Flag.optional, Flag.withDescription("Also list this board's sections")) },
      ({ id, board }) => out((c) => c.channels.pinterestBoards({ params: { id }, query: { boardId: opt(board) } })),
    ).pipe(Command.withDescription("A Pinterest channel's boards, read from Pinterest now; choose one as pinterest.boardId in the post file")),
    Command.make(
      "add-bluesky",
      { identifier: Flag.String("identifier"), service: Flag.String("service").pipe(Flag.optional), channel: Flag.String("channel").pipe(Flag.optional, Flag.withDescription("Reconnect this channel")) },
      ({ identifier, service, channel }) =>
        Effect.flatMap(secret("Bluesky app password"), (appPassword) =>
          out((c) => c.channels.connectBluesky({ payload: { identifier, appPassword, service: opt(service), channelId: opt(channel) } })),
        ),
    ).pipe(Command.withDescription("Connect Bluesky with an app password from a prompt or stdin")),
    Command.make(
      "connect",
      { network: Argument.Literals("network", ["mastodon", ...OAuthNetwork.literals]), instance: Flag.String("instance").pipe(Flag.optional) },
      ({ network, instance }) =>
        network === "mastodon"
          ? Option.isSome(instance)
            ? out((c) => c.channels.startMastodon({ payload: { instance: instance.value } }))
            : failed(new BadUsage({ message: "Mastodon needs --instance, such as mastodon.social." }))
          : Option.isSome(instance)
            ? failed(new BadUsage({ message: "--instance is for Mastodon only." }))
            : out((c) => c.channels.startOAuth({ params: { network } })),
    ).pipe(Command.withDescription("Print the consent page to open in a browser")),
    Command.make("reconnect", { id }, ({ id }) => out((c) => c.channels.reconnect({ params: { id } }))).pipe(Command.withDescription("Print the consent page to sign the channel in again")),
    Command.make("remove", { id }, ({ id }) => out((c) => c.channels.disconnect({ params: { id } }))),
  ]),
)

// ---------------------------------------------------------------- groups

const groupChannels = Flag.String("channel").pipe(Flag.atLeast(0), Flag.withDescription("A channel id in the group; repeat for several, in order"))
const publishTarget = Flag.Boolean("publish-target").pipe(Flag.optional, Flag.withDescription("Offer the group as one choice when composing"))
const position = Flag.Int("position").pipe(Flag.optional)

const startingFlags = {
  text: Flag.String("text").pipe(Flag.optional, Flag.withDescription("Text a new draft starts with when the group is picked")),
  clearText: Flag.Boolean("clear-text").pipe(Flag.withDefault(false), Flag.withDescription("Remove the group's starting text")),
  variant: Flag.String("variant").pipe(Flag.atLeast(0), Flag.withDescription("A member's own starting text as channelId=text; repeat for several")),
  community: Flag.String("community").pipe(Flag.atLeast(0), Flag.withDescription("An X account's X Community as channelId=link-or-number; repeat for several")),
  setVariants: Flag.Boolean("set-variants").pipe(Flag.withDefault(false), Flag.withDescription("Replace the starting texts with the --variant flags given, none included")),
}

/** The starting content a group call sends, or a usage failure when a --variant is not channelId=text. */
const withStarting = (f: { text: Option.Option<string>; clearText: boolean; variant: ReadonlyArray<string>; community: ReadonlyArray<string>; setVariants: boolean }, send: (starting: { startingText?: string | null; startingVariants?: Array<{ channelId: string; body: string | null; xCommunityId?: string }> }) => Effect.Effect<void>) => {
  if (f.variant.some((v) => v.indexOf("=") < 1) || f.community.some((v) => v.indexOf("=") < 1)) return failed(new BadUsage({ message: "--variant and --community take channelId=value." }))
  const starting: Parameters<typeof send>[0] = {}

  if (Option.isSome(f.text)) starting.startingText = f.text.value
  else if (f.clearText) starting.startingText = null

  if (f.setVariants || f.variant.length > 0 || f.community.length > 0) {
    const split = (v: string) => [v.slice(0, v.indexOf("=")), v.slice(v.indexOf("=") + 1)] as const
    const members = new Map<string, { channelId: string; body: string | null; xCommunityId?: string }>()

    for (const [channelId, body] of f.variant.map(split)) members.set(channelId, { channelId, body })

    for (const [channelId, xCommunityId] of f.community.map(split)) members.set(channelId, { channelId, body: null, ...members.get(channelId), xCommunityId })
    starting.startingVariants = [...members.values()]
  }

  return send(starting)
}

const groups = Command.make("groups").pipe(
  Command.withDescription("Named sets of channels"),
  Command.withSubcommands([
    Command.make("list", {}, () => out((c) => c.groups.list())),
    Command.make("create", { name: Argument.String("name"), channel: groupChannels, publishTarget, position, ...startingFlags }, ({ name, channel, publishTarget, position, ...starting }) =>
      withStarting(starting, (s) => out((c) => c.groups.create({ payload: { name, channelIds: channel, publishTarget: opt(publishTarget), position: opt(position), ...s } }))),
    ),
    Command.make(
      "update",
      {
        id,
        name: Flag.String("name").pipe(Flag.optional),
        channel: groupChannels,
        members: Flag.Boolean("set-channels").pipe(Flag.withDefault(false), Flag.withDescription("Replace the members with the --channel flags given, none included")),
        publishTarget,
        position,
        expectedRevision: Flag.Int("expected-revision").pipe(Flag.optional),
        ...startingFlags,
      },
      ({ id, name, channel, members, publishTarget, position, expectedRevision, ...starting }) =>
        withStarting(starting, (s) =>
          out((c) =>
            c.groups.update({
              params: { id },
              payload: {
                name: opt(name),
                channelIds: members || channel.length ? channel : undefined,
                publishTarget: opt(publishTarget),
                position: opt(position),
                expectedRevision: opt(expectedRevision),
                ...s,
              },
            }),
          ),
        ),
    ).pipe(Command.withDescription("Change a group's name, members (--channel, or --set-channels alone to empty it), publish-target flag, position, or starting text (--text, --clear-text, --variant, --set-variants)")),
    Command.make("delete", { id }, ({ id }) => out((c) => c.groups.delete({ params: { id } }).pipe(Effect.as({ id, deleted: true })))),
  ]),
)

// ---------------------------------------------------------------- feeds

const feedDestination = {
  channel: Flag.String("channel").pipe(Flag.atLeast(0), Flag.withDescription("A channel the drafts are addressed to; repeat for several")),
  group: Flag.String("group").pipe(Flag.optional, Flag.withDescription("A group whose members the drafts are addressed to, instead of --channel")),
  template: Flag.String("template").pipe(Flag.optional, Flag.withDescription('Draft text; {title}, {link}, {summary}, {author} and {feed} are filled in (default "{title} {link}")')),
}

const feeds = Command.make("feeds").pipe(
  Command.withDescription("RSS and Atom feeds whose new items become drafts"),
  Command.withSubcommands([
    Command.make("list", { brief: Flag.Boolean("brief").pipe(Flag.withDefault(false)) }, ({ brief }) => out((c) => c.feeds.list({ query: { view: brief ? "brief" : undefined } }))),
    Command.make(
      "add",
      { url: Argument.String("url"), name: Flag.String("name").pipe(Flag.optional), ...feedDestination, none: Flag.Boolean("none").pipe(Flag.withDefault(false), Flag.withDescription("Draft nothing from the first read; the next new item still becomes a draft")) },
      ({ url, name, channel, group, template, none }) =>
        out((c) => c.feeds.create({ payload: { url, name: opt(name), channelIds: channel.length ? channel : undefined, groupId: opt(group), template: opt(template), firstFetch: none ? "none" : undefined } })),
    ).pipe(Command.withDescription("Follow a feed; its newest item becomes a draft now, older ones never do")),
    Command.make("preview", { url: Argument.String("url") }, ({ url }) => out((c) => c.feeds.preview({ payload: { url } }))).pipe(Command.withDescription("Read a feed's title and newest items without following it")),
    Command.make(
      "update",
      {
        id,
        name: Flag.String("name").pipe(Flag.optional),
        ...feedDestination,
        pause: Flag.Boolean("pause").pipe(Flag.withDefault(false)),
        resume: Flag.Boolean("resume").pipe(Flag.withDefault(false)),
        expectedRevision: Flag.Int("expected-revision").pipe(Flag.optional),
      },
      ({ id, name, channel, group, template, pause, resume, expectedRevision }) =>
        pause && resume
          ? failed(new BadUsage({ message: "Choose --pause or --resume, not both." }))
          : out((c) => c.feeds.update({
              params: { id },
              payload: { name: opt(name), template: opt(template), channelIds: channel.length ? channel : undefined, groupId: opt(group), status: pause ? "paused" : resume ? "active" : undefined, expectedRevision: opt(expectedRevision) },
            })),
    ).pipe(Command.withDescription("Rename a feed, change its text or destination, pause or resume it")),
    Command.make("check", { id }, ({ id }) => out((c) => c.feeds.check({ params: { id } }))).pipe(Command.withDescription("Read the feed now (once a minute at most)")),
    Command.make("remove", { id }, ({ id }) => out((c) => c.feeds.remove({ params: { id } }).pipe(Effect.as({ id, removed: true })))),
  ]),
)

// ---------------------------------------------------------------- webhooks

const webhooks = Command.make("webhooks").pipe(
  Command.withDescription("HTTPS endpoints that receive publication and post events (docs/webhooks.md)"),
  Command.withSubcommands([
    Command.make("list", {}, () => out((c) => c.webhooks.list())),
    Command.make("add", { url: Argument.String("url") }, ({ url }) => out((c) => c.webhooks.create({ payload: { url } }))).pipe(
      Command.withDescription("Register an endpoint; the answer holds its signing secret, shown only this once"),
    ),
    Command.make("test", { id }, ({ id }) => out((c) => c.webhooks.test({ params: { id } }))).pipe(Command.withDescription("Send one signed test event now")),
    Command.make("remove", { id }, ({ id }) => out((c) => c.webhooks.delete({ params: { id } }).pipe(Effect.as({ id, removed: true })))),
  ]),
)

// ---------------------------------------------------------------- media

const MIME = new Map([[".jpg", "image/jpeg"], [".jpeg", "image/jpeg"], [".png", "image/png"], [".webp", "image/webp"], [".gif", "image/gif"], [".mp4", "video/mp4"], [".mov", "video/quicktime"]])

const media = Command.make("media").pipe(
  Command.withDescription("Uploaded images and videos"),
  Command.withSubcommands([
    Command.make("upload-url", { url: Argument.String("url"), alt: Flag.String("alt").pipe(Flag.optional) }, ({ url, alt }) =>
      out((c) => c.media.fromUrl({ payload: { url, alt: opt(alt) } })),
    ).pipe(Command.withDescription("Fetch and upload an image or video from a public HTTPS URL")),
    Command.make("upload-urls", { urls: Argument.String("url").pipe(Argument.variadic({ min: 1 })) }, ({ urls }) => out((c) => c.media.fromUrls({ payload: { urls } }))).pipe(
      Command.withDescription("Fetch and upload up to 10 public HTTPS URLs; each answers its media or why it failed"),
    ),
    Command.make(
      "upload",
      { file: Argument.String("file"), width: Flag.Int("width").pipe(Flag.optional), height: Flag.Int("height").pipe(Flag.optional), durationMs: Flag.Int("duration-ms").pipe(Flag.optional) },
      ({ file, width, height, durationMs }) =>
        local(`${file} could not be read`, () => readFileSync(file)).pipe(
          Effect.flatMap((bytes) =>
            out((c) =>
              c.media.upload(new Blob([bytes]), {
                contentType: MIME.get(extname(file).toLowerCase()) ?? "application/octet-stream",
                width: opt(width),
                height: opt(height),
                durationMs: opt(durationMs),
              }),
            ),
          ),
          Effect.catch(failed),
        ),
    ).pipe(Command.withDescription("Upload a file sized for the networks; a video needs --width, --height and --duration-ms")),
    Command.make(
      "generate",
      {
        prompt: Argument.String("prompt"),
        model: Flag.Literals("model", IMAGE_MODEL_IDS).pipe(Flag.withDescription("An id from `media models`")),
        post: Flag.String("post").pipe(Flag.optional, Flag.withDescription("The post whose accounts choose the shape (9:16 with a TikTok account, else 4:5)")),
        channels,
      },
      ({ prompt, model, post, channels }) =>
        out((c) => c.media.generate({ payload: { prompt, model, postId: opt(post), channelIds: channels } })),
    ).pipe(Command.withDescription("Make an image from a prompt and store it as media; the answer says which model and prompt made it")),
    Command.make("models", {}, () => out((c) => c.media.models())).pipe(Command.withDescription("The image models this install and workspace can use, and the day's count")),
    Command.make("get", { id }, ({ id }) => out((c) => c.media.get({ params: { id } }))),
    Command.make("describe", { id, language: Flag.String("language").pipe(Flag.withDefault("en"), Flag.withDescription("The language of the alt text")) }, ({ id, language }) =>
      out((c) => c.media.describe(id, { language })),
    ).pipe(Command.withDescription("Suggest alt text for an uploaded image: its stored description, else its caption, else Workers AI")),
    Command.make("download", { id, to: Argument.String("to") }, ({ id, to }) =>
      out((c) =>
        c.media.download(id).pipe(
          Effect.flatMap((bytes) => local(`${to} could not be written`, () => writeFileSync(to, new Uint8Array(bytes)))),
          Effect.as({ id, file: to }),
        ),
      ),
    ).pipe(Command.withDescription("Save the stored file")),
  ]),
)

// ---------------------------------------------------------------- posts

const posts = Command.make("posts").pipe(
  Command.withDescription("Posts and drafts"),
  Command.withSubcommands([
    Command.make("check", { file: Argument.String("file") }, ({ file }) =>
      jsonFile(file).pipe(
        Effect.flatMap((payload) => out((c) => c.posts.check({ payload }))),
        Effect.catch(failed),
      ),
    ).pipe(Command.withDescription("Check a post input from a JSON file without saving it")),
    Command.make("list", { limit: Flag.Int("limit").pipe(Flag.optional), offset: Flag.Int("offset").pipe(Flag.optional), brief: Flag.Boolean("brief").pipe(Flag.withDefault(false)) }, ({ limit, offset, brief }) =>
      out((c) => c.posts.list({ query: { limit: opt(limit), offset: opt(offset), view: brief ? "brief" : undefined } })),
    ),
    Command.make("get", { id, brief: Flag.Boolean("brief").pipe(Flag.withDefault(false)) }, ({ id, brief }) => out((c) => c.posts.get({ params: { id }, query: { view: brief ? "brief" : undefined } }))),
    Command.make(
      "create",
      { body: Argument.String("body").pipe(Argument.optional), file: postFile, id: Flag.String("id").pipe(Flag.optional, Flag.withDescription("A ULID, so a retry never posts twice")), channel: channels, at, ...repeatFlags, media: Flag.String("media").pipe(Flag.atLeast(0)), thread: Flag.String("thread").pipe(Flag.atLeast(0), Flag.withDescription("A follow-up part, repeated in order; a reply to the part before it on X, Bluesky, Mastodon and Threads; a comment on the post on Instagram")), threadDelay: Flag.Int("thread-delay").pipe(Flag.atLeast(0), Flag.withDescription("Minutes to wait before each --thread part, in the same order (0 to 10080); parts without one go right after the part before")), threadLikes: Flag.Int("thread-likes").pipe(Flag.atLeast(0), Flag.withDescription(`Likes the first post needs before each --thread part goes, in the same order (0 for none); readable on ${readableOn("likes")}, gives up after 7 days`)), threadReplies: Flag.Int("thread-replies").pipe(Flag.atLeast(0), Flag.withDescription(`Comments from other people the first post needs before each --thread part goes, in the same order (0 for none); your own earlier parts are not counted; readable on ${readableOn("replies")}`)), needsApproval: Flag.Boolean("needs-approval").pipe(Flag.optional, Flag.withDescription("Hold scheduling until a reviewer approves")), shortenLinks: Flag.Boolean("shorten-links").pipe(Flag.optional, Flag.withDescription("Send each link in the text as a short link that counts clicks")), brief: Flag.Boolean("brief").pipe(Flag.withDefault(false)) },
      ({ body, file, id, channel, at, media, thread, threadDelay, threadLikes, threadReplies, needsApproval, shortenLinks, brief, ...repeat }) =>
        Option.isSome(file)
          ? Option.isSome(body) || Option.isSome(id) || channel.length > 0 || Option.isSome(at) || media.length > 0 || thread.length > 0 || Option.isSome(needsApproval) || Option.isSome(shortenLinks) || Option.isSome(repeat.repeat)
            ? failed(new BadUsage({ message: "--file holds the whole post: leave out the text and the other post flags (put id, schedule and needsApproval in the file)." }))
            : jsonFile(file.value).pipe(Effect.flatMap((payload) => out((c) => c.posts.create({ payload: { ...payload, view: brief ? "brief" : undefined } }))), Effect.catch(failed))
          : Option.isNone(body)
            ? failed(new BadUsage({ message: "Give the post's text, or --file with the whole post." }))
            : repeatOf(repeat).pipe(
          Effect.flatMap((rule) => scheduleOf(channel, at, rule)),
          Effect.flatMap((schedule) =>
            out((c) => c.posts.create({ payload: { body: body.value, id: opt(id), media: media.length ? media.map((assetId) => ({ assetId })) : undefined, thread: thread.length ? thread.map((part, i) => ({ body: part, ...((threadDelay[i] ?? 0) > 0 && { delayMinutes: threadDelay[i] }), ...((threadLikes[i] ?? 0) > 0 && { minLikes: threadLikes[i] }), ...((threadReplies[i] ?? 0) > 0 && { minReplies: threadReplies[i] }) })) : undefined, schedule, needsApproval: opt(needsApproval), shortenLinks: opt(shortenLinks), view: brief ? "brief" : undefined } })),
          ),
          Effect.catch(failed),
        ),
    ).pipe(Command.withDescription("Create a post; with --channel it is scheduled in the same save")),
    Command.make("create-many", { file: Argument.String("file"), brief: Flag.Boolean("brief").pipe(Flag.withDefault(false)) }, ({ file, brief }) =>
      jsonFile(file).pipe(
        Effect.flatMap((json) => {
          const list = Array.isArray(json) ? json : Predicate.hasProperty(json, "posts") && Array.isArray(json.posts) ? json.posts : undefined

          // Each post is checked against the contract when the call encodes it.
          return list ? out((c) => c.posts.bulk({ payload: { posts: list, view: brief ? "brief" : undefined } })) : Effect.fail(new BadUsage({ message: `${file} needs an array of posts, or { "posts": [...] }.` }))
        }),
        Effect.catch(failed),
      ),
    ).pipe(Command.withDescription("Create the posts in a JSON file: an array, or { \"posts\": [...] }, as POST /v1/posts/bulk takes")),
    Command.make(
      "update",
      { id, body: Argument.String("body").pipe(Argument.optional), file: postFile, expectedRevision: Flag.Int("expected-revision").pipe(Flag.optional), channel: channels, at, ...repeatFlags, endSeries: endSeriesFlag },
      ({ id, body: text, file, expectedRevision, channel, at, endSeries, ...repeat }) =>
        Option.isSome(file)
          ? Option.isSome(text) || channel.length > 0 || Option.isSome(at) || Option.isSome(repeat.repeat) || Option.isSome(endSeries)
            ? failed(new BadUsage({ message: "--file holds the whole post: leave out the text, --channel and --at (put schedule in the file)." }))
            : jsonFile(file.value).pipe(
                // The file replaces everything, so nothing is read back; a --expected-revision flag fills in one the file leaves out.
                Effect.flatMap((payload) => out((c) => c.posts.update({ params: { id }, payload: { expectedRevision: opt(expectedRevision), ...payload } }))),
                Effect.catch(failed),
              )
          : Option.isNone(text)
            ? failed(new BadUsage({ message: "Give the new text, or --file with the whole post." }))
            : repeatOf(repeat).pipe(
          Effect.flatMap((rule) => scheduleOf(channel, at, rule, opt(endSeries))),
          // The API replaces media, canvas, variants and the chosen channels with what it is sent, so they are read first and sent back as they are.
          Effect.flatMap((schedule) =>
            out((c) =>
              Effect.flatMap(c.posts.get({ params: { id }, query: {} }), (answer) => {
                const post = Schema.decodeUnknownSync(Post)(answer)

                return c.posts.update({ params: { id }, payload: { body: text.value, media: post.media, canvas: post.canvas, notes: post.notes, attachedNotes: post.attachedNotes, thread: post.thread, channelIds: post.channelIds, plannedAt: post.plannedAt, variants: post.variants, shortenLinks: post.shortenLinks, expectedRevision: opt(expectedRevision) ?? post.revision, schedule } })
              },
              ),
            ),
          ),
          Effect.catch(failed),
        ),
    ).pipe(Command.withDescription("Change a post's text, keeping its media, canvas, variants and chosen channels; a post edited since --expected-revision (by default, the one just read) is refused. A waiting copy keeps its publication id. With --file, replace the whole post from JSON")),
    Command.make("schedule", { id, channel: Flag.String("channel").pipe(Flag.atLeast(1)), at, ...repeatFlags, endSeries: endSeriesFlag, brief: Flag.Boolean("brief").pipe(Flag.withDefault(false)) }, ({ id, channel, at, brief, endSeries, ...repeat }) =>
      // The parser took at least one --channel, which is what the contract wants of a schedule's channels.
      Arr.isReadonlyArrayNonEmpty(channel)
        ? repeatOf(repeat).pipe(
            Effect.flatMap((rule) => out((c) => c.posts.schedule({ params: { id }, payload: { channelIds: channel, at: opt(at), repeat: rule, endSeries: opt(endSeries), view: brief ? "brief" : undefined } }))),
            Effect.catch(failed),
          )
        : failed(new BadUsage({ message: "--channel is needed at least once." })),
    ).pipe(Command.withDescription("Schedule a post, or move a scheduled one: a waiting copy keeps its publication id. --repeat makes it a series")),
    Command.make("cancel", { id }, ({ id }) => out((c) => c.posts.cancel({ params: { id }, query: {} }))).pipe(Command.withDescription("Move a scheduled post to drafts: cancels its scheduled copies and nothing is sent; the post keeps its text and media. For a repeating post, skips only this occurrence")),
    Command.make("delete", { ids: Argument.String("id").pipe(Argument.variadic({ min: 1 })), fromNetworks: Flag.Boolean("from-networks").pipe(Flag.withDefault(false)), thenRemove: Flag.Boolean("then-remove").pipe(Flag.withDefault(false)) }, ({ ids, fromNetworks, thenRemove }) =>
      out((c) => c.posts.deleteMany({ payload: { postIds: ids, fromNetworks, thenRemove } })),
    ).pipe(Command.withDescription("Delete posts; --from-networks also deletes their live copies first, --then-remove (with it) removes each post once no copy is on a network")),
  ]),
)

// ---------------------------------------------------------------- review

const review = Command.make("review").pipe(
  Command.withDescription("Client review: share links, comments and approval"),
  Command.withSubcommands([
    Command.make(
      "link",
      {
        id,
        days: Flag.Int("days").pipe(Flag.optional, Flag.withDescription("Days until the link expires (1 to 90, default 14)")),
        needsApproval: Flag.Boolean("needs-approval").pipe(Flag.optional, Flag.withDescription("Hold the post's scheduled copies until approved; --needs-approval=false lifts the hold")),
      },
      ({ id, days, needsApproval }) => out((c) => c.reviews.createLink({ params: { id }, payload: { expiresInDays: opt(days), needsApproval: opt(needsApproval) } })),
    ).pipe(Command.withDescription("Make a review link for a post; the url is shown only once")),
    Command.make("show", { id, brief: Flag.Boolean("brief").pipe(Flag.withDefault(false)) }, ({ id, brief }) => out((c) => c.reviews.get({ params: { id }, query: { view: brief ? "brief" : undefined } }))).pipe(
      Command.withDescription("A post's review state, comments and decisions"),
    ),
    Command.make("require", { id, on: Flag.Boolean("on").pipe(Flag.withDefault(true), Flag.withDescription("--on=false publishes without approval")) }, ({ id, on }) =>
      out((c) => c.reviews.settings({ params: { id }, payload: { needsApproval: on } })),
    ).pipe(Command.withDescription("Hold a post's scheduled copies until a reviewer approves it")),
    Command.make("revoke", { id }, ({ id }) => out((c) => c.reviews.revokeLink({ params: { id } }).pipe(Effect.as({ id, revoked: true })))).pipe(Command.withDescription("Revoke a review link by its id")),
    Command.make("resolve", { id, reopen: Flag.Boolean("reopen").pipe(Flag.withDefault(false)) }, ({ id, reopen }) => out((c) => c.reviews.resolveComment({ params: { id }, payload: { resolved: !reopen } }))).pipe(
      Command.withDescription("Mark a reviewer's comment resolved, or --reopen it"),
    ),
  ]),
)

// ---------------------------------------------------------------- publications

const publications = Command.make("publications").pipe(
  Command.withDescription("Each post's copy on each channel"),
  Command.withSubcommands([
    Command.make(
      "list",
      {
        state: Flag.String("state").pipe(Flag.optional, Flag.withDescription("One state or several, comma-separated")),
        channel: Flag.String("channel").pipe(Flag.optional),
        from: Flag.Finite("from").pipe(Flag.optional),
        to: Flag.Finite("to").pipe(Flag.optional),
        limit: Flag.Int("limit").pipe(Flag.optional),
        offset: Flag.Int("offset").pipe(Flag.optional),
        brief: Flag.Boolean("brief").pipe(Flag.withDefault(false)),
      },
      ({ state, channel, from, to, limit, offset, brief }) =>
        out((c) => c.publications.list({ query: { state: opt(state), channelId: opt(channel), from: opt(from), to: opt(to), limit: opt(limit), offset: opt(offset), view: brief ? "brief" : undefined } })),
    ),
    Command.make("get", { id, brief: Flag.Boolean("brief").pipe(Flag.withDefault(false)) }, ({ id, brief }) => out((c) => c.publications.get({ params: { id }, query: { view: brief ? "brief" : undefined } }))),
    Command.make(
      "wait",
      {
        ids: Argument.String("id").pipe(Argument.variadic({ min: 1 })),
        timeout: Flag.Int("timeout").pipe(Flag.optional, Flag.withDescription("Maximum wait in milliseconds, at most 25000")),
        brief: Flag.Boolean("brief").pipe(Flag.withDefault(false)),
      },
      ({ ids, timeout, brief }) => Arr.isReadonlyArrayNonEmpty(ids)
        ? out((c) => c.publications.wait({ payload: { ids, timeoutMs: opt(timeout), view: brief ? "brief" : undefined } }))
        : failed(new BadUsage({ message: "At least one publication id is required." })),
    ).pipe(Command.withDescription("Wait for publications to finish using publication events; an id stays good when its waiting post is edited or rescheduled")),
    Command.make(
      "resolve",
      { id, url: Flag.String("url").pipe(Flag.optional), retry: Flag.Boolean("retry").pipe(Flag.withDefault(false)), cancel: Flag.Boolean("cancel").pipe(Flag.withDefault(false)) },
      ({ id, url, retry, cancel }) =>
        [Option.isSome(url), retry, cancel].filter(Boolean).length !== 1
          ? failed(new BadUsage({ message: "Give exactly one of --url, --retry or --cancel." }))
          : out((c) => c.publications.resolve({ params: { id }, payload: Option.isSome(url) ? { url: url.value } : retry ? { retry: true } : { cancel: true } })),
    ),
    Command.make("delete", { id }, ({ id }) => out((c) => c.publications.delete({ params: { id } }))).pipe(Command.withDescription("Delete one published copy from its network")),
    Command.make("refresh-metrics", { id }, ({ id }) => out((c) => c.publications.refreshMetrics({ params: { id } }))).pipe(
      Command.withDescription(`Read one published post's numbers now (once per post every ${METRICS_REFRESH_WORDS}); reported: ${metricsReported()}`),
    ),
    Command.make("mark-deleted", { id }, ({ id }) => out((c) => c.publications.markDeleted({ params: { id } }))),
    Command.make(
      "delete-from-networks",
      { publication: Flag.String("publication").pipe(Flag.atLeast(0)), post: Flag.String("post").pipe(Flag.atLeast(0)) },
      ({ publication, post }) => out((c) => c.publications.deleteMany({ payload: { publicationIds: publication, postIds: post } })),
    ).pipe(Command.withDescription("Delete copies from the networks, keeping the posts")),
  ]),
)

// ---------------------------------------------------------------- analytics

const analytics = Command.make(
  "analytics",
  {
    from: Flag.Finite("from").pipe(Flag.optional, Flag.withDescription("Start of the range, UTC milliseconds; default 30 days before --to")),
    to: Flag.Finite("to").pipe(Flag.optional, Flag.withDescription("End of the range, UTC milliseconds; default now")),
    channel: channels,
  },
  ({ from, to, channel }) => out((c) => c.analytics.get({ query: { from: opt(from), to: opt(to), channelIds: channel.length > 0 ? channel.join(",") : undefined } })),
).pipe(Command.withDescription(`Stored numbers for posts published in a range: totals per account, top posts and followers by day. Reported: ${metricsReported()}`))

// ---------------------------------------------------------------- series

const series = Command.make("series").pipe(
  Command.withDescription("Repeating posts"),
  Command.withSubcommands([
    Command.make("list", {}, () => out((c) => c.series.list())),
    Command.make("cancel", { id }, ({ id }) => out((c) => c.series.cancel({ params: { id } }))).pipe(Command.withDescription("End a series and its next occurrence; published ones stay")),
  ]),
)

const postjr = Command.make("postjr").pipe(
  Command.withDescription("The PostJr API from a terminal: JSON out, problems on stderr"),
  Command.withSubcommands([status, whoami, support, billing, login, channelsCommand, groups, feeds, webhooks, media, posts, review, publications, analytics, series]),
)

/** --help and --version print as usual on stdout; a mistyped command is reported below instead, as JSON. */
const presenter: CliOutput.Presenter = {
  present: (event) => (Predicate.isTagged(event, "Help") && event.reason === "Implicit" ? Effect.void : CliOutput.defaultPresenter.present(event)),
}

/** A command the parser refused, as a usage problem. */
const usage = (error: CliError.ShowHelp) =>
  failed(
    new BadUsage({
      message: error.errors.length
        ? error.errors.map((e) => e.message).join("\n")
        : `\`${error.commandPath.join(" ")}\` needs a command: run \`${error.commandPath.join(" ")} --help\`.`,
    }),
  )

postjr.pipe(
  Command.run({ version: "0.1.1", renderErrors: false }),
  Effect.catch((cause) => (cause instanceof CliError.ShowHelp ? usage(cause) : failed(cause))),
  Effect.provide([NodeServices.layer, CliOutput.layerPresenter(presenter)]),
  NodeRuntime.runMain,
)
