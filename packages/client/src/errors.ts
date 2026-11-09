import { Effect, SchemaAST } from "effect"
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
  | { readonly kind: "api"; readonly status: number; readonly tag: string; readonly message: string; readonly problems?: Readonly<Record<string, ReadonlyArray<string>>> | undefined }
  | { readonly kind: "network"; readonly message: string }
  | { readonly kind: "unexpected"; readonly message: string }

/**
 * The status a declared error travels as: each error class in the contract
 * carries it as `httpApiStatus`, and the client decodes a declared error into
 * that class. Undefined for anything else.
 */
const statusOf = (error: unknown): number | undefined => {
  const type = typeof error === "object" && error !== null ? (error.constructor as { readonly ast?: SchemaAST.AST }) : undefined

  return type?.ast ? SchemaAST.resolveAt<number>("httpApiStatus")(type.ast) : undefined
}

const messageOf = (error: unknown) =>
  typeof error === "object" && error !== null && "message" in error && typeof error.message === "string" ? error.message : String(error)

/** Reads a status the contract does not declare from the response itself, keeping the server's message when it sent one. */
const undeclared = (response: HttpClientResponse.HttpClientResponse) =>
  Effect.map(Effect.orElseSucceed(response.text, () => ""), (text): Problem => {
    const body = (() => {
      try {
        return JSON.parse(text) as unknown
      } catch {
        return null
      }
    })()

    const tag = typeof body === "object" && body !== null && "_tag" in body && typeof body._tag === "string" ? body._tag : "HttpError"
    // A plain-text answer is a message; anything else (an HTML error page from in front of the Worker) is not shown.
    const plain = (response.headers["content-type"] ?? "").startsWith("text/plain")
    const message = typeof body === "object" && body !== null && "message" in body && typeof body.message === "string" ? body.message : plain && text ? text : `Request failed (${response.status})`

    return { kind: "api", status: response.status, tag, message }
  })

/** One mapping from a client failure to a Problem, for every presentation. */
export const toProblem = (error: unknown): Effect.Effect<Problem> => {
  const status = statusOf(error)

  if (status !== undefined) {
    const e = error as { readonly _tag: string; readonly message: string; readonly problems?: Readonly<Record<string, ReadonlyArray<string>>> }

    return Effect.succeed({ kind: "api", status, tag: e._tag, message: e.message, problems: e.problems })
  }

  if (HttpClientError.isHttpClientError(error)) {
    const reason = error.reason

    if (reason._tag === "TransportError") return Effect.succeed({ kind: "network", message: reason.description ?? (reason.cause === undefined ? "No answer came back." : messageOf(reason.cause)) })

    // An error status the endpoint does not declare arrives as a decode failure; a 2xx body that does not match stays unexpected.
    if ((reason._tag === "StatusCodeError" || reason._tag === "DecodeError") && reason.response.status >= 400) return undeclared(reason.response)
  }

  return Effect.succeed({ kind: "unexpected", message: messageOf(error) })
}
