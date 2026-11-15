import { gateGapMs, gateGivenUp, gateReason, hasGate, ownRepliesOnFirst } from "@postjr/domain/networks"
import { backoffMs, LEASE_MS, MAX_ATTEMPTS, MESSAGE_BUDGET_MS, partDelayMs, RATE_LIMIT_PATIENCE_MS } from "@postjr/domain/publication"
import { type Adapter, Ambiguous, type Credentials, type Published, type PublishError, Reconciled, Rejected, type ReplyTo, Step, Unauthorized, type Wait } from "@postjr/providers/adapter"
import { Effect, Match, Result } from "effect"
import { ulid } from "ulid"
import { adapterFor, applyChannelEvent, channelById, type ChannelRow, checkWithFreshCredentials, type Fresh, freshCredentials } from "../channels.ts"
import { all, batch, first, run, stmt } from "../db.ts"
import { env } from "../env.ts"
import { announce, armBefore } from "../events.ts"
import { hasObject, imagesOf, mixedOf, videoOf } from "../media.ts"
import { removeWhenDeleted } from "../post-deletion.ts"
import { PUBLICATION_SELECT, partsOf, type PublicationRow, snapshotOf } from "../publications.ts"
import { sentText } from "../short-links.ts"
import { attempt as attemptWebhook } from "../webhook-delivery.ts"
import { withChannelLease } from "./lease.ts"
import { delaySeconds, MAX_DELAY_SECONDS, type Message } from "./messages.ts"
import { type Fence, move, transition } from "./transitions.ts"
import { lookEveryMs, patienceMs, settleMs } from "./due.ts"

/** One provider interaction (publish or resume) may take this long before it counts as ambiguous. */
const PROVIDER_BUDGET_MS = 60_000

/** Posts on one X account whose looks are due within this window of each other are read in one request, and the answer is reused. It compares due times, not the clock, so the test clock can step through looks. */
const SHARED_LOOK_MS = 60_000

/**
 * A message that found its channel busy retries after 10, 20, 30, 40 and 50
 * seconds, which outlasts a lease left behind by a crashed invocation
 * (CHANNEL_LEASE_MS). After that it gives up and the sweep or maintenance
 * picks the work up again. Matches the consumer's maxRetries of 5.
 */
const MAX_BUSY_ATTEMPTS = 6
const busyDelaySeconds = (attempts: number) => Math.min(60, 10 * attempts)

interface AttemptRow {
  readonly id: string
  readonly idempotency_key: string
  readonly provider_ref: string | null
  readonly started_at: number
}

const publication = (id: string) => first<PublicationRow>(`${PUBLICATION_SELECT} WHERE p.id = ?1`, id)

const latestAttempt = (publicationId: string) =>
  first<AttemptRow>("SELECT id, idempotency_key, provider_ref, started_at FROM publish_attempt WHERE publication_id = ?1 ORDER BY started_at DESC, id DESC LIMIT 1", publicationId)

const truncate = (s: string) => s.slice(0, 1000)

/** The part a row is sending: the first part for a plain post, else the one after those already on the network. */
const partOf = (row: PublicationRow) => {
  const parts = partsOf(snapshotOf(row))

  return { ...parts[row.part]!, number: row.part + 1, total: parts.length }
}

/** A thread's failure names its part, so the owner can tell what was sent from what was not. */
const labeled = (row: PublicationRow, message: string) => {
  const { number, total } = partOf(row)

  return total > 1 ? `Part ${number} of ${total}: ${message}` : message
}

/** What the part being sent answers: the thread's first part and the one before this one, as the network named them. */
const replyToOf = (row: PublicationRow) =>
  row.part === 0
    ? Effect.succeed<ReplyTo | null>(null)
    : Effect.flatMap(
        all<{ idx: number; external_id: string }>("SELECT idx, external_id FROM publication_part WHERE publication_id = ?1 AND idx IN (0, ?2)", row.id, row.part - 1),
        (rows) => {
          const root = rows.find((r) => r.idx === 0)
          const parent = rows.find((r) => r.idx === row.part - 1)

          // Posting without the part it answers would break the thread, so a missing record stops here.
          return root && parent ? Effect.succeed<ReplyTo | null>({ rootId: root.external_id, parentId: parent.external_id }) : Effect.die(new Error(`Part ${row.part} of publication ${row.id} has no record to reply to`))
        },
      )

/** Bounds one provider interaction; a hung provider becomes Ambiguous and goes through reconciliation. */
const bounded = <A>(effect: Effect.Effect<A, PublishError>) =>
  Effect.timeoutOrElse(effect, {
    duration: PROVIDER_BUDGET_MS,
    orElse: () => Effect.fail(new Ambiguous({ message: `The provider did not answer within ${PROVIDER_BUDGET_MS / 1000} seconds.` })),
  })

/**
 * Runs one provider call. An expired token means the provider did nothing, so
 * on Unauthorized the credentials are refreshed once and the call repeated.
 * The version is that of the credentials the answer came from, which a verdict
 * on the channel must name.
 */
const withTokenRetry = <A>(adapter: Adapter, channelId: string, lease: string, fresh: Fresh, call: (c: Credentials) => Effect.Effect<A, PublishError>) =>
  Effect.gen(function* () {
    const result = yield* Effect.result(call(fresh.credentials))

    if (Result.isSuccess(result) || !(result.failure instanceof Unauthorized) || !adapter.refresh) return { result, version: fresh.version }
    const retried = yield* freshCredentials(adapter, (yield* channelById(channelId))!, lease, true)

    return Result.isSuccess(retried)
      ? { result: yield* Effect.result(call(retried.success.credentials)), version: retried.success.version }
      : { result, version: fresh.version }
  })

/**
 * Back to scheduled for another try, or failed when the budget is spent. A rate limit is the network asking for time, so it
 * does not spend the attempts (MAX_ATTEMPTS); its waits together stop at RATE_LIMIT_PATIENCE_MS instead.
 */
const retryOrFail = (row: PublicationRow, attemptId: string, retryAt: number | null, message: string, rateLimited = false, lookedAt?: number) => {
  const fence = { attempt: attemptId, settled: lookedAt }
  const now = Date.now()
  const at = retryAt ?? now + backoffMs(row.attempt_count, Math.random())
  const waited = row.rate_limit_wait_ms + (rateLimited ? Math.max(0, at - now) : 0)
  const spent = row.attempt_count - row.rate_limit_attempts

  if (rateLimited ? waited > RATE_LIMIT_PATIENCE_MS : spent >= MAX_ATTEMPTS) {
    return move(
      "fail", row.id, fence, "error_code = ?4, content_rejected = 0, error_message = ?5",
      rateLimited ? "rate_limit_exhausted" : "attempts_exhausted",
      truncate(
        rateLimited
          ? `Gave up: the network's rate limit would keep this waiting more than ${RATE_LIMIT_PATIENCE_MS / 3_600_000} hours. Last error: ${message}`
          : `Gave up after ${spent} attempts. Last error: ${message}`,
      ),
    )
  }

  return move(
    "reschedule", row.id, fence, "due_at = ?4, error_message = ?5, rate_limit_attempts = ?6, rate_limit_wait_ms = ?7",
    at, truncate(message), row.rate_limit_attempts + (rateLimited ? 1 : 0), waited,
  )
}

const finishAttempt = (id: string, outcome: string, fields: { status?: number | undefined; code?: string; detail?: string } = {}) =>
  stmt(
    "UPDATE publish_attempt SET finished_at = ?2, outcome = ?3, http_status = ?4, provider_code = ?5, detail = ?6 WHERE id = ?1",
    id, Date.now(), outcome, fields.status ?? null, fields.code ?? null, fields.detail ? truncate(fields.detail) : null,
  )

/** Request statuses that mean "this request's content is not acceptable". 401 to 403 and 429 are about the account or the rate, 5xx and timeouts about the network. */
const CONTENT_STATUSES = new Set([400, 413, 415, 422])

/** Refusals an adapter makes itself (no HTTP status) about the post's media or settings, and Instagram's spam block (400, but about the account, not the post). */
const CONTENT_CODES = new Set(["media_required", "video_required", "video_too_long", "settings_required", "privacy_not_offered", "processing_failed", "video_failed", "board_not_found"])
const SPAM_CODE = "2207051"

/** Reddit refuses in an HTTP 200 answer, so its refusals carry no status: these codes are about the post's subreddit, flair, title or image, which only an edit changes. */
const REDDIT_CODES = new Set([
  "subreddit_missing", "image_with_body", "SUBREDDIT_NOEXIST", "SUBREDDIT_NOTALLOWED", "NO_SELFS", "NO_LINKS", "NO_IMAGES", "FLAIR_REQUIRED", "BAD_FLAIR", "TITLE_TOO_LONG", "TOO_LONG",
])

/** Would editing the post change this refusal? Retrying it unchanged cannot succeed. */
const rejectsContent = (e: Rejected) => e.code !== SPAM_CODE && (e.status === undefined ? CONTENT_CODES.has(e.code) || REDDIT_CODES.has(e.code) : CONTENT_STATUSES.has(e.status))

const failPublication = (id: string, attemptId: string, code: string, message: string, contentRejected = false) =>
  move("fail", id, { attempt: attemptId }, "error_code = ?4, error_message = ?5, content_rejected = ?6", code, truncate(message), contentRejected ? 1 : 0)

/**
 * The network may have the post and nobody has confirmed it. Nothing looks for it until the settle wait has passed, because a
 * write whose answer was lost can still be committing: "nothing there yet" is not "never posted". The look comes from the row's
 * own deadline (next_check_at); `lookLater` also queues it, so it runs on time.
 */
const toUnconfirmed = (id: string, attemptId: string, message: string) => {
  const now = Date.now()

  return move("unconfirm", id, { attempt: attemptId }, "error_message = ?4, next_check_at = ?5, unconfirmed_since = ?3", truncate(message), now + settleMs())
}

/**
 * Queues the look at an unconfirmed copy for when it is due; the sweep sends it again if this message is lost, and for waits longer
 * than a queue delay. The last look is at the copy's expiry (`ms` is 0 then): the sweep ends the copy, so no more looks are queued.
 */
const lookLater = (row: PublicationRow, attemptId: string, ms: number) =>
  ms <= 0 || ms > MAX_DELAY_SECONDS * 1000
    ? Effect.void
    : Effect.promise(() => env.PUBLISH_QUEUE.send({ kind: "reconcile", channelId: row.channel_id, publicationId: row.id, attemptId }, { delaySeconds: delaySeconds(ms) }))

/**
 * The provider will finish later. Park the row in `processing`, free the
 * worker, and send a delayed check. The workspace alarm's sweep re-sends the
 * check if this message is lost.
 */
const park = (row: PublicationRow, channelId: string, attemptId: string, w: Wait) =>
  Effect.gen(function* () {
    const now = Date.now()
    const checkCount = row.check_count + 1

    const [moved] = yield* batch([
      move(
        // give_up_at is set by the attempt's first Wait and kept after that, so repeated checks cannot extend it.
        "park", row.id, { attempt: attemptId },
        "next_check_at = ?4, check_count = ?5, give_up_at = CASE WHEN check_count = 0 THEN ?6 ELSE give_up_at END, processing_phase = ?7, error_message = NULL",
        now + w.checkAfterMs, checkCount, w.giveUpAt, w.phase,
      ),
      stmt("UPDATE publish_attempt SET provider_ref = ?2 WHERE id = ?1", attemptId, w.ref),
    ])

    if (moved === 1) {
      yield* Effect.promise(() =>
        env.PUBLISH_QUEUE.send({ kind: "check", channelId, publicationId: row.id, checkCount }, { delaySeconds: delaySeconds(w.checkAfterMs) }),
      )
    }
  })

/**
 * A part is on the network. A plain post, or the last part of a thread, finishes the publication; any other part is
 * recorded and the next one is claimed under a fresh token and queued, so each part is its own message with its own
 * attempts. A lost message is recovered by the lease sweep, which resumes at the first part not recorded.
 */
const landed = (row: PublicationRow, channelId: string, attemptId: string, outcome: "published" | "reconciled", published: Published) =>
  Effect.gen(function* () {
    const { number, total } = partOf(row)
    const now = Date.now()
    const token = ulid()

    const sent = total === 1
      ? []
      : [stmt(
          `INSERT INTO publication_part (publication_id, idx, external_id, external_url, created_at)
           SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM publication WHERE id = ?1 AND attempt_id = ?6 AND ${transition("land").from}) ON CONFLICT DO NOTHING`,
          row.id, row.part, published.externalId, published.url, now, attemptId,
        )]

    const upcoming = partsOf(snapshotOf(row))[number]
    const delayMs = partDelayMs(upcoming?.delayMinutes)
    const gated = hasGate(upcoming)
    const fresh = "attempt_count = 0, rate_limit_attempts = 0, rate_limit_wait_ms = 0, check_count = 0, next_check_at = NULL, give_up_at = NULL, processing_phase = NULL, error_code = NULL, error_message = NULL"

    const next = number < total
      ? delayMs > 0 || gated
        // Back to scheduled at the part's time, so the due sweep and the workspace alarm send it with no message in flight.
        // A part that waits for a count is first looked at one gap after its wait begins (the delay, if it has one).
        ? move("reschedule", row.id, { attempt: attemptId }, `due_at = ?4, gate_checks = 0, gate_since = ?5, ${fresh}`, now + delayMs + (gated ? gateGapMs(0) : 0), gated ? now + delayMs : null)
        // The next part starts with a clean count: attempts are per part.
        : move("advance", row.id, { attempt: attemptId }, `claim_token = ?4, lease_until = ?5, ${fresh}`, token, now + LEASE_MS)
      // A thread's address is its first part's.
      : move(
          "land", row.id, { attempt: attemptId },
          `next_check_at = NULL, external_id = COALESCE((SELECT external_id FROM publication_part WHERE publication_id = ?1 AND idx = 0), ?4),
           external_url = COALESCE((SELECT external_url FROM publication_part WHERE publication_id = ?1 AND idx = 0), ?5),
           inbox = ?6, error_code = NULL, error_message = NULL`,
          published.externalId, published.url, published.inbox ? 1 : 0,
        )

    const changed = yield* batch([finishAttempt(attemptId, outcome), ...sent, next])

    if (number < total && delayMs === 0 && !gated && changed.at(-1) === 1) {
      yield* Effect.promise(() => env.PUBLISH_QUEUE.send({ kind: "publish", channelId, publicationId: row.id, claimToken: token }))
    }
  })

const record = (row: PublicationRow, channel: ChannelRow, version: number, attemptId: string, result: Result.Result<Step, PublishError>): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (Result.isSuccess(result)) {
      const step = result.success

      if (Step.$is("Wait")(step)) return yield* park(row, channel.id, attemptId, step)

      return yield* landed(row, channel.id, attemptId, "published", step.published)
    }

    const say = (message: string) => labeled(row, message)

    yield* Match.value(result.failure).pipe(
      Match.tagsExhaustive({
        Rejected: (e) =>
          batch([
            finishAttempt(attemptId, "rejected", { status: e.status, code: e.code, detail: e.message }),
            // A comment that Instagram refuses ends the thread; the post it answers is out, so the copy stays published.
            row.part > 0 && snapshotOf(row).comments
              ? endThread(row, { attempt: attemptId }, say(e.message))
              : failPublication(row.id, attemptId, e.code, say(e.message), rejectsContent(e)),
          ]),
        Unauthorized: (e) =>
          Effect.andThen(
            batch([finishAttempt(attemptId, "rejected", { status: 401, code: "unauthorized", detail: e.message }), failPublication(row.id, attemptId, "unauthorized", say(e.message))]),
            applyChannelEvent(channel, "auth_failed", e.message, version),
          ),
        RateLimited: (e) => batch([finishAttempt(attemptId, "retryable", { status: 429, code: "rate_limited", detail: e.message }), retryOrFail(row, attemptId, e.retryAt, say(e.message), true)]),
        Ambiguous: (e) => unconfirm(row, attemptId, { status: e.status, detail: e.message }, say(e.message)),
      }),
    )
  })

/** Ends the attempt as ambiguous and parks the copy as unconfirmed; the look comes after the settle wait. */
const unconfirm = (row: PublicationRow, attemptId: string, fields: { status?: number | undefined; code?: string; detail?: string }, message: string) =>
  Effect.gen(function* () {
    const [, moved] = yield* batch([finishAttempt(attemptId, "ambiguous", fields), toUnconfirmed(row.id, attemptId, message)])

    if (moved === 1) yield* lookLater(row, attemptId, settleMs())
  })

/** Nothing reached the provider, so a failed refresh is never ambiguous. */
const refreshFailed = (row: PublicationRow, attemptId: string, e: Unauthorized | { readonly message: string }) =>
  batch(
    e instanceof Unauthorized
      ? [finishAttempt(attemptId, "rejected", { code: "unauthorized", detail: e.message }), failPublication(row.id, attemptId, "unauthorized", labeled(row, e.message))]
      : [finishAttempt(attemptId, "retryable", { code: "refresh_failed", detail: e.message }), retryOrFail(row, attemptId, null, labeled(row, e.message))],
  )

/**
 * The thread ends here with its sent parts on the network: the copy is published, and `note` says why the rest was not sent.
 * A part that cannot go is not the post's failure, since the post itself is out.
 */
const endThread = (row: PublicationRow, fence: Fence, note: string) =>
  move(
    "endThread", row.id, fence,
    `next_check_at = NULL, gate_since = NULL, parts_note = ?4,
       external_id = (SELECT external_id FROM publication_part WHERE publication_id = ?1 AND idx = 0),
       external_url = (SELECT external_url FROM publication_part WHERE publication_id = ?1 AND idx = 0),
       error_code = NULL, error_message = NULL`,
    truncate(note),
  )

/**
 * A part that waits for the first post's likes or replies: reads them once. True means they are there and the part goes now;
 * false means the row went back to scheduled for the next look, or the thread ended (the wait ran out, or the count cannot be read).
 */
const gate = (row: PublicationRow, claimToken: string, lease: string) =>
  Effect.gen(function* () {
    const part = partOf(row)
    const channel = (yield* channelById(row.channel_id))!
    const adapter = adapterFor(channel.network)
    const root = yield* first<{ external_id: string }>("SELECT external_id FROM publication_part WHERE publication_id = ?1 AND idx = 0", row.id)
    const now = Date.now()

    const reached = (counts: { readonly likes: number; readonly replies: number }) =>
      (part.minLikes !== undefined && counts.likes >= part.minLikes) || (part.minReplies !== undefined && counts.replies - ownRepliesOnFirst(channel.network, row.part) >= part.minReplies)

    const read = yield* Effect.gen(function* () {
      if (channel.status !== "active") return { stop: `${channel.handle} needs reconnecting, so PostJr cannot read this post's likes.` }

      if (!(adapter.counts || adapter.countsMany) || !root) return { stop: `${channel.network} does not let PostJr read this post's likes.` }

      // Another post's look on this account read this one a moment ago: use that, read nothing.
      if (row.gate_look_at !== null && Math.abs(row.due_at - row.gate_look_at) < SHARED_LOOK_MS) return { counts: { likes: row.gate_likes ?? 0, replies: row.gate_replies ?? 0 } }
      const credentials = yield* freshCredentials(adapter, channel, lease)

      // A refresh that failed tells nothing about the post: look again later.
      if (Result.isFailure(credentials)) return { counts: null }

      // A network that bills per post read is asked for every post of the account that is waiting and due about now, in one request.
      const watched = adapter.countsMany
        ? yield* all<{ id: string; external_id: string }>(
            `SELECT p.id, t.external_id FROM publication p JOIN publication_part t ON t.publication_id = p.id AND t.idx = 0
             WHERE p.channel_id = ?1 AND p.gate_since IS NOT NULL AND p.state IN ('scheduled', 'claimed') AND p.due_at <= ?2 + ?3
               AND (p.gate_look_at IS NULL OR ABS(p.due_at - p.gate_look_at) >= ?3) ORDER BY p.due_at LIMIT ?4`,
            channel.id, row.due_at, SHARED_LOOK_MS, (adapter.countsManyLimit ?? 100) - 1,
          )
        : []

      const answer = yield* withTokenRetry(adapter, channel.id, lease, credentials.success, (c) =>
        adapter.countsMany
          ? bounded(adapter.countsMany({ credentials: c, externalIds: [...new Set([root.external_id, ...watched.map((w) => w.external_id)])] }))
          : Effect.map(bounded(adapter.counts!({ credentials: c, externalId: root.external_id })), (counts) => new Map([[root.external_id, counts]])),
      )

      if (Result.isSuccess(answer.result)) {
        const found = answer.result.success

        // Every post the request covered keeps what was read, so its own look inside the window reads nothing.
        yield* batch(
          [{ id: row.id, external_id: root.external_id }, ...watched].flatMap((w) => {
            const counts = found.get(w.external_id)

            return counts ? [stmt("UPDATE publication SET gate_likes = ?2, gate_replies = ?3, gate_look_at = ?4 WHERE id = ?1", w.id, counts.likes, counts.replies, row.due_at)] : []
          }),
        )

        return { counts: found.get(root.external_id) ?? null }
      }

      const e = answer.result.failure

      return e instanceof Rejected || e instanceof Unauthorized ? { stop: `PostJr could not read this post's likes: ${e.message}` } : { counts: null }
    })

    if ("counts" in read && read.counts && reached(read.counts)) return true
    const checks = row.gate_checks + 1
    const expired = gateGivenUp(checks)
    const stop = "stop" in read ? read.stop : expired ? gateReason(part) : null

    if (stop !== null) {
      yield* batch([endThread(row, { claim: claimToken }, `Part ${part.number} of ${part.total} was not sent. ${stop}`)])

      return false
    }

    yield* batch([move("release", row.id, { claim: claimToken }, "due_at = ?4, gate_checks = ?5", now + gateGapMs(checks), checks)])

    return false
  })

const publish = (publicationId: string, claimToken: string, lease: string) =>
  Effect.gen(function* () {
    const row = yield* publication(publicationId)

    // Duplicate or late delivery: someone else owns this row now.
    if (!row || row.state !== "claimed" || row.claim_token !== claimToken) return

    // A part that waits for a count is looked at before any attempt starts; a retry of one that already passed does not look again.
    if (row.part > 0 && row.attempt_count === 0 && row.gate_since !== null && hasGate(partOf(row)) && !(yield* gate(row, claimToken, lease))) return
    const now = Date.now()
    const attemptId = ulid()
    const key = ulid()

    // The start drops the claim token and names the attempt, so only the message whose update moved the row can find its own attempt
    // id on it: the insert's change count says whether this message owns the attempt, and a duplicate delivery inserts nothing.
    const [, inserted] = yield* batch([
      move("start", row.id, { claim: claimToken }, "attempt_id = ?4, attempt_count = attempt_count + 1, check_count = 0, lease_until = ?5", attemptId, now + LEASE_MS),
      stmt(
        `INSERT INTO publish_attempt (id, publication_id, idempotency_key, started_at)
         SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM publication WHERE id = ?2 AND state = 'publishing' AND attempt_id = ?1)`,
        attemptId, row.id, key, now,
      ),
    ])

    if (inserted !== 1) return
    yield* announce([row.id])
    const current: PublicationRow = { ...row, state: "publishing", attempt_count: row.attempt_count + 1, check_count: 0 }

    const channel = (yield* channelById(row.channel_id))!

    if (channel.status !== "active") {
      yield* batch([
        finishAttempt(attemptId, "rejected", { code: "channel_needs_reconnect" }),
        failPublication(row.id, attemptId, "channel_needs_reconnect", labeled(row, `${channel.handle} needs reconnecting.`)),
      ])

      return
    }

    const adapter = adapterFor(channel.network)
    const snapshot = snapshotOf(row)
    const part = partOf(row)
    const text = yield* sentText(row, snapshot, part)
    const images = yield* imagesOf(part.images)
    const mixed = part.items ? yield* mixedOf(part.items) : undefined

    if (images === null || mixed === null || (part.video && !(yield* hasObject(part.video.key)))) {
      const message = "An attached file is missing from storage. Attach it again and schedule a new post."
      yield* batch([finishAttempt(attemptId, "rejected", { code: "media_missing" }), failPublication(row.id, attemptId, "media_missing", labeled(row, message), true)])

      return
    }

    const replyTo = yield* replyToOf(row)

    const attemptPublish = (credentials: Credentials) =>
      bounded(
        adapter.publish({
          text,
          replyTo,
          images,
          video: part.video ? videoOf(part.video) : null,
          mixed,
          settings: snapshot.settings ?? {},
          credentials,
          idempotencyKey: key,
          saveProviderRef: (ref) => Effect.asVoid(run("UPDATE publish_attempt SET provider_ref = ?2 WHERE id = ?1", attemptId, ref)),
        }),
      )

    const credentials = yield* freshCredentials(adapter, channel, lease)

    if (Result.isFailure(credentials)) return yield* refreshFailed(current, attemptId, credentials.failure)
    const { result, version } = yield* withTokenRetry(adapter, row.channel_id, lease, credentials.success, attemptPublish)
    yield* record(current, channel, version, attemptId, result)
  })

/**
 * Asks the provider whether parked work finished. The row moves to
 * `publishing` under a lease before `resume`, because resume may make the
 * final, non-idempotent publish call; a crash then goes through the usual
 * lease sweep and reconciliation.
 */
const check = (publicationId: string, checkCount: number, lease: string) =>
  Effect.gen(function* () {
    const row = yield* publication(publicationId)

    if (!row || row.state !== "processing" || row.check_count !== checkCount) return
    const attempt = (yield* latestAttempt(row.id))!
    const channel = (yield* channelById(row.channel_id))!
    const now = Date.now()

    const stop = (code: string, message: string) =>
      // In the media phase nothing is public yet, so stopping is a clean failure.
      row.processing_phase === "post"
        ? unconfirm(row, attempt.id, { code, detail: message }, labeled(row, message))
        : batch([finishAttempt(attempt.id, "rejected", { code, detail: message }), failPublication(row.id, attempt.id, code, labeled(row, message))])

    if (channel.status !== "active") return yield* stop("channel_needs_reconnect", `${channel.handle} was disconnected or needs reconnecting.`)

    if (row.give_up_at !== null && now > row.give_up_at) return yield* stop("processing_timeout", "The network did not finish processing in time.")

    const [taken] = yield* batch([move("resume", row.id, { attempt: attempt.id, check: checkCount }, "lease_until = ?4", now + LEASE_MS)])

    if (taken === 0) return
    const current: PublicationRow = { ...row, state: "publishing" }
    const adapter = adapterFor(channel.network)
    const credentials = yield* freshCredentials(adapter, channel, lease)

    if (Result.isFailure(credentials)) {
      if (row.processing_phase !== "post") return yield* refreshFailed(current, attempt.id, credentials.failure)

      // The network has committed the post; a retry could post it twice and a failure could hide a live post. It waits for a look.
      const message = credentials.failure.message

      return yield* unconfirm(current, attempt.id, { code: "refresh_failed", detail: message }, labeled(row, message))
    }

    if (!adapter.resume || !attempt.provider_ref) return yield* Effect.die(new Error(`${channel.network} parked a publication it cannot resume`))
    const part = partOf(row)
    const text = yield* sentText(row, snapshotOf(row), part)
    const replyTo = yield* replyToOf(row)

    const result = yield* Effect.result(
      bounded(
        adapter.resume({
          text,
          replyTo,
          video: part.video ? videoOf(part.video) : null,
          credentials: credentials.success.credentials,
          idempotencyKey: attempt.idempotency_key,
          checkCount,
          ref: attempt.provider_ref,
        }),
      ),
    )

    yield* record(current, channel, credentials.success.version, attempt.id, result)
  })

/**
 * Settles an unconfirmed publication by asking the provider. Found means
 * published; absent, once the settle wait has passed, means a new attempt; anything
 * else waits for the next look, which the row's own deadline (next_check_at) brings
 * until UNCONFIRMED_PATIENCE_MS has passed. Never retries without proof that the post does not exist,
 * and an absent answer before the settle wait is no proof: the write may still be committing.
 */
const reconcile = (publicationId: string, attemptId: string, sentFor: number, lease: string) =>
  Effect.gen(function* () {
    const row = yield* publication(publicationId)
    const now = Math.max(Date.now(), sentFor)

    // A message for another attempt or part, or one that arrives before the deadline, is not this copy's look; the deadline sends its own.
    if (!row || row.state !== "unconfirmed" || row.attempt_id !== attemptId || row.next_check_at === null || row.next_check_at > now) return
    const attempt = yield* latestAttempt(row.id)

    if (!attempt) return
    const channel = (yield* channelById(row.channel_id))!

    /** The next look is at `at`, and `message`, when there is one, tells the owner why until then. */
    const lookAt = (at: number, message: string | null) =>
      Effect.gen(function* () {
        const [moved] = yield* batch([
          stmt(
            "UPDATE publication SET next_check_at = ?3, error_message = COALESCE(?4, error_message), updated_at = ?5 WHERE id = ?1 AND state = 'unconfirmed' AND attempt_id = ?2",
            row.id, attempt.id, at, message, Date.now(),
          ),
        ])

        if (moved === 1) yield* lookLater(row, attempt.id, at - Date.now())
      })

    // Without working credentials, or with an answer that settles nothing, the owner is told and the look comes again. The last look is at the expiry.
    const waitForOwner = (reason: string) =>
      lookAt(Math.min(Date.now() + lookEveryMs(), row.unconfirmed_since! + patienceMs()), truncate(labeled(row, `Needs review: ${reason}`)))

    if (channel.status !== "active") return yield* waitForOwner(`reconnect ${channel.handle} so PostJr can check whether this was published.`)
    const adapter = adapterFor(channel.network)
    const credentials = yield* freshCredentials(adapter, channel, lease)

    if (Result.isFailure(credentials)) return yield* waitForOwner(credentials.failure.message)
    const part = partOf(row)

    const outcome = yield* adapter.reconcile({
      text: yield* sentText(row, snapshotOf(row), part),
      replyTo: yield* replyToOf(row),
      credentials: credentials.success.credentials,
      idempotencyKey: attempt.idempotency_key,
      providerRef: attempt.provider_ref,
      startedAt: attempt.started_at,
      firstStartedAt: (yield* first<{ at: number }>("SELECT MIN(started_at) AS at FROM publish_attempt WHERE publication_id = ?1", row.id))!.at,
      now: Date.now(),
    })

    yield* Reconciled.$match(outcome, {
      Found: ({ published }) => landed(row, channel.id, attempt.id, "reconciled", published),
      Absent: () =>
        Effect.gen(function* () {
          // A look only runs at the row's own deadline, and the first one is the settle wait, so this absence is proof.
          // Nothing waits on an unconfirmed row, so arm the retry before committing it.
          const retryAt = Date.now() + backoffMs(row.attempt_count, Math.random())
          yield* armBefore(row.workspace_id, retryAt)
          // The write itself needs the deadline to have passed, so a row that moved on since the look read it changes nothing.
          yield* batch([retryOrFail(row, attempt.id, retryAt, "The provider has no record of the post; trying again.", false, now)])
        }),
      Unknown: ({ reason }) => waitForOwner(reason),
    })
  })

/**
 * Deletes a published post from its network. Deleting is idempotent, but a
 * failure of any kind is recorded for the owner to retry rather than retried
 * here, so a network that keeps refusing cannot loop.
 */
const deleteFromNetwork = (publicationId: string, lease: string) =>
  Effect.gen(function* () {
    const row = yield* publication(publicationId)

    if (!row || row.deletion !== "pending") return
    // A thread has a record per sent part, deleted last to first; a plain post has its one id.
    const sent = (yield* all<{ external_id: string }>("SELECT external_id FROM publication_part WHERE publication_id = ?1 ORDER BY idx DESC", row.id)).map((r) => r.external_id)
    const externalIds = sent.length > 0 ? sent : row.external_id ? [row.external_id] : []

    if (externalIds.length === 0) return
    const channel = (yield* channelById(row.channel_id))!

    const finish = (code: string | null, message: string | null) =>
      run(
        "UPDATE publication SET deletion = ?2, error_code = ?3, error_message = ?4, updated_at = ?5 WHERE id = ?1 AND deletion = 'pending'",
        row.id, code === null ? "deleted" : "failed", code, message && truncate(message), Date.now(),
      )

    if (channel.status !== "active") return yield* finish("channel_needs_reconnect", `Reconnect ${channel.handle} to delete this post.`)
    const adapter = adapterFor(channel.network)
    const credentials = yield* freshCredentials(adapter, channel, lease)

    if (Result.isFailure(credentials)) return yield* finish("refresh_failed", credentials.failure.message)

    for (const externalId of externalIds) {
      const { result, version } = yield* withTokenRetry(adapter, channel.id, lease, credentials.success, (c) => bounded(adapter.delete({ credentials: c, externalId })))

      if (Result.isSuccess(result)) continue
      const e = result.failure

      // As with publishing: a token the network refuses even after a refresh needs the owner to reconnect.
      if (e instanceof Unauthorized) yield* applyChannelEvent(channel, "auth_failed", e.message, version)

      // Deleting is idempotent, so the retry starts again from the last part and the ones already gone count as deleted.
      return yield* finish(e instanceof Rejected ? e.code : FAILURE_CODES[e._tag], externalIds.length > 1 ? `Not every part was deleted: ${e.message}` : e.message)
    }

    yield* finish(null, null)
    yield* removeWhenDeleted(row.workspace_id, [row.post_id])
  })

const FAILURE_CODES = { RateLimited: "rate_limited", Unauthorized: "unauthorized", Ambiguous: "ambiguous" } as const

const refresh = (channelId: string, lease: string) =>
  Effect.gen(function* () {
    const channel = yield* channelById(channelId)

    if (channel?.status === "active") yield* freshCredentials(adapterFor(channel.network), channel, lease, true)
  })

const health = (channelId: string, lease: string) =>
  Effect.gen(function* () {
    const channel = yield* channelById(channelId)

    if (channel?.status === "active") yield* checkWithFreshCredentials(channelId, lease)
  })

/** Every channel message holds the channel lease, so a health check never judges credentials a refresh is replacing. A webhook delivery touches no channel. */
const consume = (message: Message) =>
  message.kind === "webhook"
    ? attemptWebhook(message.deliveryId, message.attempt)
    : withChannelLease(message.channelId, (lease) => {
        switch (message.kind) {
          case "publish":
            return publish(message.publicationId, message.claimToken, lease)
          case "check":
            return check(message.publicationId, message.checkCount, lease)
          case "reconcile":
            return reconcile(message.publicationId, message.attemptId, message.at ?? 0, lease)
          case "delete":
            return deleteFromNetwork(message.publicationId, lease)
          case "refresh":
            return refresh(message.channelId, lease)
          case "health":
            return health(message.channelId, lease)
        }
      })

/** A publish whose channel stayed busy goes back to scheduled; no attempt has started for it. */
const unclaim = (message: Message) =>
  message.kind === "publish"
    ? batch([move("release", message.publicationId, { claim: message.claimToken }, "")])
    : Effect.void

/**
 * Settles one message on its own: ack as soon as its work commits, retry only
 * that message if it hits a defect or its channel is busy, and tell open tabs
 * what changed. It never fails, so one message cannot interrupt the others.
 */
const settle = (message: globalThis.Message<Message>) =>
  Effect.gen(function* () {
    const body = message.body

    const outcome = yield* consume(body).pipe(
      Effect.timeout(MESSAGE_BUDGET_MS),
      Effect.as("done" as const),
      Effect.catchTag("ChannelBusy", () => Effect.succeed("busy" as const)),
      Effect.catchCause((cause) => Effect.sync(() => (console.error("queue message failed", JSON.stringify(body), cause), "retry" as const))),
    )

    if (outcome === "done") message.ack()
    else if (outcome === "retry") message.retry({ delaySeconds: 30 })
    else if (message.attempts >= MAX_BUSY_ATTEMPTS) {
      yield* unclaim(body)
      message.ack()
    } else message.retry({ delaySeconds: busyDelaySeconds(message.attempts) })

    if ("publicationId" in body) yield* announce([body.publicationId])
  }).pipe(Effect.catchCause((cause) => Effect.sync(() => console.error("settling a queue message failed", cause))))

/**
 * Processes a batch so each publication finishes on its own: channels run
 * concurrently, one channel's messages run in order, and a slow or failing
 * channel never holds up the rest. A webhook delivery is its own group.
 */
export const consumeBatch = (messages: ReadonlyArray<globalThis.Message<Message>>) =>
  Effect.forEach(
    Map.groupBy(messages, (m) => (m.body.kind === "webhook" ? m.body.deliveryId : m.body.channelId)).values(),
    (group) => Effect.forEach(group, settle, { discard: true }),
    { concurrency: "unbounded", discard: true },
  )
