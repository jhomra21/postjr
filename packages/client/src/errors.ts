import { Effect, Option, Predicate, Schema, SchemaAST } from "effect"
import { HttpClientError, type HttpClientResponse } from "effect/http"

/**
 * What a presentation needs from a failed call. `api`: the server answered
 * with an error (its status, tag and message, and Invalid's problems).
 * `network`: no answer came back. The server may still have acted (a dropped
 * connection, or an in-process handler that failed after writing), so resend
 * only calls that are idempotent or carry their own `id`.
 * `unexpected`: anything else, such as a body that does not match the contract.
 */
export type Problem =
  | {
    readonly kind: "api"
    readonly status: number
    readonly tag: string
    readonly message: string
    readonly problems?: Readonly<Record<string, ReadonlyArray<string>>> | undefined
    /** On a 429: seconds to wait before the next call. */
    readonly retryAfter?: number | undefined
  }
  | { readonly kind: "network"; readonly message: string }
  | { readonly kind: "unexpected"; readonly message: string }

/** What every error class in the contract carries: its tag and message, and Invalid's problems. */
const Declared = Schema.Struct({
  _tag: Schema.String,
  message: Schema.String,
  problems: Schema.optional(Schema.Record(Schema.String, Schema.Array(Schema.String))),
  retryAfter: Schema.optional(Schema.Finite),
})

const isDeclared = Schema.is(Declared)

/**
 * The status a declared error travels as: each error class in the contract
 * carries it as `httpApiStatus`, and the client decodes a declared error into
 * that class, whose constructor is the schema. Undefined for anything else.
 */
const statusOf = (cause: unknown): number | undefined => {
  const type = Predicate.isObject(cause) ? cause.constructor : undefined

  return Schema.isSchema(type) ? SchemaAST.resolveAt<number>("httpApiStatus")(type.ast) : undefined
}

const messageOf = (cause: unknown) => (Predicate.hasProperty(cause, "message") && Predicate.isString(cause.message) ? cause.message : String(cause))

/** An error body's tag and message, when the text is JSON that carries them. */
const errorBody = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ _tag: Schema.optional(Schema.String), message: Schema.optional(Schema.String) })))

/** Reads a status the contract does not declare from the response itself, keeping the server's message when it sent one. */
const undeclared = (response: HttpClientResponse.HttpClientResponse) =>
  Effect.map(Effect.orElseSucceed(response.text, () => ""), (text): Problem => {
    const body = Option.getOrUndefined(errorBody(text))
    // A plain-text answer is a message; anything else (an HTML error page from in front of the Worker) is not shown.
    const plain = (response.headers["content-type"] ?? "").startsWith("text/plain")
    const message = body?.message ?? (plain && text ? text : `Request failed (${response.status})`)

    return { kind: "api", status: response.status, tag: body?._tag ?? "HttpError", message }
  })

/** One mapping from a client failure to a Problem, for every presentation. */
export const toProblem = (cause: unknown): Effect.Effect<Problem> => {
  const status = statusOf(cause)

  if (status !== undefined && isDeclared(cause)) return Effect.succeed({ kind: "api", status, tag: cause._tag, message: cause.message, problems: cause.problems, retryAfter: cause.retryAfter })

  if (HttpClientError.isHttpClientError(cause)) {
    const reason = cause.reason

    if (Predicate.isTagged(reason, "TransportError")) {
      return Effect.succeed({ kind: "network", message: reason.description ?? (reason.cause === undefined ? "No answer came back." : messageOf(reason.cause)) })
    }

    // An error status the endpoint does not declare arrives as a decode failure; a 2xx body that does not match stays unexpected.
    if ((Predicate.isTagged(reason, "StatusCodeError") || Predicate.isTagged(reason, "DecodeError")) && reason.response.status >= 400) return undeclared(reason.response)
  }

  return Effect.succeed({ kind: "unexpected", message: messageOf(cause) })
}
