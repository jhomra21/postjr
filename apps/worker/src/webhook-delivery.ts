import { Invalid, WEBHOOK_DISABLE_AFTER } from "@postjr/domain/api"
import { WEBHOOK_ATTEMPT_LEASE_MS, WEBHOOK_BACKOFF_MS, WEBHOOK_MAX_ATTEMPTS } from "@postjr/domain/webhook"
import { Effect } from "effect"
import { decrypt, hmacSha256Hex } from "./crypto.ts"
import { batch, first, stmt } from "./db.ts"
import { arm } from "./events.ts"
import { checkedUrl } from "./outbound.ts"

/**
 * Sending one event to one endpoint (docs/webhooks.md). The request is a single POST with a short budget; its
 * answer is read for the status alone, and a redirect is never followed.
 */

const TIMEOUT_MS = 10_000

/** What a webhook secret is sealed to: its workspace, its row and the field. */
export const webhookSecretScope = (row: { readonly workspace_id: string; readonly id: string }) => [row.workspace_id, row.id, "webhook-secret"]

export interface EndpointRow {
  readonly id: string
  readonly workspace_id: string
  readonly url: string
  readonly secret_ct: ArrayBuffer
  readonly secret_hint: string
  readonly status: "active" | "disabled"
  readonly failures: number
  readonly disabled_reason: string | null
  readonly last_attempt_at: number | null
  readonly last_status: number | null
  readonly last_error: string | null
  readonly last_success_at: number | null
  readonly created_at: number
}

/** What one POST came to. `retry` is whether another attempt could change it. */
export interface Outcome {
  readonly ok: boolean
  readonly status: number | null
  readonly error: string | null
  readonly retry: boolean
}

const answered = (status: number): Outcome =>
  status >= 200 && status < 300
    ? { ok: true, status, error: null, retry: false }
    : status >= 300 && status < 400
      ? { ok: false, status, error: `Answered ${status}, a redirect. PostJr does not follow redirects: register the final URL.`, retry: false }
      : { ok: false, status, error: `Answered HTTP ${status}.`, retry: status >= 500 || status === 408 || status === 429 }

/** Signs and sends `body`, a JSON event, as PostJr-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">. Never fails: a problem is the outcome. */
export const post = (endpoint: Pick<EndpointRow, "id" | "workspace_id" | "url" | "secret_ct">, body: string) =>
  Effect.gen(function* () {
    const secret = yield* decrypt(endpoint.secret_ct, webhookSecretScope(endpoint))
    const t = Math.floor(Date.now() / 1000)
    const signature = yield* Effect.promise(() => hmacSha256Hex(secret, `${t}.${body}`))

    return yield* Effect.promise(async (): Promise<Outcome> => {
      try {
        // The destination is checked again here: a row written before a rule tightened must not be sent to.
        const url = checkedUrl(endpoint.url, "webhook")

        const response = await fetch(url, {
          method: "POST",
          redirect: "manual",
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: { "content-type": "application/json", "user-agent": "PostJr-Webhooks/1", "postjr-signature": `t=${t},v1=${signature}` },
          body,
        })

        await response.body?.cancel()

        return answered(response.status)
      } catch (cause) {
        if (cause instanceof Invalid) return { ok: false, status: null, error: "The URL is no longer one PostJr sends to.", retry: false }
        const timedOut = cause instanceof Error && cause.name === "TimeoutError"

        return { ok: false, status: null, error: timedOut ? `No answer within ${TIMEOUT_MS / 1000} seconds.` : "Could not reach the endpoint.", retry: true }
      }
    })
  })

interface Claimed {
  readonly attempt_count: number
  readonly body: string
  readonly workspace_id: string
  readonly endpoint_id: string
}

/**
 * One attempt of one delivery, from the queue. The claim moves the attempt count and the lease in one statement,
 * so a duplicate message (its `attempt` already used) finds nothing to do. A result is written in one batch
 * with the endpoint's: a success clears its failures; a 5xx, 408, 429, timeout or network failure waits for
 * the next backoff; any other answer, or the last attempt failing, is a failed delivery, and WEBHOOK_DISABLE_AFTER of
 * those in a row disable the endpoint and fail what it still has queued.
 */
export const attempt = (deliveryId: string, expected: number) =>
  Effect.gen(function* () {
    const now = Date.now()

    const claimed = yield* Effect.promise(() =>
      stmt(
        `UPDATE webhook_delivery SET attempt_count = attempt_count + 1, next_attempt_at = ?3
         WHERE id = ?1 AND state = 'pending' AND attempt_count = ?2 AND attempt_count < ${WEBHOOK_MAX_ATTEMPTS}
         RETURNING attempt_count, body, workspace_id, endpoint_id`,
        deliveryId, expected, now + WEBHOOK_ATTEMPT_LEASE_MS,
      ).first<Claimed>(),
    )

    if (!claimed) return
    const endpoint = yield* first<EndpointRow>("SELECT * FROM webhook_endpoint WHERE id = ?1", claimed.endpoint_id)

    // Every write of the result names the attempt that owns it (state pending, this attempt count): a late attempt, whose
    // delivery the sweep gave to another, finds it moved on and writes nothing, here or on the endpoint.
    const own = `id = ?1 AND state = 'pending' AND attempt_count = ${claimed.attempt_count}`
    const ownedAs = (state: "pending" | "delivered" | "failed") => `EXISTS (SELECT 1 FROM webhook_delivery WHERE id = ?1 AND state = '${state}' AND attempt_count = ${claimed.attempt_count})`

    if (!endpoint || endpoint.status !== "active") {
      yield* batch([stmt(`UPDATE webhook_delivery SET state = 'failed', fail_reason = 'endpoint_disabled', last_error = 'The endpoint is disabled.' WHERE ${own}`, deliveryId)])

      return
    }

    const outcome = yield* post(endpoint, claimed.body)
    const at = Date.now()

    if (outcome.ok) {
      yield* batch([
        stmt(`UPDATE webhook_delivery SET state = 'delivered', last_status = ?2, last_error = NULL WHERE ${own}`, deliveryId, outcome.status),
        stmt(
          `UPDATE webhook_endpoint SET failures = 0, last_attempt_at = ?3, last_status = ?4, last_error = NULL, last_success_at = ?3 WHERE id = ?2 AND ${ownedAs("delivered")}`,
          deliveryId, endpoint.id, at, outcome.status,
        ),
      ])

      return
    }

    if (outcome.retry && claimed.attempt_count < WEBHOOK_MAX_ATTEMPTS) {
      const next = at + WEBHOOK_BACKOFF_MS[claimed.attempt_count - 1]!

      const [changed] = yield* batch([
        stmt(`UPDATE webhook_delivery SET next_attempt_at = ?4, last_status = ?2, last_error = ?3 WHERE ${own}`, deliveryId, outcome.status, outcome.error, next),
        stmt(
          `UPDATE webhook_endpoint SET last_attempt_at = ?3, last_status = ?4, last_error = ?5 WHERE id = ?2 AND ${ownedAs("pending")}`,
          deliveryId, endpoint.id, at, outcome.status, outcome.error,
        ),
      ])

      // The alarm wakes the sweep at the retry; the cron is the backstop.
      if (changed === 1) yield* arm(endpoint.workspace_id, next)

      return
    }

    const reason = `Disabled after ${WEBHOOK_DISABLE_AFTER} deliveries failed in a row. The last: ${outcome.error ?? "no answer"}`

    yield* batch([
      stmt(
        `UPDATE webhook_delivery SET state = 'failed', fail_reason = ?4, last_status = ?2, last_error = ?3 WHERE ${own}`,
        deliveryId, outcome.status, outcome.error, outcome.retry ? "exhausted" : "rejected",
      ),
      stmt(
        `UPDATE webhook_endpoint SET last_attempt_at = ?3, last_status = ?4, last_error = ?5, failures = failures + 1,
           status = CASE WHEN failures + 1 >= ${WEBHOOK_DISABLE_AFTER} THEN 'disabled' ELSE status END,
           disabled_reason = CASE WHEN failures + 1 >= ${WEBHOOK_DISABLE_AFTER} THEN ?6 ELSE disabled_reason END
         WHERE id = ?2 AND ${ownedAs("failed")}`,
        deliveryId, endpoint.id, at, outcome.status, outcome.error, reason.slice(0, 500),
      ),
      stmt(
        `UPDATE webhook_delivery SET state = 'failed', fail_reason = 'endpoint_disabled', last_error = 'The endpoint is disabled.'
         WHERE endpoint_id = ?1 AND state = 'pending' AND EXISTS (SELECT 1 FROM webhook_endpoint WHERE id = ?1 AND status = 'disabled')`,
        endpoint.id,
      ),
    ])
  })
