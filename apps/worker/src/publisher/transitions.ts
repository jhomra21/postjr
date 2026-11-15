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
    from: `state IN (${from.map((s) => `'${s}'`).join(", ")})`,
  }
}

/**
 * Moves one publication. `assignments` and `params` are the event's own columns; their placeholders start at ?4, after the
 * id (?1), the fence (?2) and the time (?3). The change count is 1 only for the message that holds the fence. A fence may also
 * name the check it answers, which a duplicate or late check message does not hold.
 */
export const move = (event: PublicationEvent, id: string, fence: Fence, assignments: string, ...params: ReadonlyArray<unknown>) => {
  const { set, from } = transition(event)
  const check = "check" in fence && fence.check !== undefined ? ` AND check_count = ${Math.trunc(fence.check)}` : ""
  // A look at an unconfirmed copy only counts at the row's own deadline.
  const settled = "settled" in fence && fence.settled !== undefined ? ` AND next_check_at <= ${Math.trunc(fence.settled)}` : ""

  return stmt(
    `${set}, updated_at = ?3${assignments ? `, ${assignments}` : ""} WHERE id = ?1 AND ${from} AND ${"claim" in fence ? "claim_token" : "attempt_id"} = ?2${check}${settled}`,
    id, "claim" in fence ? fence.claim : fence.attempt, Date.now(), ...params,
  )
}
