/**
 * A scheduled copy whose post needs approval and has none is held: it is never
 * claimed and has no deadline, so neither the alarm nor the cron wakes for it.
 * Approving (or turning the gate off) announces the post's copies, which arms
 * their deadlines again. Written for queries that read `publication` unaliased.
 *
 * A post with the gate on and no review shared yet (state `none`) is held too: the owner asked for approval, and publishing
 * what they wanted approved is worse than waiting. The review panel says "Not shared" and "Awaiting approval", and sharing a
 * link or turning the gate off moves it.
 */
export const HELD_SQL = "EXISTS (SELECT 1 FROM post WHERE post.id = publication.post_id AND post.needs_approval = 1 AND post.review_state != 'approved')"

/** A copy nothing is being sent for: waiting, or claimed with no attempt begun. A cancel takes both, because a claim whose message was lost goes back to scheduled. */
export const NOT_STARTED_SQL = "state IN ('scheduled', 'claimed')"

/** The start of an UPDATE that cancels copies that are NOT_STARTED_SQL: a claim it takes back leaves its message nothing to act on. */
export const CANCEL_SQL = "UPDATE publication SET state = 'cancelled', claim_token = NULL, lease_until = NULL"

/** The publication_workspace_state index's own predicate: SQLite uses a partial index only for a query that repeats it. */
export const BY_STATE_SQL = "state NOT IN ('claimed', 'publishing', 'published')"

/** The publication_live index's own predicate, for the same reason: it holds a post's copies that are waiting or on their way, at most one per account. */
export const LIVE_SQL = "state IN ('scheduled','claimed','publishing','processing','unconfirmed')"
