import { type CreateWebhookInput, Conflict, Invalid, MAX_WEBHOOKS, NotFound, type WebhookEndpoint } from "@postjr/domain/api"
import { Effect } from "effect"
import { ulid } from "ulid"
import { requireEntitled } from "./billing.ts"
import { encrypt, randomToken } from "./crypto.ts"
import { all, first, run } from "./db.ts"
import { checkedUrl, refused } from "./outbound.ts"
import { type EndpointRow, post, webhookSecretScope } from "./webhook-delivery.ts"

/** Endpoints a workspace registers, and the test event (docs/webhooks.md). Sending is webhook-delivery.ts; making events is webhook-events.ts. */

type Listed = EndpointRow & { readonly not_sent: number }

const LISTED = `SELECT e.*, (SELECT COUNT(*) FROM webhook_delivery d WHERE d.endpoint_id = e.id AND d.fail_reason = 'endpoint_disabled') AS not_sent FROM webhook_endpoint e`

const toEndpoint = (row: Listed): WebhookEndpoint => ({
  id: row.id,
  url: row.url,
  secretHint: row.secret_hint,
  status: row.status,
  failures: row.failures,
  disabledReason: row.disabled_reason,
  lastAttemptAt: row.last_attempt_at,
  lastStatus: row.last_status,
  lastError: row.last_error,
  lastSuccessAt: row.last_success_at,
  notSent: row.not_sent,
  createdAt: row.created_at,
})

const endpointRow = (workspaceId: string, id: string) =>
  first<Listed>(`${LISTED} WHERE e.workspace_id = ?1 AND e.id = ?2`, workspaceId, id).pipe(
    Effect.filterOrFail((row): row is Listed => row !== null, () => new NotFound({ message: "Webhook endpoint not found." })),
  )

export const listWebhooks = (workspaceId: string) =>
  Effect.map(all<Listed>(`${LISTED} WHERE e.workspace_id = ?1 ORDER BY e.created_at DESC, e.id DESC LIMIT ${MAX_WEBHOOKS}`, workspaceId), (rows) => rows.map(toEndpoint))

/** Characters of the secret kept in clear, to tell endpoints apart: "whsec_" and four more. */
const HINT_CHARS = 10

export const createWebhook = (workspaceId: string, input: typeof CreateWebhookInput.Type) =>
  Effect.gen(function* () {
    const url = yield* Effect.try({ try: () => checkedUrl(input.url, "webhook").href, catch: () => refused("webhook") })
    yield* requireEntitled(workspaceId)
    const id = ulid()
    const now = Date.now()
    const secret = `whsec_${randomToken(24)}`
    const ct = yield* encrypt(secret, webhookSecretScope({ workspace_id: workspaceId, id }))

    // The count is part of the statement, so two requests at the limit cannot both land.
    const inserted = yield* run(
      `INSERT OR IGNORE INTO webhook_endpoint (id, workspace_id, url, secret_ct, secret_hint, status, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, 'active', ?6 WHERE (SELECT COUNT(*) FROM webhook_endpoint WHERE workspace_id = ?2) < ${MAX_WEBHOOKS}`,
      id, workspaceId, url, ct, secret.slice(0, HINT_CHARS), now,
    )

    if (inserted === 0) {
      if (yield* first("SELECT 1 FROM webhook_endpoint WHERE workspace_id = ?1 AND url = ?2", workspaceId, url)) {
        return yield* new Conflict({ message: "This URL is already registered. Delete its endpoint first to get a new secret." })
      }

      return yield* new Invalid({ message: `A workspace has up to ${MAX_WEBHOOKS} webhook endpoints. Delete one first.` })
    }

    return { ...toEndpoint(yield* endpointRow(workspaceId, id)), secret }
  }).pipe(Effect.catchTag("NotFound", Effect.die))

export const deleteWebhook = (workspaceId: string, id: string) =>
  Effect.gen(function* () {
    if ((yield* run("DELETE FROM webhook_endpoint WHERE id = ?1 AND workspace_id = ?2", id, workspaceId)) === 0) {
      return yield* new NotFound({ message: "Webhook endpoint not found." })
    }
  })

/**
 * Sends one `webhook.test` event now, with no retries. It is not a delivery: it does not count toward disabling, but
 * an endpoint that accepts it is enabled again, which is how an owner brings one back once the receiver is fixed.
 */
export const testWebhook = (workspaceId: string, id: string) =>
  Effect.gen(function* () {
    const endpoint = yield* endpointRow(workspaceId, id)
    yield* requireEntitled(workspaceId)
    const now = Date.now()
    const body = JSON.stringify({ id: `evt_${ulid()}`, type: "webhook.test", created: Math.floor(now / 1000), data: { message: "This is a test event from PostJr." } })
    const outcome = yield* post(endpoint, body)

    // The success turns the endpoint on and clears its count only if the endpoint is still as it was when the test began: a delivery
    // that failed meanwhile keeps its failure, and one that disabled it is not undone by an answer that left before it.
    yield* run(
      `UPDATE webhook_endpoint SET last_attempt_at = ?2, last_status = ?3, last_error = ?4,
         last_success_at = CASE WHEN ?5 = 1 THEN ?2 ELSE last_success_at END,
         status = CASE WHEN ?5 = 1 AND failures = ?6 AND status = ?7 THEN 'active' ELSE status END,
         disabled_reason = CASE WHEN ?5 = 1 AND failures = ?6 AND status = ?7 THEN NULL ELSE disabled_reason END,
         failures = CASE WHEN ?5 = 1 AND failures = ?6 AND status = ?7 THEN 0 ELSE failures END
       WHERE id = ?1 AND workspace_id = ?8`,
      id, Date.now(), outcome.status, outcome.error, outcome.ok ? 1 : 0, endpoint.failures, endpoint.status, workspaceId,
    )

    return { ok: outcome.ok, status: outcome.status, error: outcome.error, endpoint: toEndpoint(yield* endpointRow(workspaceId, id)) }
  })
