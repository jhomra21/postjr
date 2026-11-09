import { Effect, Option, Schema } from "effect"
import { Ambiguous, type PublishError, RateLimited, Rejected, Unauthorized } from "./adapter.ts"
import { bodyText, json, send } from "./http.ts"

/**
 * Meta's Graph APIs (Threads, Instagram) answer most failures with HTTP 400
 * and an error object, so the status alone says little. Codes from Meta's
 * Graph API error reference: 190 and 102 are an expired or revoked token,
 * and 10 and 200-299 a permission the account did not grant or took back,
 * so reconnecting fixes both; 4, 17, 32, 613 and 80002 are rate limits;
 * 1, 2 and is_transient are Meta's own trouble, after which a post may or
 * may not exist. Instagram's -1 and -2 are the same kind of trouble, and
 * its error-code table gives some subcodes a meaning of their own.
 */
const GraphError = Schema.Struct({
  code: Schema.optional(Schema.Finite),
  error_subcode: Schema.optional(Schema.Finite),
  type: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
  error_user_msg: Schema.optional(Schema.String),
  is_transient: Schema.optional(Schema.Boolean),
})

/** Graph's error envelope, read from the body text; anything else reads as an empty error, judged by the status. */
const graphErrorOf = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ error: Schema.optional(GraphError) })))

const RATE_LIMITED = new Set([4, 17, 32, 613, 80002])
const UNAUTHORIZED_SUBCODES = new Set([458, 460, 463, 467])

/** Instagram: code 4, but Meta suspects spam, so waiting will not help. */
const SPAM = 2207051

/** Instagram: code 9, the account's daily publishing limit. */
const DAILY_LIMIT = 2207042

/** Instagram: -1 or -2, but the container expired or the media cannot be deleted, so retrying will not help. */
const FINAL_SUBCODES = new Set([2207020, 2207073])

/** Instagram: code 24, the container is briefly missing; Meta advises trying again. */
const NOT_YET = 2207008
const HOUR = 60 * 60 * 1000

/** Meta's error text can quote the media URL it fetched; those links must not be stored. */
export const withoutLinks = (text: string) => text.replace(/https?:\/\/\S+/g, "[link]")

export const graphError = (status: number, text: string): Rejected | RateLimited | Unauthorized | Ambiguous => {
  const error = Option.getOrElse(Option.flatMapNullishOr(graphErrorOf(text), (body) => body.error), (): typeof GraphError.Type => ({}))
  const message = withoutLinks(error.error_user_msg ?? error.message ?? (text || `Meta error ${status}`))
  const code = error.code ?? 0
  const subcode = error.error_subcode ?? 0
  const permission = code === 10 || (code >= 200 && code <= 299)

  if (code === 190 || code === 102 || permission || status === 401 || (error.type === "OAuthException" && UNAUTHORIZED_SUBCODES.has(subcode))) {
    return new Unauthorized({ message })
  }

  if (subcode === SPAM) return new Rejected({ code: String(subcode), message, status })

  if (RATE_LIMITED.has(code) || subcode === DAILY_LIMIT || status === 429) return new RateLimited({ retryAt: Date.now() + HOUR, message })
  const instagramTrouble = ((code === -1 || code === -2) && !FINAL_SUBCODES.has(subcode)) || subcode === NOT_YET

  if (status >= 500 || code === 1 || code === 2 || error.is_transient || instagramTrouble) return new Ambiguous({ message, status })

  return new Rejected({ code: String(error.error_subcode ?? (code || status)), message, status })
}

/** The publishing-limit answer Threads and Instagram share: posts used in the last 24 hours, and the cap. */
export const PublishingLimit = Schema.Struct({
  data: Schema.optional(Schema.Array(Schema.Struct({ quota_usage: Schema.optional(Schema.Finite), config: Schema.optional(Schema.Struct({ quota_total: Schema.optional(Schema.Finite) })) }))),
})

/** Has the account used its 24-hour quota? The cap is read from the answer, since Meta changes it. */
export const quotaUsedUp = (limit: typeof PublishingLimit.Type) => {
  const usage = limit.data?.[0]

  return usage?.quota_usage !== undefined && usage.config?.quota_total !== undefined && usage.quota_usage >= usage.config.quota_total
}

/** Is this Graph's "the object does not exist" (code 100, subcode 33)? */
export const isGone = (error: PublishError) => error instanceof Rejected && error.code === "33"

export const metaFailure = (response: Response) => Effect.flatMap(bodyText(response), (text) => Effect.fail(graphError(response.status, text)))

/** A Graph call with the token as a parameter, as Meta's examples send it; the token never leaves the Worker. */
export const graph = <S extends Schema.Decoder<unknown>>(schema: S, url: string, init: RequestInit = {}, timeoutMs?: number) =>
  Effect.gen(function* () {
    const response = yield* send(url, init, timeoutMs)

    if (!response.ok) return yield* metaFailure(response)

    return yield* json(response, schema)
  })

/** URL with query parameters; undefined values are left out. */
export const withQuery = (base: string, params: Readonly<Record<string, string | number | boolean | undefined>>) => {
  const url = new URL(base)

  for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, String(value))

  return url.toString()
}

/** A form-encoded POST body; undefined values are left out. */
export const form = (params: Readonly<Record<string, string | number | boolean | undefined>>): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(Object.entries(params).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]]))),
})
