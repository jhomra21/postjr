import { Effect } from "effect"
import { Ambiguous, RateLimited, Rejected, Unauthorized } from "./adapter.ts"
import { bodyText, json, send } from "./http.ts"

/**
 * Meta's Graph APIs (Threads, Instagram) answer most failures with HTTP 400
 * and an error object, so the status alone says little. Codes from Meta's
 * Graph API error reference: 190 and 102 are an expired or revoked token;
 * 4, 17, 32, 613 and 80002 are rate limits; 1, 2 and is_transient are
 * Meta's own trouble, after which a post may or may not exist.
 */
interface GraphError {
  readonly code?: number
  readonly error_subcode?: number
  readonly type?: string
  readonly message?: string
  readonly error_user_msg?: string
  readonly is_transient?: boolean
}

const RATE_LIMITED = new Set([4, 17, 32, 613, 80002])
const UNAUTHORIZED_SUBCODES = new Set([458, 460, 463, 467])
const HOUR = 60 * 60 * 1000

/** Meta's error text can quote the media URL it fetched; those links must not be stored. */
export const withoutLinks = (text: string) => text.replace(/https?:\/\/\S+/g, "[link]")

export const graphError = (status: number, text: string): Rejected | RateLimited | Unauthorized | Ambiguous => {
  let error: GraphError = {}
  try {
    error = (JSON.parse(text) as { error?: GraphError }).error ?? {}
  } catch {
    // Not Graph's envelope; judged by the status below.
  }
  const message = withoutLinks(error.error_user_msg ?? error.message ?? (text || `Meta error ${status}`))
  const code = error.code ?? 0
  if (code === 190 || code === 102 || status === 401 || (error.type === "OAuthException" && UNAUTHORIZED_SUBCODES.has(error.error_subcode ?? 0))) {
    return new Unauthorized({ message })
  }
  if (RATE_LIMITED.has(code) || status === 429) return new RateLimited({ retryAt: Date.now() + HOUR, message })
  if (status >= 500 || code === 1 || code === 2 || error.is_transient) return new Ambiguous({ message, status })
  return new Rejected({ code: String(error.error_subcode ?? (code || status)), message, status })
}

/** The publishing-limit answer Threads and Instagram share: posts used in the last 24 hours, and the cap. */
export interface PublishingLimit {
  readonly data?: ReadonlyArray<{ readonly quota_usage?: number; readonly config?: { readonly quota_total?: number } }>
}

/** Has the account used its 24-hour quota? The cap is read from the answer, since Meta changes it. */
export const quotaUsedUp = (limit: PublishingLimit) => {
  const usage = limit.data?.[0]
  return usage?.quota_usage !== undefined && usage.config?.quota_total !== undefined && usage.quota_usage >= usage.config.quota_total
}

/** Is this Graph's "the object does not exist" (code 100, subcode 33)? */
export const isGone = (error: unknown) => error instanceof Rejected && error.code === "33"

export const metaFailure = (response: Response) => Effect.flatMap(bodyText(response), (text) => Effect.fail(graphError(response.status, text)))

/** A Graph call with the token as a parameter, as Meta's examples send it; the token never leaves the Worker. */
export const graph = <T>(url: string, init: RequestInit = {}, timeoutMs?: number) =>
  Effect.gen(function* () {
    const response = yield* send(url, init, timeoutMs)
    if (!response.ok) return yield* metaFailure(response)
    return yield* json<T>(response)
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
