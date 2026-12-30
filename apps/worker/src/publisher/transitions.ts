import { ANALYTICS } from "@postjr/domain/networks"
import { type PublicationEvent, PublicationEvents } from "@postjr/domain/publication"
import { stmt } from "../db.ts"

/**
 * The one place a publication's state is written by the publisher. Every move names an event from PublicationEvents, so
 * the states it may leave and the state it enters come from that table, and each write also names what it holds: the claim
 * (until the attempt starts) or the attempt (from then on). A message that was cut off, or delivered twice, finds its row
 * moved on and changes nothing.
 *
 * A row holds a claim token only while claimed and a lease only while claimed or publishing, so a move clears what its new
 * state does not hold; the table's CHECKs (migration 0042) refuse a row that disagrees.
 */
export type Fence = { readonly claim: string } | { readonly attempt: string; readonly check?: number; readonly settled?: number | undefined }

/** The start of an UPDATE for `event` and the predicate on the states it may leave, for a write that is not fenced on one row (the sweeps). */
export const transition = (event: PublicationEvent) => {
  const { from, to } = PublicationEvents[event]
  const clears = [...(to === "claimed" ? [] : ["claim_token = NULL"]), ...(to === "claimed" || to === "publishing" ? [] : ["lease_until = NULL"])]

  return {
    set: [`UPDATE publication SET state = '${to}'`, ...clears].join(", "),
    // SQLite matches a partial index on `state = '…'` only to the same words, not to an IN list of one.
    from: from.length === 1 ? `state = '${from[0]}'` : `state IN (${from.map((s) => `'${s}'`).join(", ")})`,
  }
}

/**
 * What a copy that becomes published also gets, in the same statement: the time it went out (?3) and, on a network PostJr
 * reads, the time of its first read of its numbers (ANALYTICS). A network that is not listed gets no read.
 */
export const PUBLISHED = `published_at = ?3, metrics_step = 0, metrics_due_at = (SELECT CASE network ${Object.entries(ANALYTICS).map(([network, a]) => `WHEN '${network}' THEN ?3 + ${a.reads[0]}`).join(" ")} END FROM channel WHERE id = publication.channel_id)`

/**
 * Moves one publication. `assignments` and `params` are the event's own columns; their placeholders start at ?4, after the
 * id (?1), the fence (?2) and the time (?3). The change count is 1 only for the message that holds the fence. A fence may also
 * name the check it answers, which a duplicate or late check message does not hold.
 */
export const move = (event: PublicationEvent, id: string, fence: Fence, assignments: string, ...params: ReadonlyArray<unknown>) => {
  const { set, from } = transition(event)
  const published = PublicationEvents[event].to === "published" ? `, ${PUBLISHED}` : ""
  const check = "check" in fence && fence.check !== undefined ? ` AND check_count = ${Math.trunc(fence.check)}` : ""
  // A look at an unconfirmed copy only counts at the row's own deadline.
  const settled = "settled" in fence && fence.settled !== undefined ? ` AND next_check_at <= ${Math.trunc(fence.settled)}` : ""

  return stmt(
    `${set}, updated_at = ?3${published}${assignments ? `, ${assignments}` : ""} WHERE id = ?1 AND ${from} AND ${"claim" in fence ? "claim_token" : "attempt_id"} = ?2${check}${settled}`,
    id, "claim" in fence ? fence.claim : fence.attempt, Date.now(), ...params,
  )
}
