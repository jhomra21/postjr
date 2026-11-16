# How Postiz does analytics (behaviour only)

Research date: 2026-11-15. Read-only. No PostJr file was changed.

- **Postiz source pin:** `gitroomhq/postiz-app` at `e0991b2f74eb22a6b0e1c686abd948896fac8717` (the same pin as `docs/research/postiz-verified.md`). Paths and line numbers are from that commit. Permalink base: `https://github.com/gitroomhq/postiz-app/blob/e0991b2f74eb22a6b0e1c686abd948896fac8717/`.
- **Postiz is AGPL-3.0.** This report describes behaviour only. It quotes no code beyond identifiers and URL paths.
- **Docs pages read:** [Analytics](https://docs.postiz.com/general/analytics.md), [Post actions and statistics](https://docs.postiz.com/general/posts/actions-and-stats.md), [Platform analytics API](https://docs.postiz.com/public-api/analytics/platform.md), [Post analytics API](https://docs.postiz.com/public-api/analytics/post.md), [CLI analytics](https://docs.postiz.com/cli/analytics.md), [MCP tools](https://docs.postiz.com/mcp/tools.md), [Configuration reference](https://docs.postiz.com/self-host/configuration/reference.md).
- **Where the docs and source disagree, the source wins** and the difference is listed in section 7.

## Summary

- Postiz shows two things: **account analytics** (a channel, over 7, 30 or 90 days, as a daily series) and **post statistics** (one post, as totals).
- **Nothing is stored for metrics.** There is no metrics table in the Prisma schema. Each page view calls the network. A Redis entry holds the answer for one hour in production.
- **No polling** for metrics. The only background work is token refresh.
- **No MCP or agent tool** reads analytics. The public REST API has two analytics GET routes. The CLI reads the same data (docs only; CLI source not read).
- **Eleven networks** return account analytics. **Ten** return per-post numbers. The docs say "10 of the 34 platforms" and then list 11.
- **Per-post range is ignored.** Of the nine per-post methods I traced, eight return one snapshot whatever the range. Pinterest uses its own fixed 89-day window. The 7/30/90 choice changes only the cache key. Instagram (Standalone) was not traced.
- **Known weak spots:** a page view can refresh a token before it reads the cache; empty results get cached for an hour; the Redis fallback never expires; hard-coded `percentageChange: 5` trend badges; a post-cache write that nothing reads.

## 1. What Postiz offers

### 1a. Account (channel) analytics

Source: each provider's `analytics(...)` method. The UI range is 7, 30 or 90 days where the platform allows it, per [docs](https://docs.postiz.com/general/analytics.md). The source enforces its own limits, noted below.

| Network | Metrics in source | Range honoured by source | Source |
| --- | --- | --- | --- |
| X | Impressions, likes, bookmarks, quotes, replies, retweets (summed over the account's own tweets in the window) | Yes, capped at 100 days | `x.provider.ts:1542-1630` |
| Threads | Views, likes, replies, reposts, quotes (daily) | Yes | `threads.provider.ts:734-760` |
| Instagram (Facebook Business) | Follower count, reach (daily); likes, views, comments, shares, saves, replies (totals) | Yes | `instagram.provider.ts:1251-1300` |
| Instagram (Standalone) | Delegates to the shared Instagram code | Passed through | `instagram.standalone.provider.ts:277-285` (not traced further) |
| Facebook Page | Media views, post engagements, daily follows | Yes | `facebook.provider.ts:1029-1085` |
| LinkedIn Page | Page statistics, follower statistics, share statistics (daily) | Yes | `linkedin.page.provider.ts:322-446` |
| TikTok | Followers, following, total likes, video count; "Views" and "Recent" likes, comments, shares summed over the latest 20 videos | **No.** The `date` argument is not used | `tiktok.provider.ts:1037-1170` |
| TikTok Business | Followers, following, total likes, videos; views | **No** | `tiktok.business.provider.ts:994-1089` |
| YouTube | Estimated minutes watched, average view duration and percentage, subscribers gained and lost, likes (daily) | Yes | `youtube.provider.ts:943-1030` |
| Pinterest | Pin click rate, impressions, pin clicks, engagement, saves (daily) | Yes, capped at 89 days | `pinterest.provider.ts:577-643` |
| Google My Business | Website clicks, call clicks, direction requests, desktop and mobile map impressions (daily) | Yes | `gmb.provider.ts:565-648` |

No account analytics: LinkedIn personal (`linkedin.provider.ts` has no `analytics` method; see issue #1680), Bluesky, Mastodon, Telegram, Discord, Reddit and the other providers. Dribbble has no account analytics either.

### 1b. Post analytics

Source: each provider's `postAnalytics(...)` method, called through `checkPostAnalytics`.

| Network | Metrics in source | Range used? | Source |
| --- | --- | --- | --- |
| X | Impressions, likes, retweets, replies, quotes (one tweet, snapshot) | No. Dated today, change 0 | `x.provider.ts:1632-1710` |
| Threads | Views, likes, replies, reposts, quotes (snapshot) | No | `threads.provider.ts:831-895` |
| Instagram | Views, reach, saves, likes, comments, shares (snapshot) | No | `instagram.provider.ts:1358-1420` |
| Instagram (Standalone) | Passed through | Passed through (not traced) | `instagram.standalone.provider.ts:286-300` |
| Facebook Page | Media views, reactions, clicks (snapshot). Video and reel posts use a separate `video_insights` path | No | `facebook.provider.ts:1086-1182` |
| LinkedIn Page | Share statistics and social-action counts (lifetime, no time interval) | No | `linkedin.page.provider.ts:447-520` |
| TikTok | Views, likes, comments, shares (snapshot) | No (`fromDate` unused) | `tiktok.provider.ts:1296-1370` |
| TikTok Business | Views, likes, comments, shares (snapshot) | No | `tiktok.business.provider.ts:1220-1290` |
| YouTube | Views, likes, comments, favourites (lifetime) | No | `youtube.provider.ts:1031-1108` |
| Pinterest | Impressions, pin clicks, outbound clicks, saves over a fixed 89-day window | **Fixed window**, UI range ignored | `pinterest.provider.ts:644-723` |
| Google My Business | Returns `[]` | n/a | `gmb.provider.ts:649-657` |
| Dribbble | Returns `[]` | n/a | `dribbble.provider.ts:231-238` |

The statistics modal sends the chosen range to `/analytics/post/...`. Because most methods ignore it, changing 7 to 30 days returns the same numbers, but the cache key changes and so the provider is called again.

### 1c. Metric sources in short

- Every metric is a label, a list of `{ total, date }` points and one `percentageChange` number. The type is `AnalyticsData` (`social.integrations.interface.ts:70-73`).
- Post-level metrics are one point, dated today.
- Several providers put `percentageChange: 5` in every account metric (X, Threads, Instagram, Facebook, LinkedIn Page). See section 6.

## 2. How the data is fetched

### 2a. Account analytics: on demand, cached for one hour

Path for a page view:

1. The analytics page calls `/integrations/list`, then for the chosen channel `GET /analytics/{integration.id}?date=N` (`apps/frontend/src/components/platform-analytics/platform.analytics.tsx:46`; `render.analytics.tsx:181`). SWR revalidates on mount only. `refreshInterval` is 0 and focus and reconnect revalidation are off (`render.analytics.tsx:187-195`; `platform.analytics.tsx:55-61`). **The page does not poll.**
2. `AnalyticsController.getIntegration` passes the request to `checkAnalytics` (`apps/backend/src/api/routes/analytics.controller.ts:16-23`).
3. `IntegrationService.checkAnalytics` (`libraries/nestjs-libraries/src/database/prisma/integrations/integration.service.ts:463-541`):
   1. Loads the channel. A non-social channel returns `[]`.
   2. **If the stored token has expired, refreshes it first.** This runs before the cache is read (lines 485-508). A failed refresh returns `[]`. A refresh that returns no token disconnects the channel.
   3. Reads Redis key `integration:{org}:{channel}:{days}` (line 510). A hit returns at once.
   4. On a miss, calls the provider's `analytics(internalId, token, days)` (line 519).
   5. Writes the result with a TTL. **TTL is 1 second when `NODE_ENV` is unset or `development`, otherwise 3600 seconds** (lines 524-531).
   6. If the provider throws `RefreshToken`, retries once with a forced refresh (lines 533-536). Any other error is swallowed and returns `[]`, which is not cached (line 540).
4. If the provider has a `refreshWait` flag (LinkedIn and LinkedIn Page, `linkedin.provider.ts:76`, `linkedin.page.provider.ts:27`), the request sleeps 10 seconds after a refresh (lines 501-503).

**Successful empty results are cached.** Step 5 writes whatever the provider returns, including `[]`. X, Threads and TikTok catch their own errors and return `[]` (`x.provider.ts:1626-1629`, `threads.provider.ts:887-892`, `tiktok.provider.ts:1364-1366`). So a failed call turns into an empty chart for an hour in production. Facebook avoids this on purpose: it throws so the empty result is not cached (`facebook.provider.ts:1049-1053`).

### 2b. Post analytics: on demand, the cache is write-only

1. `GET /analytics/post/{postId}?date=N` goes to `PostsService.checkPostAnalytics` (`analytics.controller.ts:25-32`; `libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts:315-398`).
2. A post with no `releaseId` returns `[]`. A release ID of `missing` returns `{ missing: true }` (lines 321-328).
3. Same token refresh as the account path (lines 340-363).
4. **The cache read is commented out** (lines 365-370). The write still happens (lines 381-388), with the same TTL rule. Nothing reads it, so every page view calls the network.
5. `resolveRelease` runs first. It can map a publish ID to a public post ID. Only TikTok and TikTok Business implement it (`social.integrations.interface.ts:37`; `tiktok.provider.ts:489,499,1214`; `tiktok.business.provider.ts:508,519,1152`). It writes the resolved ID back to the post (`posts.service.ts:201-240`).
6. Calls the provider's `postAnalytics`. A `RefreshToken` error retries once with a forced refresh (lines 391-394). Other errors are logged and return `[]` (lines 395-398).

### 2c. Redis

- Redis is `ioRedis` (`libraries/nestjs-libraries/src/redis/redis.service.ts:39-44`). It uses a real Redis when `REDIS_URL` is set.
- **Without `REDIS_URL`, a `MockRedis` class is used.** It is an in-process `Map`. Its `set` ignores the `EX` argument, and its `expire` does nothing (`redis.service.ts:4-33`). So without Redis, cached analytics never expire until the process restarts, and the cache is not shared between instances.
- The docs list no Redis requirement on the analytics page. Whether the official Compose file sets `REDIS_URL` was **Unverified** in this pass.

### 2d. Database

- The Prisma schema has no model for analytics or metrics. The only `metric` match is in the Mastra tables (`libraries/nestjs-libraries/src/database/prisma/schema.prisma`).
- Stored per channel: tokens, `tokenExpiration`, `refreshNeeded`. Stored per post: `releaseId`, `releaseURL`. No numbers are kept.

### 2e. Polling and background jobs

- No job reads metrics on a schedule. The earlier note (`docs/research/postiz-comparison.md`, section 9) says a long-lived token workflow runs per channel. That workflow is not re-read here.
- The only other background work is the token refresh. The refresh service writes new tokens back to the channel (`libraries/nestjs-libraries/src/integrations/refresh.integration.service.ts:20-46`).

## 3. Which network endpoints each method calls

Calls per page view, from the code. "Per post" means one `postAnalytics` call.

| Network | Account: calls per view | Post: calls per view | Notes |
| --- | --- | --- | --- |
| X | `GET` user timeline in pages of 100 over the window, recursive while a full page comes back (`loadAllTweets`, `x.provider.ts:1506-1540`). Then one tweet lookup with **every** tweet ID in one call, not chunked (`x.provider.ts:1577-1582`) | One single-tweet lookup (`x.provider.ts:1654`) | X bills per read (earlier note). A window with more than 100 tweets sends more than 100 IDs in one lookup. The `catch` then returns `[]`. PR #2030 (chunking) was closed without a merge. |
| Threads | One `threads_insights` call, all metrics, daily period (`threads.provider.ts:742-744`) | One `insights` call per post (`threads.provider.ts:841-843`) | Per post, a loop over the returned metrics in memory, not over the network. |
| Instagram (FB Business) | Two insights calls: follower count and reach; then likes, views, comments, shares, saves, replies (`instagram.provider.ts:1261-1269`) | One media insights call (`instagram.provider.ts:1370-1372`) | Host depends on the account type. |
| Instagram (Standalone) | Delegates | Delegates | Not traced. |
| Facebook Page | One page insights call (`facebook.provider.ts:1043-1045`) | One post insights call (`facebook.provider.ts:1112-1114`). Videos and reels take a separate path (`:1104`) | Video path adds calls. Count not traced. |
| LinkedIn Page | Three calls with time intervals: page statistics, follower statistics, share statistics (`linkedin.page.provider.ts:330-367`) | Two calls: share statistics without a time interval, then social actions (`:456-480`) | `refreshWait`, so a 10-second sleep after a refresh. |
| TikTok | User info (`tiktok.provider.ts:1046-1047`); video list of 20 (`:1096-1106`); video query for those 20 (`:1115-1127`) | One video query filtered to one ID (`:1306-1320`) | Token expiry is set to 23 hours by hand (`:334,416`), so a refresh is due on read about once a day. |
| TikTok Business | User info (`tiktok.business.provider.ts:1003-1018`), then a per-video total (video calls not traced in detail) | One video query (`:1229-1241`) | |
| YouTube | One YouTube Analytics reports query, daily (`youtube.provider.ts:956-960`) | One `videos.list` call (`:1045`) | |
| Pinterest | One account analytics call over at most 89 days (`pinterest.provider.ts:591-592`) | One pin analytics call per post (`:656-657`) | |
| GMB | One time-series call (`gmb.provider.ts:580-581`) | None | |
| Dribbble | None | None | |

**Per-day loops:** none. Each account read is one or a few calls covering the whole window. The only loop over the network is X's timeline pagination.

**Extra calls on read:**

- Expired token: one refresh call before the read (`integration.service.ts:485-508`; `posts.service.ts:340-363`).
- TikTok post analytics: a publish-ID resolve call on every read (`posts.service.ts:215-221`). The database is written only when the ID changes (`:222-240`). The network cost of the resolve call was not traced.
- LinkedIn and LinkedIn Page: a 10-second sleep after a refresh (`integration.service.ts:501-503`; `posts.service.ts:356-358`).
- Facebook video posts: a second call path (`facebook.provider.ts:1104`).

## 4. Public API, CLI and MCP

### 4a. Public REST API

| Route | Handler | Source |
| --- | --- | --- |
| `GET /public/v1/analytics/{integration}?date=N` | `getAnalytics` calls `checkAnalytics` | `apps/backend/src/public-api/routes/v1/public.integrations.controller.ts:673-680` |
| `GET /public/v1/analytics/post/{postId}?date=N` | `getPostAnalytics` calls `checkPostAnalytics` | same file, `:683-690` |

- These are the same functions the web app uses, so they have the same cache and refresh behaviour.
- `{integration}` is the integration ID, not the channel type or name ([docs](https://docs.postiz.com/public-api/analytics/platform.md)).
- The docs say a `404` means the channel was disconnected and an empty payload means the network returned nothing ([docs](https://docs.postiz.com/public-api/analytics/platform.md)).
- **Rate limits:** the OpenAPI text says 30 requests per hour for the whole API ([OpenAPI](https://docs.postiz.com/public-api/analytics/platform.md)). The source throttler only counts `POST` to `/public/v1/posts` and public comment `POST`s (`libraries/nestjs-libraries/src/throttler/throttler.provider.ts:14-21`). **GET analytics are not counted by that guard.** Production behaviour was **Unverified**.

### 4b. CLI

- `postiz analytics:platform <integration-id> -d N` and `postiz analytics:post <post-id> -d N`, default 7 days ([docs](https://docs.postiz.com/cli/analytics.md)).
- The CLI source was **not read** in this pass. The docs say the CLI reads the same data as the public API.

### 4c. MCP and agent tools

- **No analytics tool.** `libraries/nestjs-libraries/src/chat/tools/tool.list.ts` registers 22 tool classes (lines 25-46). A search of `libraries/nestjs-libraries/src/chat/tools/*.ts` for `analytic`, `insight` and `metric` found nothing.
- The MCP tools reference lists no analytics tool ([docs](https://docs.postiz.com/mcp/tools.md)).
- Analytics is on the REST API only. An agent with an API key can call it. An agent using MCP cannot.

## 5. Known problems (GitHub)

Search: `repo:gitroomhq/postiz-app analytics` returns 164 items. All 164 were read by title and state. A second search for `analytics rate` returned 22 items, none about analytics rate limits.

**Rate limits and cost:** no issue about analytics rate limits or cost was found. The closest items are PR #2429 (token refreshes on read) and PR #2030 (X lookups above 100 IDs).

### 5a. The ten most relevant

| # | Item | State and date | Why it matters |
| --- | --- | --- | --- |
| 1 | [PR #2429](https://github.com/gitroomhq/postiz-app/pull/2429): store the TikTok token expiry TikTok returns, capped at 2 hours, instead of 23 hours | Open, 2026-11-13 | With a 23-hour stored expiry, analytics skip the refresh and return nothing for up to 21 hours. Per the PR, TikTok's notice sets its 2-hour token change for 2026-12-01. |
| 2 | [Issue #2055](https://github.com/gitroomhq/postiz-app/issues/2055): TikTok analytics stuck on "Refresh Channel" after reconnect (Cloud) | Open, 2026-09-09 | A reconnect does not clear the analytics refresh gate. |
| 3 | [PR #2180](https://github.com/gitroomhq/postiz-app/pull/2180): resolve the public post ID for `FILE_UPLOAD` publish IDs in post analytics | Closed, merged 2026-09-30 | Per-post TikTok numbers were empty for file uploads. The resolve method is `resolveReleaseId` (`tiktok.provider.ts:1214`). Related: [#2007](https://github.com/gitroomhq/postiz-app/pull/2007) and [#2186](https://github.com/gitroomhq/postiz-app/pull/2186) (merged 2026-10-02). |
| 4 | [Issue #1470](https://github.com/gitroomhq/postiz-app/issues/1470): TikTok per-post analytics endpoint always returns `[]` | Closed, 2026-04-27 | Empty data. The same cause as #3. |
| 5 | [Issue #1911](https://github.com/gitroomhq/postiz-app/issues/1911): `percentageChange` hard-coded to 5 in Facebook, Instagram, Threads and LinkedIn Page | Open, 2026-08-17 | Wrong numbers on the trend badge. Still in source (section 6). |
| 6 | [PR #1970](https://github.com/gitroomhq/postiz-app/pull/1970): remove the hard-coded 5% trend badge from provider analytics | Closed, merged 2026-08-27 | The source at `e0991b2` still sends `5` from X, Threads, Instagram, Facebook and LinkedIn Page. Either the change did not reach these lines or was reverted. **Unverified which.** Earlier attempt: [PR #1327](https://github.com/gitroomhq/postiz-app/pull/1327), closed. |
| 7 | [Issue #2056](https://github.com/gitroomhq/postiz-app/issues/2056): YouTube 7-day analytics miss recent posts (stale platform rollup) | Open, 2026-09-09 | Wrong numbers, Cloud. The cause was not traced. The YouTube account method makes one daily report query (`youtube.provider.ts:956-960`). |
| 8 | [Issue #2299](https://github.com/gitroomhq/postiz-app/issues/2299): Facebook and Instagram page-token channels flagged "refresh needed" after 59 days; Instagram status polling uses the expiring user token | Open, 2026-10-21 | Channel analytics stop for reasons the user cannot see. |
| 9 | [PR #2030](https://github.com/gitroomhq/postiz-app/pull/2030): chunk IDs to at most 100 per X `tweets` analytics call | Closed, not merged, 2026-09-05 | The source still sends all IDs in one call (`x.provider.ts:1577-1582`). The related [PR #1766](https://github.com/gitroomhq/postiz-app/pull/1766) (paging by `next_token` instead of page size) is also closed, not merged. |
| 10 | [PR #1927](https://github.com/gitroomhq/postiz-app/pull/1927): log swallowed provider errors instead of silent empty arrays | Closed, not merged, 2026-08-19 (6 comments) | The source still returns `[]` from the X, Threads and TikTok `catch` blocks. The cache then stores the empty result. |

### 5b. Other relevant items

- [Issue #1680](https://github.com/gitroomhq/postiz-app/issues/1680): LinkedIn personal profile analytics via `memberCreatorPostAnalytics`. Open, 2026-07-06. Not implemented (no method in `linkedin.provider.ts`). Needs a new scope, `r_member_postAnalytics`, per the issue body.
- [Issue #1367](https://github.com/gitroomhq/postiz-app/issues/1367): analytics for Telegram and Bluesky. Open, 2026-04-02. Not implemented. [PR #1380](https://github.com/gitroomhq/postiz-app/pull/1380) and [PR #1824](https://github.com/gitroomhq/postiz-app/pull/1824) (Bluesky) are closed; merge status not checked.
- [PR #2098](https://github.com/gitroomhq/postiz-app/pull/2098): Facebook surfaces Graph errors instead of caching an empty result. Closed, merged 2026-09-22. This is the reason for the throw at `facebook.provider.ts:1049-1053`.
- [Issue #1609](https://github.com/gitroomhq/postiz-app/issues/1609): Facebook post analytics silently broken by deprecated metrics (closed, 2026-06-17).
- [Issue #1436](https://github.com/gitroomhq/postiz-app/issues/1436) and [PR #1437](https://github.com/gitroomhq/postiz-app/pull/1437): Instagram values shown at twice the real value. Both closed. Merge status of #1437 not checked.
- [Issue #1629](https://github.com/gitroomhq/postiz-app/issues/1629): analytics page crashed after a token refresh (closed, 2026-06-23).
- [PR #1725](https://github.com/gitroomhq/postiz-app/pull/1725): analytics methods switched from the posting `fetch` wrapper (which sleeps and retries) to plain `fetch`. Merged 2026-07-15.
- [Issue #1351](https://github.com/gitroomhq/postiz-app/issues/1351): YouTube keeps asking to refresh the channel (closed, 17 comments).

## 6. Weak points a leaner design could avoid

1. **Every cold page view calls the network.** Cost grows with views, not with channels. The one-hour cache helps repeat views only. A daily snapshot job per channel would make the cost fixed: calls per channel per day, served from storage.
2. **Empty results are cached.** A provider that catches its own error returns `[]`, and `checkAnalytics` caches it for an hour in production (`integration.service.ts:524-531`). Failures should throw, and only successes should be cached. Facebook already does this.
3. **Redis fallback never expires.** Without `REDIS_URL` the in-process mock ignores TTLs (`redis.service.ts:4-33`). A self-hosted install without Redis keeps old analytics until restart. Fail fast, or refuse to start without a real store.
4. **Post cache is written but never read** (`posts.service.ts:365-388`). It costs a write per view and suggests caching that does not happen. Remove it, or use it.
5. **Range is ignored for post metrics.** Eight of the nine post methods I traced return one snapshot whatever the range. Pinterest uses its own window. The UI still offers 7, 30 and 90 days, so the user pays for three calls that give one answer. Show one number, or store the series.
6. **Token refresh runs before the cache check** (`integration.service.ts:485-510`). A cached page can still spend a network call on a refresh. A TikTok channel with a 23-hour stored expiry refreshes about once a day on read. Refresh in a background job, not on a page view.
7. **Sleep in the request path.** `refreshWait` holds the HTTP request for 10 seconds (`integration.service.ts:501-503`). Move the refresh out of the request.
8. **Hard-coded trend numbers.** `percentageChange: 5` is sent as a real change in five providers, and the UI draws a trend badge whenever the field is set (`render.analytics.tsx:89-90`). A missing prior period should be `null`, not 5.
9. **X makes more reads than it needs.** The account view pages through the whole window, then looks up every tweet ID in one call (not chunked). Per-post calls are one per post. X bills per read, and this account path makes the most calls of any account method traced here. Store tweet IDs once, look them up in batches of at most 100, and skip re-reading tweets that are already counted.
10. **Per-post reads are not batched.** TikTok's video query accepts a list, but Postiz sends one ID per call (`tiktok.provider.ts:1314-1318`). Batch per channel per run.
11. **TikTok account "Recent" totals are not a range.** They sum the 20 latest videos, dated today, but the label reads like a total for the period. Label them honestly, or store per-video snapshots.
12. **Silent empty states.** Most failures look like "no data" (the docs say so for Google My Business: [docs](https://docs.postiz.com/public-api/analytics/platform.md)). A leaner design would return an error code and reason, and show the reconnect state from the stored flag, not from an empty chart.
13. **Stale data by design.** Up to one hour in production. The page does not refresh while open (`render.analytics.tsx:187-195`). That is a reasonable choice, but it should be stated in the UI.
14. **Network windows are the only history.** Postiz keeps nothing, so a network that limits its window (Pinterest 89 days, X 100 days, YouTube as the platform returns it) loses data past that window. A snapshot store keeps history the network drops. That is a trade-off to weigh against storage.

## 7. Docs vs source

| Claim in docs | Source at `e0991b2` | Note |
| --- | --- | --- |
| "Only 10 of the 34 platforms report analytics." | 11 account-level methods are implemented (table 1a) | The docs' own table lists 11. |
| Per-post metrics for Google My Business and Dribbble | Both `postAnalytics` return `[]` (`gmb.provider.ts:649-657`, `dribbble.provider.ts:231-238`) | Docs are wrong, or the feature was removed. |
| Per-post statistics over 7, 30 or 90 days | Range ignored by eight of the nine traced methods (section 1b) | Pinterest uses a fixed 89-day window. Instagram (Standalone) not traced. |
| Public API: 30 requests per hour | Guard counts only `POST` posts and public comments (`throttler.provider.ts:14-21`) | Not applied to GET analytics in source. Production unverified. |
| Post analytics for a post shows its metrics | Cache read commented out (`posts.service.ts:365-370`) | Behaviour is correct, but the cache write is dead code. |

## 8. Implications for PostJr (brief)

- `docs/research/postiz-gaps-and-bugs.md` lists analytics as effort "L" and "six supported networks". This pass confirms that Postiz's account views are live reads with a one-hour cache, and that its post numbers are one snapshot with no range.
- A PostJr design with a daily snapshot per channel would avoid items 1, 2, 5 and 6 above. It would also need to store what it reads.
- Analytics is not in PostJr's agent parity table (`docs/research/postiz-comparison.md`, "Agent parity"). If it is added, the decision should say whether agents get it too. Postiz offers it on REST but not on MCP.

## Unverified

- X's per-read billing and the limit of 100 IDs per lookup. The limit is from PR #2030's title. Not checked against X's documentation in this pass.
- The Postiz CLI source. Its behaviour is taken from the docs only.
- Instagram (Standalone) analytics beyond its delegating methods.
- Whether the official Docker Compose sets `REDIS_URL`.
- Production behaviour of the public API throttle on GET analytics (source vs the 30-per-hour docs).
- Whether PR #1970's change was reverted or never reached the five providers. Source at `e0991b2` still sends `5`.
- Facebook video-post call count (not traced).
- Whether the statistics modal's default range is 7 days (the modal's state default was not read).

## Sources

- Postiz source, `e0991b2f74eb22a6b0e1c686abd948896fac8717` (raw files fetched 2026-11-15 from `raw.githubusercontent.com`):
  - `apps/backend/src/api/routes/analytics.controller.ts`
  - `apps/backend/src/public-api/routes/v1/public.integrations.controller.ts`
  - `libraries/nestjs-libraries/src/database/prisma/integrations/integration.service.ts`
  - `libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts`
  - `libraries/nestjs-libraries/src/integrations/refresh.integration.service.ts`
  - `libraries/nestjs-libraries/src/integrations/social/*.provider.ts` (analytics methods only)
  - `libraries/nestjs-libraries/src/integrations/social/social.integrations.interface.ts`
  - `libraries/nestjs-libraries/src/redis/redis.service.ts`
  - `libraries/nestjs-libraries/src/throttler/throttler.provider.ts`
  - `libraries/nestjs-libraries/src/chat/tools/tool.list.ts` and the other `chat/tools/*.ts` files
  - `libraries/nestjs-libraries/src/database/prisma/schema.prisma`
  - `apps/frontend/src/components/platform-analytics/*.tsx`, `apps/frontend/src/components/launches/statistics.tsx`
- Postiz docs: [llms.txt index](https://docs.postiz.com/llms.txt), and the pages listed at the top, read 2026-11-15.
- GitHub: issue and PR search `https://api.github.com/search/issues?q=repo:gitroomhq/postiz-app+analytics` (164 items), read 2026-11-15. PR state and merge dates from `https://api.github.com/repos/gitroomhq/postiz-app/pulls/{n}`.
- Earlier PostJr notes: `docs/research/postiz-comparison.md`, `docs/research/postiz-verified.md`, `docs/research/postiz-gaps-and-bugs.md`.
