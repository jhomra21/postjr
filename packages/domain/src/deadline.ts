import type { PublicationState } from "./publication.ts"

/**
 * When a publication next needs the workspace's alarm: the one rule. The alarm, the daily re-arm and an announcement
 * all read the deadlines of publications (apps/worker/src/publisher/due.ts builds the SQL for the same four kinds from
 * these constants), of feeds and of webhook deliveries; a new kind of deadline is added there and here, nowhere else.
 */

/** A check or look this overdue lost its queue message; the sweep sends it again. */
export const CHECK_GRACE_MS = 60_000

/**
 * A deletion still pending after this long lost its message or ran out of busy-channel retries (2.5 minutes in all).
 * It fails so the owner can retry.
 */
export const DELETION_GRACE_MS = 10 * 60_000

/** The columns a publication's next deadline is read from. */
export interface DeadlineRow {
  readonly state: PublicationState
  readonly due_at: number
  readonly lease_until: number | null
  readonly next_check_at: number | null
  readonly deletion: string | null
  readonly deletion_requested_at: number | null
  /** 1 while the copy waits for its post's approval. */
  readonly held: number
}

/** The earliest of the times that are set, or null when none is. */
export const earliest = (times: ReadonlyArray<number | null | undefined>): number | null => {
  const set = times.filter((t): t is number => t !== null && t !== undefined)

  return set.length === 0 ? null : Math.min(...set)
}

/** One publication's next deadline: its due time while scheduled and not held, its lease while claimed or publishing, its next look while parked, its deletion's give-up time. */
export const deadlineOf = (row: DeadlineRow): number | null =>
  earliest([
    row.state === "scheduled" && row.held === 0 ? row.due_at : null,
    row.state === "claimed" || row.state === "publishing" ? row.lease_until : null,
    (row.state === "processing" || row.state === "unconfirmed") && row.next_check_at !== null ? row.next_check_at + CHECK_GRACE_MS : null,
    row.deletion === "pending" && row.deletion_requested_at !== null ? row.deletion_requested_at + DELETION_GRACE_MS : null,
  ])
