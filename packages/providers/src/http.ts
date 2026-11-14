import { Effect, Predicate, Schema } from "effect"
import { Ambiguous, RateLimited, Rejected, Unauthorized } from "./adapter.ts"

const DEFAULT_TIMEOUT_MS = 20_000

/** A video upload may take most of the publisher's 60 s budget for one provider call. */
export const UPLOAD_TIMEOUT_MS = 55_000

/** How long to wait before retrying when the invocation ran out of subrequests. */
const SUBREQUEST_RETRY_MS = 60_000

/**
 * fetch with a timeout. A thrown fetch (timeout, reset, DNS) is Ambiguous: the
 * provider may have received the request, so only reconciliation can tell.
 * The one exception is the Workers subrequest limit: that request never left
 * the Worker, so it is retried later like a rate limit.
 */
export const send = (url: string, init: RequestInit, timeoutMs = DEFAULT_TIMEOUT_MS): Effect.Effect<Response, Ambiguous | RateLimited> =>
  Effect.tryPromise({
    try: (signal) => fetch(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) }),
    catch: (cause) =>
      String(cause).includes("Too many subrequests")
        ? new RateLimited({ retryAt: Date.now() + SUBREQUEST_RETRY_MS, message: "This run used its subrequest budget; trying again shortly." })
        : new Ambiguous({ message: `Request to ${new URL(url).host} failed: ${String(cause)}` }),
  })

/** When a `Retry-After` header says to try again: it is seconds from now or an HTTP date; null when absent or unreadable. */
export const retryAfterAt = (header: string | null, now = Date.now()): number | null => {
  if (header === null || header.trim() === "") return null
  const at = /^\d+$/.test(header.trim()) ? now + Number(header) * 1000 : Date.parse(header)

  return Number.isFinite(at) ? Math.max(at, now) : null
}

export const bodyText = (response: Response) =>
  Effect.promise(() => response.text().then((t) => t.slice(0, 1000), () => ""))

/**
 * Reads a JSON body through the schema of the answer the network documents
 * for the endpoint (the e2e fakes answer the same shapes). A body that is not
 * JSON, or does not fit the schema (a null where a session belongs), is
 * Ambiguous: the provider did act, so only reconciliation can tell what came of it.
 */
export const decoded = <S extends Schema.Decoder<unknown>>(response: Response, schema: S, text: string): Effect.Effect<S["Type"], Ambiguous> =>
  Schema.decodeEffect(Schema.fromJsonString(schema))(text).pipe(
    Effect.mapError(() => new Ambiguous({ message: `Unreadable response from provider (${response.status})`, status: response.status })),
  )

export const json = <S extends Schema.Decoder<unknown>>(response: Response, schema: S): Effect.Effect<S["Type"], Ambiguous> =>
  Effect.tryPromise({
    try: () => response.text(),
    catch: () => new Ambiguous({ message: `Unreadable response from provider (${response.status})`, status: response.status }),
  }).pipe(Effect.flatMap((text) => decoded(response, schema, text)))

/** A field the network may leave out or send as null. */
export const maybe = <S extends Schema.Top>(schema: S) => Schema.optional(Schema.NullOr(schema))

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

/** A JSON object body, or null for anything else. */
export const parse = (text: string) => {
  try {
    const value: unknown = JSON.parse(text)

    return Predicate.isObject(value) ? value : null
  } catch {
    return null
  }
}

const errorCode = (text: string) => {
  const v = parse(text)?.error

  return Predicate.isString(v) ? v : undefined
}

const errorMessage = (text: string) => {
  const body = parse(text)
  const v = body?.message ?? body?.error_description ?? body?.error

  return Predicate.isString(v) ? v : text || undefined
}

/**
 * Gives a stream a known length, so fetch sends Content-Length instead of
 * chunked encoding. Bytes move by a native pipe and never enter JavaScript.
 */
export const sized = (stream: ReadableStream<Uint8Array>, length: number): ReadableStream<Uint8Array> => {
  const fixed = new FixedLengthStream(length)
  // A failed pipe errors the readable side, which fails the fetch that reads it.
  stream.pipeTo(fixed.writable).catch(() => {})

  return fixed.readable
}

/**
 * A multipart/form-data body with one streamed file, built without FormData:
 * FormData needs a Blob, which would hold the whole file in memory.
 */
export const multipartFile = (
  fields: Readonly<Record<string, string>>,
  file: { readonly field: string; readonly name: string; readonly mime: string; readonly bytes: number; readonly stream: ReadableStream<Uint8Array> },
) => {
  const boundary = `postjr-${crypto.randomUUID()}`
  const utf8 = new TextEncoder()
  const part = (headers: string) => `--${boundary}\r\n${headers}\r\n\r\n`

  const head = utf8.encode(
    Object.entries(fields).map(([name, value]) => `${part(`Content-Disposition: form-data; name="${name}"`)}${value}\r\n`).join("") +
      part(`Content-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r\nContent-Type: ${file.mime}`),
  )

  const tail = utf8.encode(`\r\n--${boundary}--\r\n`)
  const body = new FixedLengthStream(head.length + file.bytes + tail.length)

  const pump = async () => {
    const start = body.writable.getWriter()
    await start.write(head)
    start.releaseLock()
    await file.stream.pipeTo(body.writable, { preventClose: true })
    const end = body.writable.getWriter()
    await end.write(tail)
    await end.close()
  }

  pump().catch((e) => body.writable.abort(e).catch(() => {}))

  return { body: body.readable, contentType: `multipart/form-data; boundary=${boundary}` }
}
