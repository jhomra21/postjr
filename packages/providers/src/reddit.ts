import { REDDIT_SUBREDDIT_PROBLEM, redditBody, redditSubredditOf, redditTitle } from "@postjr/domain/networks"
import { Effect, Predicate, Schema } from "effect"
import {
  ABSENT,
  type Adapter,
  Ambiguous,
  type Credentials,
  done,
  found,
  healthy,
  type Image,
  type Profile,
  type PublishError,
  RateLimited,
  Rejected,
  type StoredCredentials,
  unhealthyBy,
  unknown,
  Unauthorized,
  wait,
} from "./adapter.ts"
import { decoded, parse, send, UPLOAD_TIMEOUT_MS } from "./http.ts"
import { form, withQuery } from "./meta.ts"

/**
 * Reddit, through the Data API (reddit.com/dev/api, support.reddithelp.com "Reddit Data API Wiki"). The app is a "web app"
 * made at reddit.com/prefs/apps, not a Devvit app. A connect is the person: OAuth 2 with `duration=permanent`, so Reddit
 * answers a refresh token that never rotates; access tokens last an hour. Every call carries the User-Agent Reddit asks for.
 *
 * A post goes to one subreddit, chosen per post. `POST /api/submit` answers HTTP 200 even for a refusal, with the reasons in
 * `json.errors`, so those are read as errors. A text post answers with its id. An image post is uploaded first (a lease from
 * `/api/media/asset.json`, then the file to the S3 address it names) and its submit answers only a websocket address, so the
 * post is found in the person's own submitted listing, like a lost answer is (a Wait in the "post" phase, then reconcile).
 * Later thread parts are comments on the post (`/api/comment`).
 */
export interface RedditConfig {
  readonly clientId: string
  readonly clientSecret: string
  /** https://oauth.reddit.com, or the fake network's /reddit in e2e. */
  readonly apiHost: string
  /** https://www.reddit.com, where the consent page, the token endpoint and post links live. */
  readonly authHost: string
  /** Reddit's User-Agent format: `<platform>:<app ID>:<version string> (by /u/<reddit username>)`. */
  readonly userAgent: string
  /** How long to wait before looking for an image post in the listing; e2e runs shorten it. */
  readonly checkMs?: number
  readonly timeoutMs?: number
}

/** identity: /api/v1/me. submit, read: posting and its requirements. edit: /api/del. flair: link_flair_v2. mysubreddits: the list to choose from. history: /user/{name}/submitted, where a lost answer is looked up. */
const SCOPES = ["identity", "submit", "read", "edit", "flair", "mysubreddits", "history"]
const CHECK_MS = 10_000
const GIVE_UP_MS = 30 * 60_000

/** How far before an attempt began a post's creation time may read; clocks differ by seconds, not minutes. */
const CLOCK_SKEW_MS = 60_000

/** Reddit says "try again in N minutes" and nothing else for its own post limit; without a number, wait this long. */
const DEFAULT_WAIT_MS = 10 * 60_000

const UNIT_MS = new Map([["second", 1000], ["minute", 60_000], ["hour", 3_600_000]])

/** The extension Reddit's lease asks for with the file's type. */
const EXTENSIONS = new Map([["image/png", "png"], ["image/gif", "gif"]])

type RedditCredentials = {
  readonly accessToken: string
  readonly refreshToken: string
  /** The account's username, which its submitted listing is under. */
  readonly name: string
  readonly id: string
  readonly avatarUrl: string | null
}

// SAFETY: the worker hands back what `stored` below wrote for this channel, encrypted and unchanged.
const credentialsOf = (c: Credentials) => c as RedditCredentials

/** What the publisher keeps between calls about a post sent to a subreddit. */
interface Ref {
  readonly sr: string
  readonly title: string
  /** When the attempt began: no post before it is this one. */
  readonly since: number
  readonly giveUpAt: number
}

const TokenAnswer = Schema.Struct({
  access_token: Schema.optional(Schema.String),
  expires_in: Schema.optional(Schema.Finite),
  refresh_token: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
})

const Me = Schema.Struct({ name: Schema.String, id: Schema.String, icon_img: Schema.optional(Schema.NullOr(Schema.String)) })

const Info = Schema.Struct({ data: Schema.Struct({ children: Schema.Array(Schema.Struct({ data: Schema.Struct({ name: Schema.String, score: Schema.Finite, num_comments: Schema.Finite }) })) }) })

const Subscribed = Schema.Struct({ data: Schema.Struct({ children: Schema.Array(Schema.Struct({ data: Schema.Struct({ display_name: Schema.String }) })) }) })

const Requirements = Schema.Struct({ is_flair_required: Schema.optional(Schema.Boolean) })

const Flairs = Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.optional(Schema.String) }))

/** A listing of the person's posts or comments (`/user/{name}/submitted`, `/comments`). */
const Things = Schema.Struct({
  data: Schema.Struct({
    children: Schema.Array(
      Schema.Struct({
        data: Schema.Struct({
          name: Schema.String,
          subreddit: Schema.String,
          created_utc: Schema.Finite,
          permalink: Schema.String,
          title: Schema.optional(Schema.String),
          link_id: Schema.optional(Schema.String),
          body: Schema.optional(Schema.String),
        }),
      }),
    ),
  }),
})

/** The envelope of the legacy `api_type=json` calls: reasons in `errors` as [code, message, field], the thing made in `data`. */
const Made = Schema.Struct({
  json: Schema.Struct({
    errors: Schema.optional(Schema.Array(Schema.Array(Schema.Unknown))),
    data: Schema.optional(
      Schema.Struct({
        id: Schema.optional(Schema.String),
        name: Schema.optional(Schema.String),
        url: Schema.optional(Schema.String),
        websocket_url: Schema.optional(Schema.String),
        things: Schema.optional(Schema.Array(Schema.Struct({ data: Schema.Struct({ name: Schema.String, permalink: Schema.String }) }))),
      }),
    ),
  }),
})

const Lease = Schema.Struct({
  args: Schema.Struct({ action: Schema.String, fields: Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })) }),
})

/** When Reddit's rate limit lifts: its X-Ratelimit-Reset header counts seconds to the end of the period. */
const resetAt = (headers: Headers, now = Date.now()) => {
  const seconds = Number(headers.get("x-ratelimit-reset") ?? headers.get("retry-after"))

  return Number.isFinite(seconds) && seconds > 0 ? now + seconds * 1000 : null
}

/** "you are doing that too much. try again in 3 minutes." as a time; Reddit's own words are the only source for it. */
const waitOf = (message: string, now: number) => {
  const m = /(\d+)\s*(second|minute|hour)/i.exec(message)
  const unitMs = UNIT_MS.get(m?.[2]?.toLowerCase() ?? "")

  return m && unitMs !== undefined ? now + Number(m[1]) * unitMs : now + DEFAULT_WAIT_MS
}

/** What each refusal code means for the person, in words that lead to the fix. Codes are the ones Reddit's submit and comment answer with. */
const FIXES = new Map([
  ["SUBREDDIT_NOEXIST", (sr: string) => `r/${sr} does not exist. Choose another subreddit.`],
  ["SUBREDDIT_NOTALLOWED", (sr: string) => `r/${sr} does not let you post there. Choose another subreddit.`],
  ["NO_SELFS", (sr: string) => `r/${sr} does not allow text posts. Choose another subreddit.`],
  ["NO_LINKS", (sr: string) => `r/${sr} does not allow link or image posts. Remove the image, or choose another subreddit.`],
  ["NO_IMAGES", (sr: string) => `r/${sr} does not allow image posts. Remove the image, or choose another subreddit.`],
  ["FLAIR_REQUIRED", (sr: string) => `r/${sr} needs a flair on every post. Choose one in the Reddit preview.`],
  ["BAD_FLAIR", (sr: string) => `r/${sr} does not have that flair. Choose another one in the Reddit preview.`],
])

/** The status, body and headers of a refused call, as an error. A 5xx may have done the work, so it is Ambiguous. */
export const redditError = (status: number, text: string, headers: Headers, now = Date.now()): PublishError => {
  const body = parse(text)
  const message = [body?.message, body?.error_description, body?.reason].find((v): v is string => Predicate.isString(v) && v.length > 0) ?? (text.slice(0, 300) || `Reddit error ${status}`)

  if (status === 429) return new RateLimited({ retryAt: resetAt(headers, now), message: "Reddit asked PostJr to slow down." })

  if (status === 401 || body?.error === "invalid_grant") return new Unauthorized({ message })

  if (status >= 500) return new Ambiguous({ message, status })

  return new Rejected({ code: Predicate.isString(body?.error) ? body.error : String(status), message, status })
}

/** The reasons in an answer's `json.errors`, as the one error that leads to the fix. */
const refusal = (errors: ReadonlyArray<ReadonlyArray<unknown>>, sr: string, now = Date.now()): PublishError => {
  const [code, message] = errors[0] ?? []
  const text = Predicate.isString(message) ? message : "Reddit refused this post."
  const name = Predicate.isString(code) ? code : "refused"

  if (name === "RATELIMIT") return new RateLimited({ retryAt: waitOf(text, now), message: `Reddit limits how often this account can post: ${text}` })

  if (name === "USER_REQUIRED") return new Unauthorized({ message: "Reddit no longer accepts this sign-in." })

  return new Rejected({ code: name, message: FIXES.get(name)?.(sr) ?? text })
}

/** Reddit sends a profile picture with `&amp;` escapes unless raw_json is set, and an empty string for none. */
const avatarOf = (icon: string | null | undefined) => (icon ? icon.split("?")[0]! : null)

const profileOf = (c: Pick<RedditCredentials, "id" | "name" | "avatarUrl">): Profile => ({ externalId: c.id, handle: `u/${c.name}`, displayName: c.name, avatarUrl: c.avatarUrl })

export const redditAdapter = (config: RedditConfig): Adapter => {
  const checkMs = config.checkMs ?? CHECK_MS
  const timeoutMs = config.timeoutMs
  const api = (path: string) => `${config.apiHost}${path}`
  const basic = `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`
  const agent = { "user-agent": config.userAgent }

  /** One call, judged by its status. The text is read here so a cut-off body is Ambiguous. */
  const exchange = (url: string, init: RequestInit) =>
    Effect.gen(function* () {
      const response = yield* send(url, init, timeoutMs)

      const text = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: () => new Ambiguous({ message: `Reddit's answer was cut off (${response.status})`, status: response.status }),
      })

      if (!response.ok) return yield* redditError(response.status, text, response.headers)

      return { response, text }
    })

  const call = <S extends Schema.Decoder<unknown>>(schema: S, url: string, init: RequestInit) => Effect.flatMap(exchange(url, init), ({ response, text }) => decoded(response, schema, text))

  const get = <S extends Schema.Decoder<unknown>>(schema: S, accessToken: string, path: string, params: Readonly<Record<string, string | number | boolean>> = {}) =>
    call(schema, withQuery(api(path), { ...params, raw_json: 1 }), { headers: { ...agent, authorization: `bearer ${accessToken}` } })

  const post = <S extends Schema.Decoder<unknown>>(schema: S, accessToken: string, path: string, params: Readonly<Record<string, string | number | boolean | undefined>>) => {
    return call(schema, api(path), { method: "POST", body: form({ ...params, raw_json: 1 }).body, headers: { ...agent, authorization: `bearer ${accessToken}` } })
  }

  const token = (params: Readonly<Record<string, string>>) => call(TokenAnswer, `${config.authHost}/api/v1/access_token`, { method: "POST", body: form(params).body, headers: { ...agent, authorization: basic } })

  const me = (accessToken: string) => get(Me, accessToken, "/api/v1/me")

  /** Reddit answers a refused code or refresh token with an `error` in a 200 as often as with a 4xx. */
  const grantOf = (answer: typeof TokenAnswer.Type): Effect.Effect<{ readonly accessToken: string; readonly expiresIn: number }, Unauthorized> =>
    answer.access_token === undefined || answer.error !== undefined
      ? Effect.fail(new Unauthorized({ message: answer.error === "invalid_grant" ? "Reddit no longer accepts this sign-in." : `Reddit did not grant access${answer.error ? ` (${answer.error})` : ""}.` }))
      : Effect.succeed({ accessToken: answer.access_token, expiresIn: answer.expires_in ?? 3600 })

  const requirements = (c: RedditCredentials, sr: string) =>
    get(Requirements, c.accessToken, `/api/v1/${sr}/post_requirements`).pipe(
      Effect.catchIf((e) => e instanceof Rejected && (e.status === 404 || e.status === 403), () => Effect.fail(new Rejected({ code: "SUBREDDIT_NOEXIST", message: `r/${sr} does not exist, is private, or does not let you post. Choose another subreddit.` }))),
    )

  /** An image goes to the S3 address Reddit leases for it, and its post then names the file by the Location S3 answers. */
  const uploadImage = (c: RedditCredentials, image: Image) =>
    Effect.gen(function* () {
      const extension = EXTENSIONS.get(image.mime) ?? "jpg"
      const lease = yield* post(Lease, c.accessToken, "/api/media/asset.json", { filepath: `postjr.${extension}`, mimetype: image.mime })
      const action = lease.args.action.startsWith("//") ? `https:${lease.args.action}` : lease.args.action
      const file = new FormData()

      for (const field of lease.args.fields) file.append(field.name, field.value)
      file.append("file", new Blob([yield* image.read], { type: image.mime }), `postjr.${extension}`)
      const sent = yield* send(action, { method: "POST", body: file }, timeoutMs ?? UPLOAD_TIMEOUT_MS)

      const text = yield* Effect.tryPromise({ try: () => sent.text(), catch: () => new Ambiguous({ message: "The image upload's answer was cut off." }) })

      if (!sent.ok) return yield* new Rejected({ code: "upload_failed", message: `Reddit's image storage refused the image (${sent.status}). Try again.`, status: sent.status })
      const location = /<Location>([^<]+)<\/Location>/.exec(text)?.[1]

      if (!location) return yield* new Rejected({ code: "upload_failed", message: "Reddit's image storage did not say where the image is. Try again." })

      return decodeURIComponent(location)
    })

  const postsOf = (c: RedditCredentials, kind: "submitted" | "comments") => get(Things, c.accessToken, `/user/${c.name}/${kind}`, { limit: 25, sort: "new" })

  /** Whether the person's recent posts hold one with this title in this subreddit made since the attempt began. */
  const lookup = (c: RedditCredentials, ref: Pick<Ref, "sr" | "title" | "since">) =>
    Effect.map(postsOf(c, "submitted"), (list) =>
      list.data.children.flatMap(({ data }) =>
        data.title === ref.title && data.subreddit.toLowerCase() === ref.sr.toLowerCase() && data.created_utc * 1000 >= ref.since - CLOCK_SKEW_MS
          ? [{ externalId: data.name, url: `${config.authHost}${data.permalink}` }]
          : [],
      ),
    )

  const later = (ref: Ref) => wait({ ref: JSON.stringify(ref), phase: "post", checkAfterMs: checkMs, giveUpAt: ref.giveUpAt })

  /** A later part: a comment on the first post (`thing`, its fullname). */
  const commentOn = (c: RedditCredentials, thing: string, text: string) =>
    Effect.gen(function* () {
      const made = yield* post(Made, c.accessToken, "/api/comment", { api_type: "json", thing_id: thing, text })

      if (made.json.errors?.length) return yield* refusal(made.json.errors, "")
      const comment = made.json.data?.things?.[0]?.data

      if (!comment) return yield* new Ambiguous({ message: "Reddit answered a comment without saying which one it made." })

      return done({ externalId: comment.name, url: `${config.authHost}${comment.permalink}` })
    })

  return {
    network: "reddit",

    oauth: {
      authorizeUrl: ({ state, redirectUri }) =>
        withQuery(`${config.authHost}/api/v1/authorize`, {
          client_id: config.clientId,
          response_type: "code",
          state,
          redirect_uri: redirectUri,
          duration: "permanent",
          scope: SCOPES.join(" "),
        }),
      exchange: ({ code, redirectUri }) =>
        Effect.gen(function* () {
          const answer = yield* token({ grant_type: "authorization_code", code, redirect_uri: redirectUri }).pipe(
            Effect.catchTag("Unauthorized", (e) => Effect.fail(new Rejected({ code: "invalid_grant", message: e.message }))),
          )

          const grant = yield* grantOf(answer).pipe(Effect.catchTag("Unauthorized", (e) => Effect.fail(new Rejected({ code: "access_denied", message: e.message }))))
          const missing = SCOPES.filter((s) => !(answer.scope ?? "").split(/[ ,]/).includes(s))

          if (missing.length > 0) return yield* new Rejected({ code: "scope_missing", message: `PostJr needs permission to ${missing.join(", ")} on Reddit. Connect again and allow everything it asks.` })

          if (!answer.refresh_token) return yield* new Rejected({ code: "no_refresh_token", message: "Reddit did not allow PostJr to stay connected. Connect again and allow it." })
          const profile = yield* me(grant.accessToken)
          const data: RedditCredentials = { accessToken: grant.accessToken, refreshToken: answer.refresh_token, name: profile.name, id: profile.id, avatarUrl: avatarOf(profile.icon_img) }
          const stored: StoredCredentials = { data, accessExpiresAt: Date.now() + grant.expiresIn * 1000 }

          return { stored, profile: profileOf(data) }
        }),
    },

    publish: (input) =>
      Effect.gen(function* () {
        const c = credentialsOf(input.credentials)

        // A comment does not make a post, so a lost answer to it is looked up in the person's comments (reconcile), with no ref.
        if (input.replyTo) return yield* commentOn(c, input.replyTo.rootId, input.text)
        const settings = input.settings.reddit
        const sr = settings?.subreddit ? redditSubredditOf(settings.subreddit) : null

        if (sr === null) return yield* new Rejected({ code: "subreddit_missing", message: REDDIT_SUBREDDIT_PROBLEM })
        const title = redditTitle(input.text)
        const image = input.images[0]

        if (image && redditBody(input.text) !== "") return yield* new Rejected({ code: "image_with_body", message: "A Reddit image post takes a title only. Keep one line of text, or remove the image." })

        if ((yield* requirements(c, sr)).is_flair_required && !settings?.flairId) return yield* refusal([["FLAIR_REQUIRED", ""]], sr)
        const url = image ? yield* uploadImage(c, image) : undefined
        const ref: Ref = { sr, title, since: Date.now(), giveUpAt: Date.now() + GIVE_UP_MS }
        // Saved before the submit: from here a lost answer may leave a post, and reconcile asks the person's own listing.
        yield* input.saveProviderRef(JSON.stringify(ref))

        const made = yield* post(Made, c.accessToken, "/api/submit", {
          api_type: "json",
          kind: image ? "image" : "self",
          sr,
          title,
          ...(url === undefined ? { text: redditBody(input.text) } : { url }),
          flair_id: settings?.flairId,
          flair_text: settings?.flairText,
          nsfw: settings?.nsfw === true,
          spoiler: settings?.spoiler === true,
          sendreplies: true,
        })

        if (made.json.errors?.length) return yield* refusal(made.json.errors, sr)
        const name = made.json.data?.name ?? (made.json.data?.id ? `t3_${made.json.data.id}` : undefined)

        if (name !== undefined) return done({ externalId: name, url: made.json.data?.url ?? `${config.authHost}/comments/${name.slice(3)}` })

        // An image post answers only where its processing can be watched; its id is in the listing once Reddit has made it.
        if (made.json.data?.websocket_url !== undefined) return later(ref)

        return yield* new Ambiguous({ message: "Reddit accepted the post but did not say which one it is." })
      }),

    resume: (input) =>
      Effect.gen(function* () {
        // SAFETY: the ref is what `later` wrote for this attempt with JSON.stringify(ref).
        const ref = JSON.parse(input.ref) as Ref
        const hit = (yield* lookup(credentialsOf(input.credentials), ref))[0]

        return hit ? done(hit) : later(ref)
      }),

    // Before the ref is saved nothing was sent. After it, the person's own listing says whether the post is there.
    reconcile: (input) =>
      Effect.gen(function* () {
        const c = credentialsOf(input.credentials)

        if (input.replyTo) {
          const comments = yield* postsOf(c, "comments")

          const hits = comments.data.children.flatMap(({ data }) =>
            data.link_id === input.replyTo?.rootId && data.body === input.text && data.created_utc * 1000 >= input.firstStartedAt - CLOCK_SKEW_MS ? [{ externalId: data.name, url: `${config.authHost}${data.permalink}` }] : [],
          )

          return hits.length > 1 ? unknown("Several comments on the post have the same text.") : hits[0] ? found(hits[0]) : ABSENT
        }

        if (!input.providerRef) return ABSENT
        // SAFETY: the ref is what `publish` saved for this attempt with JSON.stringify(ref).
        const ref = JSON.parse(input.providerRef) as Ref
        const hits = yield* lookup(c, { ...ref, since: input.firstStartedAt })

        return hits.length > 1 ? unknown("Several recent posts in that subreddit have this title.") : hits[0] ? found(hits[0]) : ABSENT
      }).pipe(Effect.catch((e) => Effect.succeed(unknown(`Could not ask Reddit: ${e.message}`)))),

    // /api/info takes up to 100 fullnames. Reddit calls the net votes the "score" and hides the exact number early on, so it is kept as likes. A removed or deleted post is missing from the answer.
    countsManyLimit: 100,
    countsMany: (input) =>
      Effect.map(
        get(Info, credentialsOf(input.credentials).accessToken, "/api/info", { id: input.externalIds.slice(0, 100).join(",") }),
        (r) => new Map(r.data.children.map((c) => [c.data.name, { likes: c.data.score, replies: c.data.num_comments }])),
      ),

    // /api/del answers 200 for a post that is already gone, which is the state asked for.
    delete: (input) => post(Schema.Unknown, credentialsOf(input.credentials).accessToken, "/api/del", { id: input.externalId }).pipe(Effect.asVoid),

    // Reddit keeps the refresh token: a refresh answers only a new access token.
    refresh: (credentials) =>
      Effect.gen(function* () {
        const c = credentialsOf(credentials)
        const answer = yield* token({ grant_type: "refresh_token", refresh_token: c.refreshToken }).pipe(Effect.catchTag("Rejected", (e) => Effect.fail(new Unauthorized({ message: e.message }))))
        const next = yield* grantOf(answer)

        return { data: { ...c, accessToken: next.accessToken }, accessExpiresAt: Date.now() + next.expiresIn * 1000 } satisfies StoredCredentials
      }),

    health: (credentials) => {
      const c = credentialsOf(credentials)

      return me(c.accessToken).pipe(
        Effect.map((profile) => healthy(profileOf({ id: profile.id, name: profile.name, avatarUrl: avatarOf(profile.icon_img) }))),
        // A rate limit says nothing about the connection.
        Effect.catchTag("RateLimited", () => Effect.succeed(healthy(profileOf(c)))),
        Effect.catch((e) => Effect.succeed(unhealthyBy(e))),
      )
    },

    redditOptions: (credentials, subreddit) =>
      Effect.gen(function* () {
        const c = credentialsOf(credentials)
        const mine = yield* get(Subscribed, c.accessToken, "/subreddits/mine/subscriber", { limit: 100 })
        const subscribed = mine.data.children.map((child) => child.data.display_name)

        if (subreddit === undefined) return { subscribed }
        const sr = redditSubredditOf(subreddit)

        if (sr === null) return yield* new Rejected({ code: "subreddit_invalid", message: REDDIT_SUBREDDIT_PROBLEM })
        const needs = yield* requirements(c, sr)
        // A subreddit with no flairs, or none this person may use, answers an error instead of a list.
        const flairs = yield* get(Flairs, c.accessToken, `/r/${sr}/api/link_flair_v2`).pipe(Effect.catchIf((e) => e instanceof Rejected, () => Effect.succeed([])))

        return { subscribed, subreddit: { name: sr, flairRequired: needs.is_flair_required === true, flairs: flairs.map((f) => ({ id: f.id, text: f.text ?? "" })) } }
      }),
  }
}
