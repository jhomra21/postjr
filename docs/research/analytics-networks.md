# Social network analytics API research

Read on 2026-11-15. “No published per-call price” means the API docs do not list a metered fee; it does not imply zero integration or infrastructure cost. Metrics and access can depend on account type, app tier, and network policy. Confirm these assumptions in a live developer app before implementation.

## What PostJr has today

`Adapter.Counts` currently represents only likes and replies. `CountsManyInput` leaves batch size to each adapter. PostJr implements counts for Bluesky (25 IDs), X (100), Mastodon, Threads (one post per request), and Instagram; `PART_COUNTS` also names those five. Engagement-gated thread parts are checked at 2, 5, 15, 30, and 60 minutes, then hourly through six hours, then every six hours, and the gate gives up after seven days. Sources: [`adapter.ts:121-136`](../../packages/providers/src/adapter.ts), [`bluesky.ts`](../../packages/providers/src/bluesky.ts), [`x.ts`](../../packages/providers/src/x.ts), [`mastodon.ts`](../../packages/providers/src/mastodon.ts), [`threads.ts`](../../packages/providers/src/threads.ts), [`instagram.ts`](../../packages/providers/src/instagram.ts), [`networks.ts:47-58,74-83`](../../packages/domain/src/networks.ts).

Scopes PostJr requests today:

| Network | Requested scope(s) relevant to analytics |
|---|---|
| Bluesky | No OAuth scope for public AppView reads. |
| Mastodon | `read:accounts read:statuses`; account and status reads are also often public. |
| X | `tweet.read users.read`; neither implies the paid API product is enabled. |
| Threads | `threads_basic threads_manage_insights` (plus publishing/deletion/replies scopes). |
| Instagram | Unified Login configuration controls permissions; the adapter has no explicit scope string. Verify the configured grant, including `instagram_business_manage_insights`. |
| LinkedIn | `openid profile email w_member_social`; no analytics scope. |
| YouTube | `https://www.googleapis.com/auth/youtube`; not the read-only Analytics scope. |
| TikTok | `user.info.basic,video.publish`; not `video.list` or `user.info.stats`. |
| Pinterest | `boards:read boards:write pins:read pins:write user_accounts:read`; no `pins:read` analytics-specific approval is documented here, but confirm product access and analytics permission. |
| Reddit | `identity submit read edit flair mysubreddits history`; `read` supports ordinary Reddit API reads, not a separate analytics product. |
| Discord | `bot identify`; no analytics permission. |
| Slack | `chat:write chat:write.public files:write channels:read groups:read channels:history groups:history`; history is requested but not a reporting API. |
| Telegram | Bot token, not user OAuth scopes. |

Scope source: adapter declarations in [`bluesky.ts`](../../packages/providers/src/bluesky.ts), [`mastodon.ts`](../../packages/providers/src/mastodon.ts), [`x.ts`](../../packages/providers/src/x.ts), [`threads.ts`](../../packages/providers/src/threads.ts), [`instagram.ts`](../../packages/providers/src/instagram.ts), [`linkedin.ts`](../../packages/providers/src/linkedin.ts), [`youtube.ts`](../../packages/providers/src/youtube.ts), [`tiktok.ts`](../../packages/providers/src/tiktok.ts), [`pinterest.ts`](../../packages/providers/src/pinterest.ts), [`reddit.ts`](../../packages/providers/src/reddit.ts), [`discord.ts`](../../packages/providers/src/discord.ts), [`slack.ts`](../../packages/providers/src/slack.ts), and [`telegram.ts`](../../packages/providers/src/telegram.ts).

## Network findings

### Bluesky

- **Post metrics:** `app.bsky.feed.getPosts` accepts `uris` and returns `likeCount`, `replyCount`, `repostCount`, and `quoteCount`. No impressions/views, saves, clicks, or watch-time field is exposed by this record. The 25-post batch is the current PostJr adapter limit. [Lexicon: `getPosts`](https://docs.bsky.app/docs/api/app-bsky-feed-get-posts), [Post view record](https://github.com/bluesky-social/atproto/blob/main/lexicons/app/bsky/feed/defs.json).
- **Account metrics:** `app.bsky.actor.getProfile` returns current `followersCount`, `followsCount`, and `postsCount`; the API does not provide daily account history. [Lexicon: `getProfile`](https://docs.bsky.app/docs/api/app-bsky-actor-get-profile).
- **Auth/cost/freshness:** Public AppView reads can be unauthenticated. No per-read API fee is published. Public XRPC limits are service-operated, not a stable per-customer quota. Counts reflect the current record; no official freshness SLA or historical metric series is documented. [AppView docs](https://docs.bsky.app/docs/advanced-guides/api-directory), [API host/rate limit guidance](https://docs.bsky.app/docs/advanced-guides/rate-limits).
- **Recommendation:** Read up to 25 recent posts per AppView request. No extra scope or review.

### Mastodon

- **Post metrics:** `GET /api/v1/statuses/:id` returns `favourites_count`, `reblogs_count`, and `replies_count`; no views, saves, clicks, or watch time. Public statuses can be fetched without an access token when the instance permits it. One status ID per request. [Statuses API](https://docs.joinmastodon.org/methods/statuses/), [Status entity](https://docs.joinmastodon.org/entities/Status/).
- **Account metrics:** `GET /api/v1/accounts/:id` returns current `followers_count`, `following_count`, and `statuses_count`. No daily history endpoint. [Accounts API](https://docs.joinmastodon.org/methods/accounts/), [Account entity](https://docs.joinmastodon.org/entities/Account/).
- **Auth/cost/freshness:** Current PostJr `read:statuses read:accounts` is sufficient for private authenticated reads; public status reads may not need auth. Mastodon has no API-wide per-item price. Request limits are set by each instance, so there is no universal rate quota. The count is a current snapshot; no API freshness promise or historical series is documented. [Rate limits](https://docs.joinmastodon.org/api/rate-limits/).
- **Recommendation:** Read recent IDs only, with per-instance backoff; one request per status.

### X

- **Post metrics:** `GET /2/tweets?ids=` supports up to 100 IDs. `public_metrics` includes `like_count`, `reply_count`, `retweet_count`, `quote_count`, and `bookmark_count`; `non_public_metrics` / `organic_metrics` include impressions and video views/watch-time fields for eligible authenticated owners. Impressions and video metrics are not generally public-read metrics. [Post lookup](https://docs.x.com/x-api/posts/lookup/introduction), [tweet fields](https://docs.x.com/x-api/fields), [metrics guide](https://docs.x.com/x-api/posts/metrics).
- **Account metrics:** `GET /2/users` supports 100 IDs; `public_metrics` includes followers, following, post count, and listed count. It is a current value, not a daily history endpoint. [User lookup](https://docs.x.com/x-api/users/lookup/introduction), [user fields](https://docs.x.com/x-api/users/lookup/introduction).
- **Auth/cost:** PostJr requests `tweet.read users.read`. Owner-only non-public metrics require an authenticated user context with access to the authoring account. X prices reads by resource, not request: **$0.005/post read** and **$0.010/user read**, as of 2026-11-15. Therefore 100 post reads cost **$0.50**, regardless of being one 100-ID request; one user lookup adds $0.01 per user. [Official pricing](https://docs.x.com/x-api/getting-started/pricing.md).
- **Freshness/limits:** X documents metrics as counters and does not promise a fixed update interval. Availability and lookback depend on metric and access tier; no uniform retention period is stated on the endpoint page. Pricing is the effective read cost; respect the endpoint rate-limit headers and account/project limits. [Metrics](https://docs.x.com/x-api/posts/metrics), [rate limits](https://docs.x.com/x-api/fundamentals/rate-limits).
- **Recommendation:** One request per 100 recent post IDs, weekly after the first week. Polling older/deleted content can still incur charges; stop at a product-defined age.

### Threads

- **Post metrics:** `GET /{threads-media-id}/insights?metric=...` supports per-media `views`, `likes`, `replies`, `reposts`, `quotes`, and `shares` where available. There is no batch endpoint; one call per post, with multiple metric names in that call. Nested replies are excluded. Views and shares are documented as in development. [Threads Insights](https://developers.facebook.com/docs/threads/insights/).
- **Account metrics:** User insights offer profile-level metrics (including follower count and views); user insights date ranges before 2024-04-13 are unsupported. This is not a promise that every metric has a daily history: consult each metric's period support. [Threads Insights](https://developers.facebook.com/docs/threads/insights/).
- **Auth/cost:** PostJr already requests `threads_basic` and `threads_manage_insights`. No per-call price is published. Meta applies app/user rate limits; there is not a per-post fee. [Permissions and insights](https://developers.facebook.com/docs/threads/insights/), [rate limits](https://developers.facebook.com/docs/graph-api/overview/rate-limiting/).
- **Freshness:** The API documents metric availability and constraints but no general freshness SLA or retention interval. Treat missing metric data as unavailable, not necessarily zero.
- **Recommendation:** One insight request per post (request only needed metrics); poll less often after the first few days.

### Instagram

- **Post metrics:** `GET /{ig-media-id}/insights` provides media-type-dependent metrics such as `views`, `reach`, `likes`, `comments`, `shares`, `saved`, `total_interactions`, and video-play metrics. It does not expose a universal clicks or watch-time field for every media type. No multi-ID insights endpoint is documented. [Media Insights](https://developers.facebook.com/docs/instagram-api/reference/ig-media/insights/).
- **Account metrics:** `GET /{ig-user-id}/insights` provides profile metrics such as `views`, `reach`, `follower_count`, and profile interactions, with metric-specific periods and breakdowns; this is daily series for supported period metrics, not a forever snapshot history. [User Insights](https://developers.facebook.com/docs/instagram-api/reference/ig-user/insights/).
- **Auth/review:** PostJr's Unified Login config must grant `instagram_business_manage_insights` for insights; it does not explicitly request a scope in code. Meta requires the appropriate Instagram API product/config and, for access to accounts outside app roles, App Review/Advanced Access. [Permissions](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/), [App Review](https://developers.facebook.com/docs/app-review/).
- **Cost/freshness:** No per-call price is published. Meta rate limits are usage-based, with app and business-use-case limits; exact ceilings depend on app/account and are surfaced in usage headers/dashboard. Data can be delayed up to 48 hours and is retained up to two years; missing values may return an empty dataset. [Rate limits](https://developers.facebook.com/docs/graph-api/overview/rate-limiting/), [Media Insights limitations](https://developers.facebook.com/docs/instagram-api/reference/ig-media/insights/).
- **Recommendation:** One request per media item; batch only at the job queue/workspace level, with broad spacing because insights can lag two days.

### LinkedIn personal profiles

- **Post metrics:** LinkedIn's member/creator post analytics offer impressions, members reached, reactions, comments, reposts, and engagement rate for eligible posts; the applicable API is post statistics/analytics, not a general public post lookup. No universal clicks, saves, or watch-time metric for personal posts. [Share statistics](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/share-statistics), [member post analytics](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/member-post-analytics).
- **Batching/account metrics:** Analytics is read per post/resource; no useful multi-post batch is documented. Member profile APIs expose current follower/connection-related data only where authorized; a general daily personal follower-history endpoint is not documented. [Member profile API](https://learn.microsoft.com/en-us/linkedin/shared/integrations/people/profile-api), [community management APIs](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview).
- **Auth/review:** Today's `w_member_social` is for member posting, not analytics. Member post analytics requires the restricted `r_member_postAnalytics` permission/product, and LinkedIn access is approval/partner-gated. `memberCreatorPostAnalytics` is a product/permission name appearing in LinkedIn program material; confirm availability for PostJr's exact app before design. **Unverified:** current personal-profile analytics entitlement and exact permission string could not be confirmed from the accessible official reference pages.
- **Cost/freshness:** No per-call price is published. Quotas are app/product-specific; no global public QPM or metric freshness/retention SLA is documented. **Unverified** for a personal-account daily history endpoint.
- **Recommendation:** Do not build until LinkedIn confirms the app's analytics product/permission. If approved, start with one call per post and daily reads.

### YouTube

- **Post metrics:** Data API `videos.list?part=statistics&id=` returns `viewCount`, `likeCount`, `commentCount`; up to 50 IDs per call. No repost, save, or click counts. The YouTube Analytics API offers owner-authorized reports with `views`, `likes`, `comments`, `shares`, `estimatedMinutesWatched`, `averageViewDuration`, and daily dimensions. [videos.list](https://developers.google.com/youtube/v3/docs/videos/list), [Analytics metrics](https://developers.google.com/youtube/analytics/metrics), [reports](https://developers.google.com/youtube/analytics/channel_reports).
- **Account metrics:** `channels.list?part=statistics&mine=true` returns current subscriber/video/view totals; Analytics reports can return daily subscriber changes and channel metrics for a requested period. [Channels list](https://developers.google.com/youtube/v3/docs/channels/list), [channel reports](https://developers.google.com/youtube/analytics/channel_reports).
- **Auth/cost:** PostJr's `youtube` scope can read channel/video statistics, but Analytics reports require `yt-analytics.readonly` (or broader `yt-analytics-monetary.readonly` for revenue). Current scope is not sufficient for those reports. `videos.list` costs **1 quota unit per request, not per ID**, so 100 post stats in two 50-ID calls cost **2 units**. Data API quota is quota units rather than dollars; standard project quota is subject to Google's allocation. [Quota cost](https://developers.google.com/youtube/v3/determine_quota_cost), [Analytics authorization](https://developers.google.com/youtube/analytics), [scope reference](https://developers.google.com/identity/protocols/oauth2/scopes#youtube).
- **Freshness:** Public view counts can be delayed/adjusted; YouTube Analytics reports are generally delayed (reporting dates depend on metric). The API's reports allow historical queries, but metric availability and retention vary; no single fixed retention statement is assumed here. [Analytics metrics](https://developers.google.com/youtube/analytics/metrics).
- **Recommendation:** Batch up to 50 for the 1-unit Data API call. Use Analytics only if daily history/watch time justifies requesting the extra scope.

### TikTok

- **Post metrics:** Display API `GET /v2/video/query/` returns `view_count`, `like_count`, `comment_count`, and `share_count` for the authorized user's videos; no saves/clicks or watch time in the standard video object. `video_ids` supports at most 20 per call. [Video query](https://developers.tiktok.com/doc/tiktok-api-v2-video-query/), [video object](https://developers.tiktok.com/doc/tiktok-api-v2-video-object/).
- **Account metrics:** `GET /v2/user/info/` can return `follower_count`, following, likes, and video count with the stats field selection. These are current values, not daily history. [User info](https://developers.tiktok.com/doc/tiktok-api-v2-user-info/).
- **Auth/review:** PostJr requests `user.info.basic,video.publish`. Add `video.list` to read a user's videos and `user.info.stats` for account counts. Both require the product/permissions enabled for the app; TikTok requires app review before public production access. [Scopes](https://developers.tiktok.com/doc/tiktok-api-scopes/), [Display API](https://developers.tiktok.com/doc/display-api-get-started/).
- **Cost/limits/freshness:** No per-call fee is published. TikTok enforces endpoint-specific rate limits; documentation commonly returns HTTP 429 when a rate is exceeded, but the exact quota is app/endpoint-specific. **Unverified:** a stable published numeric standard rate limit, metric history length, and metric freshness SLA. [Rate limits](https://developers.tiktok.com/doc/tiktok-api-v2-rate-limit/).
- **Recommendation:** One request per 20 video IDs, only after `video.list` access is approved; weekly reads are a reasonable low-cost starting cadence.

### Pinterest

- **Post metrics:** `GET /v5/pins/{pin_id}/analytics` reports date-ranged `IMPRESSION`, `SAVE`, `PIN_CLICK`, `OUTBOUND_CLICK`, and video-related measures as supported for the Pin. The path is per Pin; no bulk ID request is documented. [Pin analytics](https://developers.pinterest.com/docs/api/v5/pins-analytics/).
- **Account metrics:** `GET /v5/user_account/analytics` returns date-ranged account metrics, including impressions, saves, Pin clicks, outbound clicks, and followers; daily granularity is available for supported date ranges. [Account analytics](https://developers.pinterest.com/docs/api/v5/user_account-analytics/).
- **Auth/review:** PostJr has `pins:read` and `user_accounts:read`, but not a separately named analytics scope. Access to analytics requires an eligible business account and Pinterest API access tier; app approval/review determines production access. [API access](https://developers.pinterest.com/docs/getting-started/), [Pin analytics](https://developers.pinterest.com/docs/api/v5/pins-analytics/).
- **Cost/limits/freshness:** No per-call fee is published. Pinterest applies app-tier rate limits; exact limits are returned/documented per endpoint and can change. **Unverified:** fixed rate numbers and a uniform metrics retention/freshness SLA. [Rate limits](https://developers.pinterest.com/docs/getting-started/rate-limits/).
- **Recommendation:** One per-Pin request, read only a recent window, and run account history as one date-range request per account.

### Reddit

- **Post metrics:** `GET /api/info?id=t3_...` accepts up to 100 fullname IDs. Listing/post objects provide `score`, `num_comments`, and `upvote_ratio`; score is net voting, not a like count. Reddit does not provide post views/impressions, saves, clicks, or watch time in the standard API. [API info endpoint](https://www.reddit.com/dev/api/#GET_api_info), [link submission object](https://www.reddit.com/dev/api/#fullnames).
- **Account metrics:** `/api/v1/me` gives current karma and account totals; there is no standard daily account analytics history endpoint. [Reddit API](https://www.reddit.com/dev/api/).
- **Auth/cost/limits:** PostJr requests `read` and `identity`, enough for authenticated read-only data. Reddit's documented free OAuth limit is **100 queries per minute per OAuth client ID**, averaged over a ten-minute window. No per-call price. [Rate limits](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Rate-Limits), [API terms](https://redditinc.com/policies/data-api-terms).
- **Freshness:** Score and comment count are mutable current values; the API publishes no refresh SLA or analytics history. [API info](https://www.reddit.com/dev/api/#GET_api_info).
- **Recommendation:** Batch 100 fullname IDs per request; do not call score “likes.” Poll only recent submissions.

### Discord

- **Post metrics:** Discord's message object has a `reactions` array with emoji and reaction `count`; `GET /channels/{channel.id}/messages/{message.id}` can read it, subject to channel permissions. This is reaction count, not views/impressions, shares, saves, clicks, or video analytics. One message per request. [Message resource](https://discord.com/developers/docs/resources/message#message-object), [Get channel message](https://discord.com/developers/docs/resources/message#get-channel-message).
- **Account metrics:** No social-account follower analytics or daily history for a Discord bot/channel. Server member count is not equivalent to post reach. [Guild resource](https://discord.com/developers/docs/resources/guild#guild-resource).
- **Auth/cost/freshness:** No per-call price. Existing bot permission `bot` does not automatically include `READ_MESSAGE_HISTORY`; ensure the bot has the channel permission. REST rate limits are route/bucket based. No view counts or history. [Permissions](https://discord.com/developers/docs/topics/permissions), [rate limits](https://discord.com/developers/docs/topics/rate-limits).
- **Recommendation:** No analytics polling unless reaction counts are a deliberate feature; if so, batch is not supported.

### Slack

- **Post metrics:** `reactions` attached to a message include reaction name and count. `conversations.history` returns channel messages, and `reactions.get` can read reactions on a message; neither provides impressions, view count, shares, saves, clicks, or watch time. `reactions.get` is one message per call. [Message object](https://api.slack.com/types/message), [reactions.get](https://api.slack.com/methods/reactions.get), [conversations.history](https://api.slack.com/methods/conversations.history).
- **Account metrics:** Slack has no public social-account follower or post analytics API; workspace/member counts are not post reach. [Web API methods](https://api.slack.com/methods).
- **Auth/cost/freshness:** PostJr requests `channels:history` / `groups:history`; reaction reads need `reactions:read`, which is not requested today. Slack does not charge per request; method rate tiers and special limits apply, including stricter limits for some non-Marketplace apps. [Scopes](https://api.slack.com/scopes), [rate limits](https://api.slack.com/apis/web-api/rate-limits).
- **Recommendation:** Skip analytics unless reaction counts are explicitly needed; add `reactions:read` only then.

### Telegram

- **Post metrics:** Telegram Bot API `Message` has optional `views` for channel posts and `forwards` on applicable messages; there is no likes/replies count analytics endpoint. Bots can receive channel updates and the `Message` object, but Bot API does not offer a general method to fetch arbitrary old channel posts by ID. One update/message at a time; no batch analytics endpoint. [Bot API Message](https://core.telegram.org/bots/api#message), [available methods](https://core.telegram.org/bots/api#available-methods).
- **Account metrics:** `getChatMemberCount` returns a current chat member count, not historical daily analytics. [getChatMemberCount](https://core.telegram.org/bots/api#getchatmembercount).
- **Auth/cost/freshness:** Uses the bot token; no extra scope or per-call fee. Bot API documents broadcast limits and flood-control responses, not a social analytics rate plan. Post views are optional and channel-only; no API freshness or retention SLA. [Bot FAQ / limits](https://core.telegram.org/bots/faq#my-bot-is-hitting-limits-how-do-i-avoid-this).
- **Recommendation:** Capture optional `views` only when Telegram includes them in a delivered update; do not poll, as no historical read endpoint exists.

## Comparison and recommendation

The “100 post read cost” is the direct API charge for fetching 100 posts once. It excludes app review, quota exhaustion costs, infrastructure, and account-level reads. For free/unpriced APIs, the table says so instead of implying a vendor guarantee of unlimited use.

| Network | Metrics we can get | Batch size | Extra scope/review | Cost per 100 posts read | Low-call read schedule |
|---|---|---:|---|---:|---|
| Bluesky | Likes, replies, reposts, quotes; no views | 25 | None; public AppView | No published per-call fee | Every 6–24h for first 7d; batches of 25 |
| Mastodon | Favourites, boosts, replies; account followers current | 1 | None beyond current read scopes; public reads often work | No published per-call fee | Daily for 7d; per-instance backoff |
| X | Likes, replies, reposts, quotes, bookmarks; owner-only impressions/video | 100 | Current read scopes; owner context for non-public metrics | **$0.50** | 1d, 3d, 7d, then stop or weekly within retention |
| Threads | Views, likes, replies, reposts, quotes, shares, profile insights | 1 | Already asks `threads_manage_insights` | No published per-call fee | Once after 48h, then weekly while recent |
| Instagram | Views/reach, likes/comments, shares/saves, interactions; account insights | 1 | Confirm Unified Login grant and App Review/Advanced Access | No published per-call fee | First read after 48h, then weekly, stop at 2y |
| LinkedIn personal | Approved post impressions/reactions/comments/reposts | 1 | Analytics product/permission and partner approval; current scope insufficient | No published per-call fee | Do not poll before entitlement; daily if approved |
| YouTube | Views/likes/comments; Analytics adds shares/watch time/daily reports | 50 | Extra `yt-analytics.readonly` for Analytics reports | 2 quota units / 100 IDs | Batch daily or weekly; 1 unit per request |
| TikTok | Views/likes/comments/shares; current profile stats | 20 | Add `video.list`, `user.info.stats`; app approval | No published per-call fee | Weekly after approval; batches of 20 |
| Pinterest | Impressions, saves, Pin/outbound clicks, eligible video stats | 1 | Eligible business account/API access tier | No published per-call fee | Weekly per Pin; one account history call/date range |
| Reddit | Score (net votes), comments, upvote ratio | 100 | Existing `read` scope | No published per-call fee | Daily for recent posts; 100 per request |
| Discord | Per-message emoji reaction counts only | 1 | Ensure channel read/history permission | No published per-call fee | Skip unless reactions are a feature |
| Slack | Per-message emoji reaction counts only | 1 | Add `reactions:read` | No published per-call fee | Skip unless reactions are a feature |
| Telegram | Optional channel post views; current chat member count | 1 update; no historical fetch | Bot token only | No published per-call fee | Capture webhook updates; do not poll history |

### Cheapest defensible polling strategy

1. Do not fetch analytics for every post forever. Store a last-read time and stop reads at a defined horizon. A seven-day horizon aligns with PostJr's existing engagement-gate life; Instagram explicitly retains insights longer, but that is a product choice rather than a reason to pay/read forever.
2. Batch by API and account: X 100, Bluesky 25, YouTube 50, TikTok 20, Reddit 100. Do not assume Meta, Mastodon, LinkedIn, Pinterest, Discord, or Slack have bulk post-insight reads.
3. Poll at most once shortly after metrics are likely to settle, then taper. For Instagram, wait at least 48 hours for delayed calculations. For Threads, use one call per post, so avoid rapid repeated polling. For Bluesky and Reddit, combine multiple workspace posts by account before sending the batch.
4. Read account-level history once per account and date range, not once per post. Prefer the platform's daily report endpoint where it exists.
5. Skip calls where the API does not expose useful analytics: Discord and Slack unless reaction counts are a requested feature; Telegram except for opportunistic channel-view capture. Do not poll Reddit for “likes,” since its score is net votes.
6. For X, calculate the actual cost from fetched resource count, not request count: a single call containing 100 IDs still costs $0.50 at the rate read on 2026-11-15. For YouTube, count calls/quota units instead: two 50-ID requests cost two units.

## Verification gaps

- LinkedIn personal post analytics access and the precise current permission/product remain **Unverified** for PostJr's app; do not infer it from organization analytics.
- TikTok's exact production rate numbers, metric refresh interval, and retention period were not confirmed from a stable official page.
- Pinterest's current numeric endpoint quotas and universal analytics freshness/retention were not confirmed.
- Bluesky, Mastodon, Threads, and X do not publish a general freshness SLA applicable to all post counters. The report avoids treating a counter's availability as a promised update time.
