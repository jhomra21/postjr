import { Effect } from "effect"
import { Ambiguous, RateLimited, Rejected, Unauthorized } from "./adapter.ts"

const DEFAULT_TIMEOUT_MS = 20_000

/**
 * fetch with a timeout. A thrown fetch (timeout, reset, DNS) is Ambiguous: the
 * provider may have received the request, so only reconciliation can tell.
 */
export const send = (url: string, init: RequestInit, timeoutMs = DEFAULT_TIMEOUT_MS): Effect.Effect<Response, Ambiguous> =>
  Effect.tryPromise({
    try: (signal) => fetch(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) }),
    catch: (cause) => new Ambiguous({ message: `Request to ${new URL(url).host} failed: ${String(cause)}` }),
  })

const bodyText = (response: Response) =>
  Effect.promise(() => response.text().then((t) => t.slice(0, 1000), () => ""))

/** Parses a JSON body; an unreadable success body is Ambiguous because the provider did act. */
export const json = <T>(response: Response): Effect.Effect<T, Ambiguous> =>
  Effect.tryPromise({
    try: () => response.json() as Promise<T>,
    catch: () => new Ambiguous({ message: `Unreadable response from provider (${response.status})`, status: response.status }),
  })

/**
 * Maps a non-2xx response to the publish error taxonomy. `retryAt` reads the
 * provider's rate-limit reset header, which differs per network.
 */
export const failure = (
  response: Response,
  retryAt: (response: Response) => number | null,
): Effect.Effect<never, Rejected | RateLimited | Unauthorized | Ambiguous> =>
  Effect.flatMap(bodyText(response), (text) => Effect.fail(classify(response, text, retryAt)))

const classify = (response: Response, text: string, retryAt: (response: Response) => number | null): Rejected | RateLimited | Unauthorized | Ambiguous => {
  const status = response.status
  if (status === 429) return new RateLimited({ retryAt: retryAt(response), message: text || "Rate limited" })
  if (status === 401) return new Unauthorized({ message: text || "Unauthorized" })
  if (status >= 500) return new Ambiguous({ message: text || `Provider error ${status}`, status })
  return new Rejected({ code: errorCode(text) ?? String(status), message: errorMessage(text) ?? `Rejected (${status})`, status })
}

const parse = (text: string): Record<string, unknown> | null => {
  try {
    const value = JSON.parse(text)
    return value && typeof value === "object" ? value : null
  } catch {
    return null
  }
}

const errorCode = (text: string) => {
  const v = parse(text)?.error
  return typeof v === "string" ? v : undefined
}

const errorMessage = (text: string) => {
  const body = parse(text)
  const v = body?.message ?? body?.error_description ?? body?.error
  return typeof v === "string" ? v : text || undefined
}
