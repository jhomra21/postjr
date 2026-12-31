# Webhooks

PostJr sends your tools a signed HTTPS POST when a post or a publication changes state, so Zapier, Make, n8n or an agent does not have to poll. Webhooks are pushed from the queue that already publishes; they add no polling and no calls to the networks.

## Endpoints

A workspace has up to **5** endpoints. Each is an `https://` URL with its own signing secret.

- The secret (`whsec_…`) is returned **once**, in the answer that creates the endpoint. PostJr keeps it encrypted (it needs it to sign) and never returns it again. The list shows only its first ten characters to tell endpoints apart. Lost it: delete the endpoint and add the URL again.
- One endpoint per URL in a workspace.
- Manage them in Settings > Developer access > Webhooks, or with the API, the CLI and MCP:

| | List | Add | Test | Delete |
| --- | --- | --- | --- | --- |
| REST | `GET /v1/webhooks` | `POST /v1/webhooks` `{"url": "https://…"}` | `POST /v1/webhooks/:id/test` | `DELETE /v1/webhooks/:id` |
| CLI | `postjr webhooks list` | `postjr webhooks add <url>` | `postjr webhooks test <id>` | `postjr webhooks remove <id>` |
| MCP | `list_webhooks` | `create_webhook` | `test_webhook` | `delete_webhook` |

## Events

| Type | Sent when | `data` |
| --- | --- | --- |
| `post.scheduled` | You create, schedule or edit a post so that it has scheduled copies | `postId`, `publications[]` (`id`, `channelId`, `network`, `handle`, `dueAt`) |
| `publication.published` | A copy is live on its network, or (`inbox: true`, TikTok only) sits in the creator's TikTok inbox as a draft they must finish in TikTok: it is not posted | `publicationId`, `postId`, `channelId`, `network`, `handle`, `state`, `inbox`, `url`, `error` (null), `attempts` |
| `publication.failed` | A copy failed for good | same, with `error: {code, message}` |
| `publication.unconfirmed` | The network may or may not have the post (the answer was lost); PostJr did not retry blindly | same, with `error: {code, message}` |
| `post.deleted` | A post is deleted | `postId` |
| `webhook.test` | You press "Send test event" | `message` |

The list is short on purpose. `data` is a fixed list of fields: it never holds provider tokens, secrets or post text. Read the post through the API if you need more.

Notes:

- `post.scheduled` is sent for scheduling you do, not for each next occurrence of a recurring series.
- A waiting copy keeps its id when you reschedule it, so `post.scheduled` can name the same publication `id` again with a new `dueAt`. Treat it as a move: keep the `dueAt` of the event with the latest `created` and, between two made in the same second, of the one whose `id` sorts last. Each event still has its own `id`. A copy that was already tried, that failed, or that has sent part of a thread is replaced by one with a new id.
- Events for one post arrive in the order they happened when your endpoint answers promptly. After a retry, an older event can arrive after a newer one: use `created` and the ids, and do not assume order.
- A delivery is sent at least once. Use the event `id` to ignore a repeat. A retry carries the same `id`.

## Request

```
POST <your url>
content-type: application/json
user-agent: PostJr-Webhooks/1
postjr-signature: t=1767225600,v1=5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd
```

```json
{
  "id": "evt_01JABCDEF0123456789ABCDEFG",
  "type": "publication.published",
  "created": 1767225600,
  "data": {
    "publicationId": "01J…",
    "postId": "01J…",
    "channelId": "01J…",
    "network": "x",
    "handle": "jordanmakes",
    "state": "published",
    "inbox": false,
    "url": "https://x.com/jordanmakes/status/…",
    "error": null,
    "attempts": 1
  }
}
```

`created` is when the change happened, in Unix seconds. For `post.scheduled` that is when PostJr began to save it. The `t` in the signature is when this attempt was sent.

## Verify the signature

The scheme is Stripe's. `v1` is the lowercase hex HMAC-SHA256, keyed with your endpoint's secret, of the string `<t>.<raw body>`. Use the **raw** body bytes, not a re-serialised object.

```ts
import { createHmac, timingSafeEqual } from "node:crypto"

export const verify = (secret: string, header: string, rawBody: string, toleranceSeconds = 300) => {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]))
  const expected = createHmac("sha256", secret).update(`${parts.t}.${rawBody}`).digest("hex")
  const fresh = Math.abs(Date.now() / 1000 - Number(parts.t)) <= toleranceSeconds
  const same = parts.v1?.length === expected.length && timingSafeEqual(Buffer.from(parts.v1), Buffer.from(expected))

  return fresh && same
}
```

Reject a request whose signature does not match, and one whose `t` is outside your tolerance (this stops replays). Answer 2xx quickly and do the work after.

## Delivery, retries and disabling

- One POST per event per endpoint, from the publishing queue. Timeout 10 seconds. PostJr reads only the status and discards the body.
- **2xx** is delivered. **5xx, 408, 429, a timeout or a network error** is retried after 1 minute, 5 minutes, 30 minutes, 2 hours, 6 hours and 14 hours (seven attempts over about 22.5 hours). Retries are driven by the same sweep that publishes, so one can start a minute or so after its time.
- Any **other 4xx** fails at once. **Redirects are never followed**: a 3xx fails the delivery, so register the final URL.
- A delivery that is out of attempts, or fails at once, is *failed*. The endpoint shows the last error and its failure count.
- After **3 failed deliveries in a row** the endpoint is **disabled**: it is marked so in Settings (with the reason), its waiting deliveries are dropped, and it gets no new events. A success resets the count.
- To bring it back, fix the receiver and press **Send test event** (or `POST /v1/webhooks/:id/test`). A test the endpoint accepts enables it again. A test never counts toward disabling and is never retried. Events made while it was disabled are not sent later.
- Delivery records are kept 7 days.

## Where PostJr will send

Only `https://` URLs on a public host. PostJr refuses a URL whose host is an IP in a private, loopback, link-local or cloud-metadata range, `localhost` and similar names, and a URL with a username or password. The rules run when you add the URL and again at every send. PostJr runs on Cloudflare Workers and cannot look up where a public name points, so a name that resolves to a private address is not caught by PostJr itself; Workers cannot reach private networks. Your endpoint's TLS certificate must be valid.

## Billing

Webhooks are delivered while the workspace is entitled to schedule posts (a trial or an active plan, the same check as scheduling). When it is not, no new events are made, and adding an endpoint or sending a test is refused with the same plan message. Deliveries already queued still go out.
