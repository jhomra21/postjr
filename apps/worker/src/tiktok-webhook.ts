import { Effect, Option, Schema } from "effect"
import { all } from "./db.ts"
import { env } from "./env.ts"

/**
 * TikTok's Content Posting events (developers.tiktok.com/doc/webhooks-events, content-posting-api-reference-get-video-status):
 * one callback URL per app, a POST of {client_key, event, create_time, user_openid, content}, where `content` is a JSON
 * string holding the publish_id. The event only says "look again": the answer is read from TikTok's status endpoint by
 * the same queue message the poller sends, so a publication changes state in one place (publisher/consume.ts) and a
 * forged or replayed event can never publish or fail anything.
 *
 * Signature (developers.tiktok.com/doc/webhooks-verification): `TikTok-Signature: t=<seconds>,s=<hex>`, the hex an
 * HMAC-SHA256 of `<t>.<raw body>` under the client secret.
 */

/** A delivery older (or newer) than this is refused, so a captured one cannot be replayed later. */
const TOLERANCE_MS = 5 * 60_000

/** Events that mean TikTok has an outcome for the post: inbox_delivered is the outcome of a draft sent to the inbox (publish_type INBOX_SHARE). no_longer_publicaly_available (TikTok's spelling) changes nothing PostJr waits for. */
const OUTCOME_EVENTS = new Set(["post.publish.complete", "post.publish.failed", "post.publish.publicly_available", "post.publish.inbox_delivered"])

const Envelope = Schema.Struct({ event: Schema.String, user_openid: Schema.String, content: Schema.String })

const Content = Schema.Struct({ publish_id: Schema.String })

const reply = (status: number, body: string) => new Response(body, { status, headers: { "content-type": "text/plain" } })

const bytesOfHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))

/** `subtle.verify` compares in constant time. */
const verifySignature = async (raw: string, header: string | null, secret: string, now: number) => {
  const fields = new Map((header ?? "").split(",").map((part) => [part.slice(0, part.indexOf("=")), part.slice(part.indexOf("=") + 1)]))
  const t = fields.get("t")
  const s = fields.get("s")

  if (!t || !s || !/^\d+$/.test(t) || !/^(?:[0-9a-f]{2})+$/i.test(s) || Math.abs(now - Number(t) * 1000) > TOLERANCE_MS) return false
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"])

  return crypto.subtle.verify("HMAC", key, bytesOfHex(s), encoder.encode(`${t}.${raw}`))
}

/** The processing publication whose current upload TikTok named: the account's open_id and the publish_id in the attempt's saved ref. */
const waiting = (openId: string, publishId: string) =>
  all<{ id: string; channel_id: string; check_count: number }>(
    `SELECT p.id, p.channel_id, p.check_count FROM publication p JOIN channel c ON c.id = p.channel_id
     WHERE p.state = 'processing' AND c.network = 'tiktok' AND c.external_id = ?1
       AND json_extract((SELECT a.provider_ref FROM publish_attempt a WHERE a.publication_id = p.id ORDER BY a.started_at DESC LIMIT 1), '$.publishId') = ?2`,
    openId, publishId,
  )

export const handleTikTokWebhook = (request: Request) =>
  Effect.gen(function* () {
    const secret = env.TIKTOK_CLIENT_SECRET

    if (!secret) return reply(404, "TikTok is off.")
    // The raw text: the signature covers the exact bytes TikTok sent.
    const raw = yield* Effect.promise(() => request.text())

    if (!(yield* Effect.promise(() => verifySignature(raw, request.headers.get("tiktok-signature"), secret, Date.now())))) return reply(401, "Bad signature.")
    const event = Option.getOrUndefined(Schema.decodeOption(Schema.fromJsonString(Envelope))(raw))

    // Signed but not ours to act on (authorization.removed, another event): answered 200 so TikTok does not retry it for 72 hours.
    if (!event || !OUTCOME_EVENTS.has(event.event)) return reply(200, "Ignored.")
    const content = Option.getOrUndefined(Schema.decodeOption(Schema.fromJsonString(Content))(event.content))

    if (!content) return reply(200, "Ignored.")

    // The check is fenced on check_count: a repeated event, or one that races the poller, finds the count moved and does nothing.
    const rows = yield* waiting(event.user_openid, content.publish_id)

    if (rows.length > 0) {
      yield* Effect.promise(() =>
        env.PUBLISH_QUEUE.sendBatch(rows.map((row) => ({ body: { kind: "check" as const, channelId: row.channel_id, publicationId: row.id, checkCount: row.check_count } }))),
      )
    }

    return reply(200, "Handled.")
  })
