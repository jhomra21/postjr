import { CHANNEL_LEASE_MS } from "@postjr/domain/publication"
import { Data, Effect } from "effect"
import { ulid } from "ulid"
import { all, run } from "../db.ts"
import { env } from "../env.ts"
import { testTimings } from "../test-timings.ts"

export class ChannelBusy extends Data.TaggedError("ChannelBusy")<{ readonly channelId: string }> {}

/** Production always uses CHANNEL_LEASE_MS and reads nothing else; only an instance wired to the fake network can shorten it, for the channel's workspace or all of them. */
const leaseMs = (channelId: string) =>
  env.FAKE_PROVIDER_URL
    ? Effect.gen(function* () {
        const [owner] = yield* all<{ workspace_id: string }>("SELECT workspace_id FROM channel WHERE id = ?1", channelId)
        const timings = yield* testTimings(owner?.workspace_id)

        return timings.channelLeaseMs ?? (env.FAKE_CHANNEL_LEASE_MS ? Number(env.FAKE_CHANNEL_LEASE_MS) : CHANNEL_LEASE_MS)
      })
    : Effect.succeed(CHANNEL_LEASE_MS)

/**
 * Runs `use` while holding the channel's lease, a row lock in D1 that works
 * across isolates. Channels publish concurrently; one channel's provider calls
 * and single-use token refreshes never overlap. The lease is released on
 * success, failure and interruption. A message sent by a sweep names the time the sweep ran (`at`), and a lease
 * that had run out by then is free, as the deadline the sweep judged by is held against the same time (see `reconcile`).
 */
export const withChannelLease = <A, E, R>(channelId: string, use: (token: string) => Effect.Effect<A, E, R>, at = 0) =>
  Effect.acquireUseRelease(
    Effect.gen(function* () {
      const token = ulid()
      const now = Math.max(Date.now(), at)
      const lease = yield* leaseMs(channelId)

      const changed = yield* run(
        "UPDATE channel SET lock_token = ?2, lock_until = ?3 WHERE id = ?1 AND (lock_until IS NULL OR lock_until < ?4)",
        channelId, token, now + lease, now,
      )

      if (changed === 0) return yield* new ChannelBusy({ channelId })

      return token
    }),
    use,
    (token) => Effect.asVoid(run("UPDATE channel SET lock_token = NULL, lock_until = NULL WHERE id = ?1 AND lock_token = ?2", channelId, token)),
  )
