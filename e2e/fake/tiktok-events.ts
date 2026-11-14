import { createHmac } from "node:crypto"

/**
 * A Content Posting event as TikTok sends it (developers.tiktok.com/doc/webhooks-events and
 * webhooks-verification): a JSON body whose `content` is itself a JSON string, and a
 * `TikTok-Signature: t=<seconds>,s=<hex>` header, the hex an HMAC-SHA256 of `<t>.<body>` under the client secret.
 */
export type TikTokEventName = "post.publish.complete" | "post.publish.failed" | "post.publish.publicly_available" | "post.publish.inbox_delivered" | "post.publish.no_longer_publicaly_available"

export interface TikTokEvent {
  readonly event: TikTokEventName
  readonly publishId: string
  readonly openId: string
  readonly reason?: string
}

/** The secret e2e/start-worker.ts gives the Worker as TIKTOK_CLIENT_SECRET. */
export const FAKE_CLIENT_SECRET = "fake-tiktok-secret"

/** How the delivery is signed: as TikTok does, or wrongly on purpose. */
export type Signing = "valid" | "wrong-secret" | "stale" | "none" | "tampered"

export const signedEvent = (e: TikTokEvent, signing: Signing = "valid", nowMs = Date.now()) => {
  const content = JSON.stringify({ publish_id: e.publishId, publish_type: e.event === "post.publish.inbox_delivered" ? "INBOX_SHARE" : "DIRECT_PUBLISH", reason: e.reason })

  const body = JSON.stringify({ client_key: "fake-tiktok-key", event: e.event, create_time: Math.floor(nowMs / 1000), user_openid: e.openId, content })

  const t = Math.floor((signing === "stale" ? nowMs - 10 * 60_000 : nowMs) / 1000)
  const s = createHmac("sha256", signing === "wrong-secret" ? "not-the-secret" : FAKE_CLIENT_SECRET).update(`${t}.${body}`).digest("hex")
  // The signature covers the body as sent, so a tampered delivery signs one body and sends another.
  const sent = signing === "tampered" ? body.replace(e.publishId, `${e.publishId}x`) : body
  const signature = signing === "none" ? undefined : `t=${t},s=${s}`

  return { body: sent, headers: { "content-type": "application/json", "tiktok-signature": signature ?? "" } }
}
