import { Effect, Option, Schema } from "effect"
import { ulid } from "ulid"
import { type ChannelState, channelStep } from "@postjr/domain/channel"
import { credentialsScope, disconnectStatements } from "./channels.ts"
import { encrypt } from "./crypto.ts"
import { all, batch, first, stmt } from "./db.ts"
import { env } from "./env.ts"

/**
 * Meta's two callbacks for each of its apps (Threads, and Instagram through Unified Login): "deauthorize" when a
 * person removes the app, "data deletion" when they also ask for their data to go. Both are POSTs of a form with a
 * `signed_request`: `<signature>.<payload>`, both base64url, the signature an HMAC-SHA256 of the encoded payload under
 * the app secret. Each app has its own secret, so each has its own routes.
 * https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback
 * https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow#deauth-callback
 */

type MetaNetwork = "threads" | "instagram"

type Action = "deauthorize" | "delete"

const CALLBACKS = new Map<string, { readonly network: MetaNetwork; readonly action: Action }>([
  ["/v1/meta/threads/deauthorize", { network: "threads", action: "deauthorize" }],
  ["/v1/meta/threads/delete", { network: "threads", action: "delete" }],
  ["/v1/meta/instagram/deauthorize", { network: "instagram", action: "deauthorize" }],
  ["/v1/meta/instagram/delete", { network: "instagram", action: "delete" }],
])

/** The callback a path is, if it is one. */
export const metaCallbackAt = (pathname: string) => CALLBACKS.get(pathname)

export const DELETION_STATUS_PATH = "/v1/meta/deletions/"

const secretOf = (network: MetaNetwork) => (network === "threads" ? env.THREADS_APP_SECRET : env.INSTAGRAM_APP_SECRET)

/** The column the signed user id is compared with. Threads' is the Threads user id the channel is stored under; Instagram's is the app-scoped id of the login's `/me`, kept in meta_user_id at connect. */
const MATCH_COLUMN = { threads: "external_id", instagram: "meta_user_id" } as const

const Payload = Schema.Struct({ algorithm: Schema.String })

const bytesOfBase64Url = (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0))

/**
 * The payload's JSON text when the signature holds, else null. `subtle.verify` compares in constant time. Meta
 * does not sign an expiry that matters here: a replayed deauthorize or deletion only repeats what the person asked for.
 */
const verified = async (signedRequest: string, secret: string) => {
  const [signature, payload, ...rest] = signedRequest.split(".")

  if (!signature || !payload || rest.length > 0) return null

  try {
    const encoder = new TextEncoder()
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"])

    if (!(await crypto.subtle.verify("HMAC", key, bytesOfBase64Url(signature), encoder.encode(payload)))) return null

    return new TextDecoder().decode(bytesOfBase64Url(payload))
  } catch {
    return null
  }
}

/** The signed user id, or undefined when the request is not signed by this app. Read from the text: a numeric id above 2^53 would not survive JSON.parse. */
const signedUserId = async (signedRequest: string, secret: string) => {
  const text = await verified(signedRequest, secret)

  if (text === null) return undefined
  const payload = Option.getOrUndefined(Schema.decodeOption(Schema.fromJsonString(Payload))(text))

  if (payload?.algorithm.toUpperCase() !== "HMAC-SHA256") return undefined

  const id = /"user_id"\s*:\s*(?:"([^"]+)"|(\d+))/.exec(text)

  return id?.[1] ?? id?.[2]
}

const reply = (status: number, body: Readonly<Record<string, string | number | boolean>>) => Response.json(body, { status })

/** The channels of this person on this app, whatever their status: a disconnected one may still hold what must go. */
const channelsOf = (network: MetaNetwork, userId: string) =>
  all<{ id: string; workspace_id: string; status: ChannelState }>(`SELECT id, workspace_id, status FROM channel WHERE network = ?1 AND ${MATCH_COLUMN[network]} = ?2`, network, userId)

/** Reconnect is asked for and the tokens are dropped: the credentials are replaced by an empty set, which every later check refuses. */
const deauthorize = (rows: ReadonlyArray<{ id: string; workspace_id: string; status: ChannelState }>, now: number) =>
  Effect.gen(function* () {
    const live = yield* Effect.forEach(rows, (row) =>
      Effect.map(encrypt("{}", credentialsScope(row)), (ct) =>
        stmt(
          `UPDATE channel SET status = ?4, credentials_ct = ?2, access_expires_at = NULL, last_error = 'Meta says PostJr was removed from this account. Connect it again to post.',
             updated_at = ?3, credential_version = credential_version + 1 WHERE id = ?1 AND status != 'disconnected'`,
          row.id, ct, now, channelStep(row.status, "deauthorized"),
        )),
    )

    if (live.length > 0) yield* batch(live)

    return reply(200, { success: true })
  })

/** The channels are disconnected and their profile erased in one batch with the request's record, so a code always names finished work. */
const deleteData = (network: MetaNetwork, rows: ReadonlyArray<{ id: string }>, now: number) =>
  Effect.gen(function* () {
    const code = ulid()

    yield* batch([
      ...rows.flatMap((row) => disconnectStatements(row.id, now, true)),
      stmt("INSERT INTO data_deletion_request (code, network, channels, requested_at) VALUES (?1, ?2, ?3, ?4)", code, network, rows.length, now),
    ])

    // Meta wants the status page and the code even for a person PostJr never knew.
    return reply(200, { url: `${env.APP_URL}/data-deletion?code=${code}`, confirmation_code: code })
  })

export const handleMetaCallback = (request: Request, { network, action }: NonNullable<ReturnType<typeof metaCallbackAt>>) =>
  Effect.gen(function* () {
    const secret = secretOf(network)

    if (!secret) return reply(404, { error: "This PostJr is not set up for this network." })

    const signed = yield* Effect.promise(async () => {
      const form = await request.formData().catch(() => null)
      const value = Option.getOrUndefined(Schema.decodeUnknownOption(Schema.String)(form?.get("signed_request")))

      return value === undefined ? undefined : await signedUserId(value, secret)
    })

    if (signed === undefined) return reply(400, { error: "Bad signed_request." })
    const rows = yield* channelsOf(network, signed)

    return yield* action === "deauthorize" ? deauthorize(rows, Date.now()) : deleteData(network, rows, Date.now())
  })

/** GET /v1/meta/deletions/<code>: what the data-deletion page shows. A request is recorded only once its data is gone. */
export const deletionStatus = (code: string) =>
  Effect.map(
    first<{ network: string; channels: number; requested_at: number }>("SELECT network, channels, requested_at FROM data_deletion_request WHERE code = ?1", code),
    (row) => (row ? reply(200, { network: row.network, channels: row.channels, requestedAt: row.requested_at }) : reply(404, { error: "No such request." })),
  )
