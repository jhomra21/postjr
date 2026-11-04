import { backoffMs, LEASE_MS, MAX_ATTEMPTS } from "@j-post/domain/publication"
import type { Adapter, Credentials, PublishError } from "@j-post/providers/adapter"
import { Effect, Result } from "effect"
import { ulid } from "ulid"
import { adapterFor, channelById, type ChannelRow, checkChannel, credentialsOf, markChannel, saveCredentials } from "../channels.ts"
import { batch, first, run, stmt } from "../db.ts"
import { loadImages } from "../media.ts"
import { PUBLICATION_SELECT, type PublicationRow, type Snapshot } from "../posts.ts"
import type { Message } from "./messages.ts"

const REFRESH_MARGIN_MS = 10 * 60 * 1000

interface AttemptRow {
  readonly id: string
  readonly idempotency_key: string
  readonly provider_ref: string | null
  readonly started_at: number
}

const publication = (id: string) => first<PublicationRow>(`${PUBLICATION_SELECT} WHERE p.id = ?1`, id)
const truncate = (s: string) => s.slice(0, 1000)

/** Refreshes credentials that expire soon. A failed refresh marks the channel for reconnecting. */
const freshCredentials = (adapter: Adapter, channel: ChannelRow, force = false) =>
  Effect.gen(function* () {
    const current = yield* credentialsOf(channel)
    const due = channel.access_expires_at !== null && channel.access_expires_at < Date.now() + REFRESH_MARGIN_MS
    if (!adapter.refresh || !(force || due)) return Result.succeed(current)
    const refreshed = yield* Effect.result(adapter.refresh(current))
    if (Result.isSuccess(refreshed)) {
      yield* saveCredentials(channel, refreshed.success)
      return Result.succeed(refreshed.success.data)
    }
    if (refreshed.failure._tag === "Unauthorized") yield* markChannel(channel.id, "needs_reconnect", refreshed.failure.message)
    return Result.fail(refreshed.failure)
  })

/** Moves a publication back to scheduled with backoff, or fails it when attempts run out. */
const retryOrFail = (row: PublicationRow, fromState: string, retryAt: number | null, message: string) => {
  const now = Date.now()
  return row.attempt_count >= MAX_ATTEMPTS
    ? stmt(
        `UPDATE publication SET state = 'failed', claim_token = NULL, lease_until = NULL, error_code = 'attempts_exhausted',
           error_message = ?2, updated_at = ?3 WHERE id = ?1 AND state = ?4`,
        row.id, truncate(`Gave up after ${row.attempt_count} attempts. Last error: ${message}`), now, fromState,
      )
    : stmt(
        `UPDATE publication SET state = 'scheduled', claim_token = NULL, lease_until = NULL, due_at = ?2,
           error_message = ?3, updated_at = ?4 WHERE id = ?1 AND state = ?5`,
        row.id, retryAt ?? now + backoffMs(row.attempt_count, Math.random()), truncate(message), now, fromState,
      )
}

const finishAttempt = (id: string, outcome: string, fields: { status?: number | undefined; code?: string; detail?: string } = {}) =>
  stmt(
    "UPDATE publish_attempt SET finished_at = ?2, outcome = ?3, http_status = ?4, provider_code = ?5, detail = ?6 WHERE id = ?1",
    id, Date.now(), outcome, fields.status ?? null, fields.code ?? null, fields.detail ? truncate(fields.detail) : null,
  )

const failPublication = (row: PublicationRow, code: string, message: string) =>
  stmt(
    "UPDATE publication SET state = 'failed', claim_token = NULL, lease_until = NULL, error_code = ?2, error_message = ?3, updated_at = ?4 WHERE id = ?1 AND state = 'publishing'",
    row.id, code, truncate(message), Date.now(),
  )

const publish = (publicationId: string, claimToken: string) =>
  Effect.gen(function* () {
    const row = yield* publication(publicationId)
    // Duplicate or late delivery: someone else owns this row now.
    if (!row || row.state !== "claimed" || row.claim_token !== claimToken) return
    const now = Date.now()
    const attemptId = ulid()
    const key = ulid()
    // The update runs first; the insert only happens if it moved the row.
    yield* batch([
      stmt(
        "UPDATE publication SET state = 'publishing', attempt_count = attempt_count + 1, lease_until = ?3, updated_at = ?4 WHERE id = ?1 AND claim_token = ?2 AND state = 'claimed'",
        row.id, claimToken, now + LEASE_MS, now,
      ),
      stmt(
        `INSERT INTO publish_attempt (id, publication_id, idempotency_key, started_at)
         SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM publication WHERE id = ?2 AND state = 'publishing' AND claim_token = ?5)`,
        attemptId, row.id, key, now, claimToken,
      ),
    ])
    const owned = yield* first<{ id: string }>("SELECT id FROM publish_attempt WHERE id = ?1", attemptId)
    if (!owned) return
    const current = { ...row, attempt_count: row.attempt_count + 1 }

    const channel = (yield* channelById(row.channel_id))!
    if (channel.status !== "active") {
      yield* batch([finishAttempt(attemptId, "rejected", { code: "channel_needs_reconnect" }), failPublication(current, "channel_needs_reconnect", `${channel.handle} needs reconnecting.`)])
      return
    }
    const adapter = adapterFor(channel.network)
    const snapshot = JSON.parse(row.snapshot_json) as Snapshot
    const images = yield* loadImages(snapshot.images)
    const attemptPublish = (credentials: Credentials) =>
      adapter.publish({
        text: snapshot.text,
        images,
        credentials,
        idempotencyKey: key,
        saveProviderRef: (ref) => Effect.asVoid(run("UPDATE publish_attempt SET provider_ref = ?2 WHERE id = ?1", attemptId, ref)),
      })

    const credentials = yield* freshCredentials(adapter, channel)
    if (Result.isFailure(credentials)) {
      // Nothing reached the provider, so a failed refresh is never ambiguous.
      const e = credentials.failure
      yield* batch(
        e._tag === "Unauthorized"
          ? [finishAttempt(attemptId, "rejected", { code: "unauthorized", detail: e.message }), failPublication(current, "unauthorized", e.message)]
          : [finishAttempt(attemptId, "retryable", { code: "refresh_failed", detail: e.message }), retryOrFail(current, "publishing", null, e.message)],
      )
      return
    }
    let result: Result.Result<{ externalId: string; url: string }, PublishError> = yield* Effect.result(attemptPublish(credentials.success))
    // An expired token means nothing was published: refresh once and try again.
    if (Result.isFailure(result) && result.failure._tag === "Unauthorized" && adapter.refresh) {
      const retried = yield* freshCredentials(adapter, (yield* channelById(row.channel_id))!, true)
      if (Result.isSuccess(retried)) result = yield* Effect.result(attemptPublish(retried.success))
    }

    if (Result.isSuccess(result)) {
      const { externalId, url } = result.success
      yield* batch([
        finishAttempt(attemptId, "published"),
        stmt(
          `UPDATE publication SET state = 'published', claim_token = NULL, lease_until = NULL, external_id = ?2, external_url = ?3,
             error_code = NULL, error_message = NULL, updated_at = ?4 WHERE id = ?1 AND state = 'publishing'`,
          row.id, externalId, url, Date.now(),
        ),
      ])
      return
    }
    const e = result.failure
    switch (e._tag) {
      case "Rejected":
        yield* batch([finishAttempt(attemptId, "rejected", { status: e.status, code: e.code, detail: e.message }), failPublication(current, e.code, e.message)])
        return
      case "Unauthorized":
        yield* batch([finishAttempt(attemptId, "rejected", { status: 401, code: "unauthorized", detail: e.message }), failPublication(current, "unauthorized", e.message)])
        yield* markChannel(channel.id, "needs_reconnect", e.message)
        return
      case "RateLimited":
        yield* batch([finishAttempt(attemptId, "retryable", { status: 429, code: "rate_limited", detail: e.message }), retryOrFail(current, "publishing", e.retryAt, e.message)])
        return
      case "Ambiguous":
        yield* batch([
          finishAttempt(attemptId, "ambiguous", { status: e.status, detail: e.message }),
          stmt(
            "UPDATE publication SET state = 'unconfirmed', claim_token = NULL, lease_until = NULL, error_message = ?2, updated_at = ?3 WHERE id = ?1 AND state = 'publishing'",
            row.id, truncate(e.message), Date.now(),
          ),
        ])
        yield* reconcile(row.id)
        return
    }
  })

/**
 * Settles an unconfirmed publication by asking the provider. Found means
 * published; proven absent means a new attempt; anything else waits for the
 * owner. Never retries without proof that the post does not exist.
 */
export const reconcile = (publicationId: string) =>
  Effect.gen(function* () {
    const row = yield* publication(publicationId)
    if (!row || row.state !== "unconfirmed") return
    const attempt = yield* first<AttemptRow>(
      "SELECT id, idempotency_key, provider_ref, started_at FROM publish_attempt WHERE publication_id = ?1 ORDER BY started_at DESC LIMIT 1",
      row.id,
    )
    const channel = (yield* channelById(row.channel_id))!
    const adapter = adapterFor(channel.network)
    const credentials = yield* freshCredentials(adapter, channel)
    if (!attempt || Result.isFailure(credentials)) return
    const snapshot = JSON.parse(row.snapshot_json) as Snapshot
    const outcome = yield* adapter.reconcile({
      text: snapshot.text,
      credentials: credentials.success,
      idempotencyKey: attempt.idempotency_key,
      providerRef: attempt.provider_ref,
      startedAt: attempt.started_at,
      now: Date.now(),
    })
    switch (outcome._tag) {
      case "Found":
        yield* batch([
          finishAttempt(attempt.id, "reconciled"),
          stmt(
            `UPDATE publication SET state = 'published', external_id = ?2, external_url = ?3, error_code = NULL, error_message = NULL, updated_at = ?4
             WHERE id = ?1 AND state = 'unconfirmed'`,
            row.id, outcome.published.externalId, outcome.published.url, Date.now(),
          ),
        ])
        return
      case "Absent":
        yield* batch([retryOrFail(row, "unconfirmed", null, "The provider has no record of the post; trying again.")])
        return
      case "Unknown":
        yield* run("UPDATE publication SET error_message = ?2, updated_at = ?3 WHERE id = ?1 AND state = 'unconfirmed'", row.id, truncate(`Needs review: ${outcome.reason}`), Date.now())
        return
    }
  })

const refresh = (channelId: string) =>
  Effect.gen(function* () {
    const channel = yield* channelById(channelId)
    if (channel?.status === "active") yield* freshCredentials(adapterFor(channel.network), channel, true)
  })

const health = (channelId: string) =>
  Effect.gen(function* () {
    const channel = yield* channelById(channelId)
    if (channel?.status === "active") yield* checkChannel(channel)
  })

export const consume = (message: Message) => {
  switch (message.kind) {
    case "publish":
      return publish(message.publicationId, message.claimToken)
    case "reconcile":
      return reconcile(message.publicationId)
    case "refresh":
      return refresh(message.channelId)
    case "health":
      return health(message.channelId)
  }
}
