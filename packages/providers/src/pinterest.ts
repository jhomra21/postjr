import { PINTEREST_ALT_MAX, pinterestPin } from "@postjr/domain/networks"
import { Effect, Predicate, Schema } from "effect"
import {
  ABSENT,
  type Adapter,
  Ambiguous,
  checkDelayMs,
  type Credentials,
  done,
  found,
  healthy,
  type PinterestBoards,
  type Profile,
  type PublishError,
  RateLimited,
  Rejected,
  type Step,
  type StoredCredentials,
  unhealthyBy,
  unknown,
  Unauthorized,
  type Video,
  wait,
} from "./adapter.ts"
import { decoded, multipartFile, parse, retryAfterAt, send, UPLOAD_TIMEOUT_MS } from "./http.ts"
import { form, withQuery } from "./meta.ts"

/**
 * Pinterest, through API v5 (developers.pinterest.com/docs/api/v5). A post is one Pin on a board the person chose: an
 * image (`image_url`), 2 to 5 images (`multiple_image_urls`) or a video (`/v5/media` upload, then `video_id`).
 *
 * Pinterest has no idempotency key. A lost answer to the create is looked up in the board's own Pins, so the board id
 * is saved in the attempt before anything is sent. Access tokens last 30 days; refresh tokens 60 days and renew with
 * every refresh (continuous refresh), so a connection that PostJr uses stays connected.
 */
export interface PinterestConfig {
  readonly clientId: string
  readonly clientSecret: string
  /** https://api.pinterest.com (api-sandbox.pinterest.com for Trial access tests), or the fake network's /pinterest in e2e. */
  readonly apiHost: string
  /** https://www.pinterest.com, where the consent page lives. */
  readonly authHost: string
  /** How long to wait before asking again after a failed call; e2e runs shorten it. */
  readonly checkMs?: number
  /** One timeout for every call; e2e runs shorten it. */
  readonly timeoutMs?: number
}

/** boards:write is on the list because the Create Pin page names it with the other three; the connection needs only the first four. */
const SCOPES = ["boards:read", "boards:write", "pins:read", "pins:write", "user_accounts:read"]
const REQUIRED_SCOPES = ["boards:read", "pins:read", "pins:write", "user_accounts:read"]
const GIVE_UP_MS = 30 * 60_000
const CHECK_CAP_MS = 30_000

/** How far before an attempt began a Pin's creation time may read; clocks differ by seconds, not minutes. */
const CLOCK_SKEW_MS = 60_000

/** The Pins of a board that reconcile reads: three pages of 100 are far more than one post's wait. */
const LOOKUP_PAGES = 3

/** A board's or section's list can arrive in empty pages with a bookmark (the Sandbox does), so paging goes on until the bookmark ends. */
const LIST_PAGES = 10

type PinterestCredentials = {
  readonly accessToken: string
  readonly refreshToken: string
  readonly userId: string
  readonly handle: string
  readonly displayName: string | null
  readonly avatarUrl: string | null
}

// SAFETY: the worker hands back what `stored` below wrote for this channel, encrypted and unchanged.
const credentialsOf = (c: Credentials) => c as PinterestCredentials

/** What the publisher keeps between calls and what reconcile reads: where the Pin goes, and the video's media id once registered. */
interface Ref {
  readonly boardId: string
  readonly sectionId?: string | null
  readonly mediaId?: string
  readonly giveUpAt: number
}

const TokenAnswer = Schema.Struct({
  access_token: Schema.String,
  expires_in: Schema.Finite,
  refresh_token: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
})

const UserAccount = Schema.Struct({
  id: Schema.optional(Schema.String),
  username: Schema.String,
  business_name: Schema.optional(Schema.NullOr(Schema.String)),
  profile_image: Schema.optional(Schema.NullOr(Schema.String)),
})

const Page = <A>(item: Schema.Codec<A>) => Schema.Struct({ items: Schema.Array(item), bookmark: Schema.optional(Schema.NullOr(Schema.String)) })

const Board = Schema.Struct({ id: Schema.String, name: Schema.String, privacy: Schema.optional(Schema.NullOr(Schema.String)) })
const Section = Schema.Struct({ id: Schema.String, name: Schema.String })

const PinListed = Schema.Struct({
  id: Schema.String,
  title: Schema.optional(Schema.NullOr(Schema.String)),
  description: Schema.optional(Schema.NullOr(Schema.String)),
  created_at: Schema.optional(Schema.NullOr(Schema.String)),
})

const Created = Schema.Struct({ id: Schema.String })

const MediaRegistered = Schema.Struct({
  media_id: Schema.String,
  upload_url: Schema.String,
  upload_parameters: Schema.Record(Schema.String, Schema.String),
})

const MediaStatus = Schema.Struct({ status: Schema.String })

/** The `media_source` of a Create Pin call, by `source_type`. A video's cover is its own first frame. */
type MediaSource =
  | { readonly source_type: "image_url"; readonly url: string }
  | { readonly source_type: "multiple_image_urls"; readonly items: ReadonlyArray<{ readonly url: string }> }
  | { readonly source_type: "video_id"; readonly media_id: string; readonly cover_image_key_frame_time: number }

const pinUrl = (id: string) => `https://www.pinterest.com/pin/${id}/`

/** Pinterest writes `created_at` as UTC without a zone mark. */
const createdAt = (at: string) => Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(at) ? at : `${at}Z`)

/**
 * Pinterest's answer as an error. Errors come as {code, message}. A 429 carries `x-ratelimit-reset`, the seconds until
 * the window ends. Apps registered from 14 Sep 2026 get 403 PINNER_DATA_ACCESS_DENIED on board reads until Pinterest
 * approves them.
 */
export const pinterestError = (status: number, text: string, headers: Pick<Headers, "get"> = new Headers(), now = Date.now()): PublishError => {
  const body = parse(text)
  const code = body?.code
  const message = (Predicate.isString(body?.message) && body.message !== "" ? body.message : text.slice(0, 300)) || `Pinterest error ${status}`

  if (status === 429) {
    const reset = Number(headers.get("x-ratelimit-reset"))
    const retryAt = retryAfterAt(headers.get("retry-after"), now) ?? (Number.isFinite(reset) && reset > 0 ? now + reset * 1000 : null)

    return new RateLimited({ retryAt, message: "Pinterest asked PostJr to slow down; this goes out again once its limit resets." })
  }

  if (status === 401 || code === 2) return new Unauthorized({ message })

  if (status >= 500) return new Ambiguous({ message, status })

  if (message === "PINNER_DATA_ACCESS_DENIED") {
    return new Rejected({ code: "data_access_denied", message: "Pinterest has not yet let this PostJr app read boards. Its owner must ask Pinterest for access, then connect again.", status })
  }

  return new Rejected({ code: String(Predicate.isNumber(code) ? code : status), message, status })
}

const profileOf = (c: Pick<PinterestCredentials, "userId" | "handle" | "displayName" | "avatarUrl">): Profile => ({ externalId: c.userId, handle: c.handle, displayName: c.displayName, avatarUrl: c.avatarUrl })

export const pinterestAdapter = (config: PinterestConfig): Adapter => {
  const checkMs = config.checkMs
  const timeoutMs = config.timeoutMs
  const api = (path: string) => `${config.apiHost}${path}`
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
  const basic = { authorization: `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}` }
  const delay = (checks: number) => checkMs ?? checkDelayMs(checks, CHECK_CAP_MS)

  /** One call, judged by its status. The text is read here so a cut-off body is Ambiguous. */
  const exchange = (url: string, init: RequestInit, timeout = timeoutMs) =>
    Effect.gen(function* () {
      const response = yield* send(url, init, timeout)

      const text = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: () => new Ambiguous({ message: `Pinterest's answer was cut off (${response.status})`, status: response.status }),
      })

      if (!response.ok) return yield* pinterestError(response.status, text, response.headers)

      return { response, text }
    })

  const call = <S extends Schema.Decoder<unknown>>(schema: S, url: string, init: RequestInit) => Effect.flatMap(exchange(url, init), ({ response, text }) => decoded(response, schema, text))

  const get = <S extends Schema.Decoder<unknown>>(schema: S, token: string, path: string) => call(schema, api(path), { headers: bearer(token) })

  const token = (params: Readonly<Record<string, string>>) => call(TokenAnswer, api("/v5/oauth/token"), { ...form(params), headers: { ...basic, "content-type": "application/x-www-form-urlencoded" } })

  const accountOf = (accessToken: string) =>
    Effect.map(get(UserAccount, accessToken, "/v5/user_account"), (user) => ({
      userId: user.id ?? user.username,
      handle: `@${user.username}`,
      displayName: user.business_name || user.username,
      avatarUrl: user.profile_image || null,
    }))

  /** Every item of a bookmark-paged list, following empty pages too. */
  const listAll = <A>(item: Schema.Codec<A>, accessToken: string, path: string, params: Readonly<Record<string, string | number>> = {}, pages = LIST_PAGES) =>
    Effect.gen(function* () {
      const items: Array<A> = []
      let bookmark: string | null | undefined

      for (let page = 0; page < pages; page += 1) {
        const answer = yield* call(Page(item), withQuery(api(path), { page_size: 250, ...params, bookmark: bookmark ?? undefined }), { headers: bearer(accessToken) })
        items.push(...answer.items)
        bookmark = answer.bookmark

        if (!bookmark) break
      }

      return items
    })

  const later = (ref: Ref, checkAfterMs: number) => wait({ ref: JSON.stringify(ref), phase: "media", checkAfterMs, giveUpAt: ref.giveUpAt })

  /** The Create Pin call. A 404 here names the board or section, which the person must choose again. */
  const createPin = (accessToken: string, ref: Ref, text: string, alt: string, mediaSource: MediaSource) =>
    Effect.gen(function* () {
      const pin = pinterestPin(text)

      const created = yield* call(Created, api("/v5/pins"), {
        method: "POST",
        headers: { ...bearer(accessToken), "content-type": "application/json" },
        body: JSON.stringify({
          board_id: ref.boardId,
          ...(ref.sectionId && { board_section_id: ref.sectionId }),
          title: pin.title,
          description: pin.description,
          ...(pin.link && { link: pin.link }),
          ...(alt && { alt_text: alt.slice(0, PINTEREST_ALT_MAX) }),
          media_source: mediaSource,
        }),
      }).pipe(
        Effect.catchIf(
          (e) => e instanceof Rejected && e.status === 404,
          () => Effect.fail(new Rejected({ code: "board_not_found", message: "Choose the board again: Pinterest cannot find the board or section chosen for this Pin." })),
        ),
      )

      return done({ externalId: created.id, url: pinUrl(created.id) })
    })

  /** Registers the video, sends it to the storage address Pinterest gives, and leaves Pinterest to process it. */
  const startVideo = (accessToken: string, ref: Ref, video: Video, saveProviderRef: (ref: string) => Effect.Effect<void>): Effect.Effect<Step, PublishError> =>
    Effect.gen(function* () {
      const media = yield* call(MediaRegistered, api("/v5/media"), {
        method: "POST",
        headers: { ...bearer(accessToken), "content-type": "application/json" },
        body: JSON.stringify({ media_type: "video" }),
      })

      const registered: Ref = { ...ref, mediaId: media.media_id }
      yield* saveProviderRef(JSON.stringify(registered))

      // The upload address is Pinterest's storage, which takes no bearer token; a failure leaves no Pin, so nothing is looked up.
      const { body, contentType } = multipartFile(media.upload_parameters, { field: "file", name: "video", mime: video.mime, bytes: video.bytes, stream: yield* video.open })
      const uploaded = yield* send(media.upload_url, { method: "POST", headers: { "content-type": contentType }, body }, timeoutMs ?? UPLOAD_TIMEOUT_MS)

      if (!uploaded.ok) {
        const text = yield* Effect.promise(() => uploaded.text().then((t) => t.slice(0, 300), () => ""))

        return yield* uploaded.status >= 500
          ? new Ambiguous({ message: `Pinterest's storage answered ${uploaded.status} to the video.`, status: uploaded.status })
          : new Rejected({ code: "video_failed", message: text || `Pinterest's storage refused the video (${uploaded.status}). Fix video: use an .mp4 or .mov with H.264.`, status: uploaded.status })
      }

      return later(registered, delay(0))
    })

  return {
    network: "pinterest",

    oauth: {
      authorizeUrl: ({ state, redirectUri }) =>
        withQuery(`${config.authHost}/oauth/`, { client_id: config.clientId, redirect_uri: redirectUri, response_type: "code", scope: SCOPES.join(","), state }),
      exchange: ({ code, redirectUri }) =>
        Effect.gen(function* () {
          const answer = yield* token({ grant_type: "authorization_code", code, redirect_uri: redirectUri }).pipe(
            Effect.catchTag("Unauthorized", (e) => Effect.fail(new Rejected({ code: "code_rejected", message: e.message }))),
          )

          const granted = (answer.scope ?? "").split(/[\s,]+/)

          if (!REQUIRED_SCOPES.every((scope) => granted.includes(scope))) {
            return yield* new Rejected({ code: "scope_missing", message: "PostJr needs permission to read your boards and create Pins. Connect again and allow it." })
          }

          if (!answer.refresh_token) return yield* new Rejected({ code: "no_refresh_token", message: "Pinterest did not allow PostJr to stay connected. Connect again and allow it." })
          const account = yield* accountOf(answer.access_token)

          const stored: StoredCredentials = {
            data: { accessToken: answer.access_token, refreshToken: answer.refresh_token, ...account } satisfies PinterestCredentials,
            accessExpiresAt: Date.now() + answer.expires_in * 1000,
          }

          return { stored, profile: profileOf(account) }
        }),
    },

    publish: (input) =>
      Effect.gen(function* () {
        const c = credentialsOf(input.credentials)
        const settings = input.settings.pinterest

        if (!settings?.boardId) return yield* new Rejected({ code: "settings_required", message: "Choose a board for this Pin." })
        const ref: Ref = { boardId: settings.boardId, sectionId: settings.boardSectionId ?? null, giveUpAt: Date.now() + GIVE_UP_MS }

        if (input.images.length === 0 && !input.video) return yield* new Rejected({ code: "media_required", message: "Pinterest needs an image or a video." })
        // Saved before anything is sent: from here a lost answer may leave a Pin, and reconcile lists the board's.
        yield* input.saveProviderRef(JSON.stringify(ref))

        if (input.video) return yield* startVideo(c.accessToken, ref, input.video, input.saveProviderRef)
        const urls = yield* Effect.forEach(input.images, (image) => image.publicUrl)
        const alt = input.images.find((image) => image.alt !== "")?.alt ?? ""

        const source: MediaSource = urls.length === 1 ? { source_type: "image_url", url: urls[0]! } : { source_type: "multiple_image_urls", items: urls.map((url) => ({ url })) }

        return yield* createPin(c.accessToken, ref, input.text, alt, source)
      }),

    resume: (input) =>
      Effect.gen(function* () {
        // SAFETY: the ref is what `later` wrote for this attempt with JSON.stringify(ref).
        const ref = JSON.parse(input.ref) as Ref
        const c = credentialsOf(input.credentials)

        const status = yield* get(MediaStatus, c.accessToken, `/v5/media/${ref.mediaId}`)

        if (status.status === "failed") {
          return yield* new Rejected({ code: "video_failed", message: "Pinterest could not process the video. Fix video: use an .mp4, .mov or .m4v with H.264 or H.265, 4 seconds to 15 minutes." })
        }

        if (status.status !== "succeeded") return later(ref, delay(input.checkCount))

        // The video's own first frame is the cover, so no picture is sent and no expiring link is kept.
        return yield* createPin(c.accessToken, ref, input.text, input.video?.alt ?? "", { source_type: "video_id", media_id: ref.mediaId!, cover_image_key_frame_time: 0 })
      }),

    // A Pin that was never sent has no board in the ref. After that the board's own Pins say whether it landed.
    reconcile: (input) => {
      if (!input.providerRef) return Effect.succeed(ABSENT)
      // SAFETY: the ref is what `publish` and `later` wrote with JSON.stringify(ref).
      const ref = JSON.parse(input.providerRef) as Ref
      const c = credentialsOf(input.credentials)
      const { title, description } = pinterestPin(input.text)
      const path = ref.sectionId ? `/v5/boards/${ref.boardId}/sections/${ref.sectionId}/pins` : `/v5/boards/${ref.boardId}/pins`

      return listAll(PinListed, c.accessToken, path, { page_size: 100 }, LOOKUP_PAGES).pipe(
        Effect.map((pins) => {
          const hit = pins.find((pin) => (pin.title || pin.description || "") === (title || description) && pin.created_at && createdAt(pin.created_at) >= input.firstStartedAt - CLOCK_SKEW_MS)

          return hit ? found({ externalId: hit.id, url: pinUrl(hit.id) }) : ABSENT
        }),
        Effect.catch((e) => Effect.succeed(unknown(`Could not ask Pinterest: ${e.message}`))),
      )
    },

    // A Pin that is already gone answers 404, which is the state asked for.
    delete: (input) =>
      exchange(api(`/v5/pins/${input.externalId}`), { method: "DELETE", headers: bearer(credentialsOf(input.credentials).accessToken) }).pipe(
        Effect.asVoid,
        Effect.catchIf((e) => e instanceof Rejected && e.status === 404, () => Effect.void),
      ),

    // A refresh answers a new access token and, with continuous refresh, a new refresh token to keep.
    refresh: (credentials) =>
      Effect.gen(function* () {
        const c = credentialsOf(credentials)

        const answer = yield* token({ grant_type: "refresh_token", refresh_token: c.refreshToken }).pipe(
          Effect.catchTag("Rejected", (e) => Effect.fail(new Unauthorized({ message: e.message }))),
        )

        return { data: { ...c, accessToken: answer.access_token, refreshToken: answer.refresh_token ?? c.refreshToken }, accessExpiresAt: Date.now() + answer.expires_in * 1000 } satisfies StoredCredentials
      }),

    health: (credentials) => {
      const c = credentialsOf(credentials)

      return accountOf(c.accessToken).pipe(
        Effect.map((account) => healthy(profileOf(account))),
        // A spent rate limit says nothing about the connection.
        Effect.catchTag("RateLimited", () => Effect.succeed(healthy(profileOf(c)))),
        Effect.catch((e) => Effect.succeed(unhealthyBy(e))),
      )
    },

    boards: (credentials, boardId) =>
      Effect.gen(function* () {
        const c = credentialsOf(credentials)
        const boards = yield* listAll(Board, c.accessToken, "/v5/boards")
        const sections = boardId ? yield* listAll(Section, c.accessToken, `/v5/boards/${boardId}/sections`) : []

        return { boards: boards.map((b) => ({ id: b.id, name: b.name, privacy: b.privacy ?? "PUBLIC" })), sections: sections.map((s) => ({ id: s.id, name: s.name })) } satisfies PinterestBoards
      }),
  }
}
