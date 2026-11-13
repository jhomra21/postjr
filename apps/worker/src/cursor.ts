import { BadRequest, NEXT_CURSOR } from "@postjr/domain/api"
import { Effect } from "effect"
import { HttpEffect, HttpServerResponse } from "effect/http"
import { base64url, fromBase64url } from "./crypto.ts"

/** Where a page ended: the last row's sort time and id. Opaque to clients. */
interface Cursor {
  readonly time: number
  readonly id: string
}

const encodeCursor = (c: Cursor) => base64url(new TextEncoder().encode(`${c.time}:${c.id}`))

export const decodeCursor = (cursor: string | undefined): Effect.Effect<Cursor | undefined, BadRequest> => {
  if (cursor === undefined) return Effect.undefined

  const text = Effect.try(() => new TextDecoder().decode(fromBase64url(cursor))).pipe(Effect.orElseSucceed(() => ""))

  return Effect.flatMap(text, (decoded) => {
    const match = /^(\d{1,16}):([0-9A-Za-z]{1,40})$/.exec(decoded)

    return match ? Effect.succeed({ time: Number(match[1]), id: match[2]! }) : Effect.fail(new BadRequest({ message: "The cursor is not one this list gave out." }))
  })
}

/**
 * Cuts a page read with one row more than `limit`: the extra row only shows
 * that more follows. The response then names where to resume.
 */
export const pageOf = <T extends { readonly id: string }>(rows: ReadonlyArray<T>, limit: number, timeOf: (row: T) => number) => {
  const page = rows.slice(0, limit)
  const last = page.at(-1)

  return {
    page,
    announce: rows.length > limit && last
      ? HttpEffect.appendPreResponseHandler((_request, response) => Effect.succeed(HttpServerResponse.setHeader(response, NEXT_CURSOR, encodeCursor({ time: timeOf(last), id: last.id }))))
      : Effect.void,
  }
}
