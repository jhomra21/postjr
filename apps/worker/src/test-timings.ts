import { Effect, Schema } from "effect"
import { env } from "./env.ts"

/**
 * Local end-to-end runs only: the waits a spec sets for its own workspace, so it never starts a Worker just to change one. They are
 * kept in the workspace's Durable Object and read first where each wait is used; with none set, the FAKE_* settings and the
 * production values apply as before. Every entry point is behind FAKE_PROVIDER_URL, which a deploy refuses (prod-guard.spec.ts).
 */
export const TestTimings = Schema.Struct({
  /** How long a call to a network may take before PostJr gives up on its answer. */
  providerTimeoutMs: Schema.optional(Schema.Finite),
  /** How long after an answer was lost the first look waits, and the gap between looks. */
  reconcileMs: Schema.optional(Schema.Finite),
  /** How long an unconfirmed copy is looked at before it ends as failed. */
  unconfirmedPatienceMs: Schema.optional(Schema.Finite),
  /** The first wait after the workspace's alarm fails. */
  alarmRetryMs: Schema.optional(Schema.Finite),
  /** How long a channel's lease lasts: what a killed instance leaves behind. */
  channelLeaseMs: Schema.optional(Schema.Finite),
  /** How long an upload link works. */
  uploadLinkTtlMs: Schema.optional(Schema.Finite),
})

export type TestTimings = typeof TestTimings.Type

/** The workspace's timings, or none when this is not a local end-to-end run or no workspace is named (the daily run covers all of them). */
export const testTimings = (workspaceId: string | undefined): Effect.Effect<TestTimings> =>
  env.FAKE_PROVIDER_URL && workspaceId ? Effect.promise(() => env.EVENTS.getByName(workspaceId).testTimings()) : Effect.succeed({})
