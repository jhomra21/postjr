# Do providers push "upload finished processing" or "post published"?

Researched 2026-11-13 from each provider's own documentation. PostJr now checks a container's status from the Worker with backoff (3, 5, 10, 20, 40 s, then a cap) through delayed Cloudflare Queue messages. This note asks whether any network would let us stop that.

## Answer

Only TikTok offers a push for the outcome of a post we started. Its webhook can replace polling. Every other network either has no push for processing and publishing, or pushes only after the post is already public (which our own publish call has already told us).

| Network | Push for "media processing finished"? | Push for "post published"? | Replaces our polling? |
| --- | --- | --- | --- |
| Threads | No. The docs tell the caller to wait about 30 seconds and read the container status endpoint. | Yes, `publish` field (topic `interaction`). It fires for posts published by the authenticated user, including ones made through the API. | No. A container must be polled before we publish it, and the `publish` event comes after our own `threads_publish` call answers with the media id. |
| Instagram Graph API (Unified Login) | No. The documented webhook fields are `comments`, `live_comments`, `mentions`, `message_reactions`, `messages`, `messaging_postbacks`, `messaging_referral`, `messaging_seen`, `story_insights`. None covers a container. | No field for it. | No. Meta says to query `GET /<container>?fields=status_code` (`IN_PROGRESS`, `FINISHED`, `ERROR`, `EXPIRED`, `PUBLISHED`) once a minute for at most 5 minutes. |
| LinkedIn Posts, Images, Videos | No. `GET /rest/videos/{urn}` returns `status` (`WAITING_UPLOAD`, `PROCESSING`, `PROCESSING_FAILED`, `AVAILABLE`). The Videos API page documents no webhook. | No. The only webhook-style product found, Organization Social Action Notifications, sends `LIKE`, `COMMENT`, `SHARE`, `SHARE_MENTION`, `ADMIN_COMMENT`, `COMMENT_EDIT`, `COMMENT_DELETE` for company pages. These are reactions, not our post's state. | No. |
| X API v2 | No. Chunked upload ends with `STATUS` (`GET /2/media/upload`) while `processing_info` is returned. No webhook for media. | Yes, but only as an activity feed: X Activity API `post.create` and Account Activity API "Posts (by user)", delivered by webhook or persistent stream. | No for media. Possible for confirmation only, and each delivered Post event is billed as a Post. |
| Bluesky (AT Protocol) | No webhooks at all. The firehose (`com.atproto.sync.subscribeRepos`) and Jetstream are WebSocket streams of repo commits. A new post is a `create` commit. | Yes, by stream, not webhook. | No. A Worker cannot hold a firehose connection cheaply, and a post is created synchronously by `createRecord`, so there is nothing to wait for. Video upload processing is a job status call (`app.bsky.video.getJobStatus`, from the lexicon, not re-checked in this pass). |
| Mastodon | No. `POST /api/v2/media` returns 202 with `url: null` for large media; the caller reads `GET /api/v1/media/:id` (206 while processing, 200 when done). | No webhook. The server has a streaming API, which is a held connection, not a callback. | No. |
| TikTok Content Posting API | Partly. The `post.publish.inbox_delivered` event says a draft reached the creator's inbox. Upload and download progress are only in the fetch endpoint. | Yes. `post.publish.complete`, `post.publish.failed` (with `reason`), `post.publish.publicly_available` (with `post_id`) and `post.publish.no_longer_publicaly_available`. | Yes, for the status poll of `POST /v2/post/publish/status/fetch/`. |

Sources:

- Threads webhooks: <https://developers.facebook.com/docs/threads/webhooks> (fields `replies`, `delete`, `mentions`, `publish`). Threads publishing and the 30-second wait: <https://developers.facebook.com/documentation/threads/posts>.
- Instagram webhook fields: <https://developers.facebook.com/documentation/instagram-platform/webhooks/fields>. Container status and the once-a-minute, five-minute guidance: <https://developers.facebook.com/documentation/instagram-platform/content-publishing> (Troubleshooting, "Container publishing status").
- LinkedIn Videos API: <https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api>. Webhook product: <https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-social-action-notifications>. I did not find a webhook for Posts API state or image processing; absence from these pages is the evidence, so re-check the Posts and Images API pages before relying on it.
- X: webhooks <https://docs.x.com/x-api/webhooks/introduction.md>, X Activity API events <https://docs.x.com/x-api/activity/introduction.md>, Account Activity API <https://docs.x.com/x-api/account-activity/introduction.md>, chunked upload <https://docs.x.com/x-api/media/quickstart/media-upload-chunked.md>.
- Bluesky: <https://docs.bsky.app/docs/advanced-guides/firehose>.
- Mastodon: <https://docs.joinmastodon.org/methods/media/>.
- TikTok: Get Post Status and Content Posting webhooks <https://developers.tiktok.com/doc/content-posting-api-reference-get-video-status>; webhook delivery rules <https://developers.tiktok.com/doc/webhooks-overview>.

## What PostJr would need to stop polling TikTok

TikTok's rules (webhooks overview): one callback URL per app in the TikTok developer portal, HTTPS, an immediate 200, retries for up to 72 hours with exponential backoff, at-least-once delivery so processing must be idempotent.

1. A public endpoint on the Worker, for example `POST /v1/webhooks/tiktok`. It sits outside the session-cookie auth, as the Stripe webhook does.
2. Verification. The webhooks overview page lists "Verification" as its own page; read it before building (I did not fetch it) to see how TikTok signs a delivery, then check that signature on the raw body before trusting anything.
3. Subscription. Registration is app-wide in the developer portal (no per-user subscribe call is documented), and the events arrive for every creator who authorized the app. The event carries `publish_id`, so the handler maps it to our publication row and moves it to published, failed or unconfirmed through the same code the poll uses.
4. Idempotency. Key on `publish_id` plus event name and ignore a state already reached.
5. Keep one poll as a backstop. A webhook can be missed after 72 hours, and our own `fail_reason` handling must stay. Schedule a single late check (for example after the longest documented processing time plus moderation, which TikTok says is usually under a minute but can take hours) instead of the 3, 5, 10, 20, 40 s ladder.
6. The status endpoint is limited to 30 requests per minute per user token, so removing the ladder also lowers that pressure.

Effect: for TikTok, the delayed-queue ladder becomes one backstop message. The real-time path (webhook, then `WorkspaceEvents.notify`) already exists for the browser.

## Why the others stay on polling

- Threads' `publish` webhook arrives after our publish call returns the media id, so it adds no information. It also needs advanced access, App Review and a verified business. The state we poll for (container ready to publish) has no event.
- Instagram has no container event. The documented cadence is once a minute for 5 minutes. Our 3 s start is faster than Meta asks; a later start with the 5-minute cap would cut requests without any webhook.
- X media processing is polled by design (`processing_info.check_after_secs`). Post events exist, but they confirm a post we already created and are billed per event.
- LinkedIn, Mastodon, Bluesky: a status read is the only documented way.

## Cheaper polling without a webhook

These do not need new endpoints and fit the same queue:

- Honor the provider's own wait hint where it gives one (X `check_after_secs`; Threads: about 30 seconds before the first read, per its docs).
- Start Instagram polling later and at one-minute spacing, as Meta recommends.
- Images that a network accepts synchronously (Mastodon 200 for images since 4.0, Bluesky) need no status read at all.
