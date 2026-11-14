# Postiz and PostJr: how each calls the networks

Research date: 2026-11-14. Report only; no app code changed.

- **Postiz** was read at `gitroomhq/postiz-app` commit `99c2bad0ae311b6169b04e0971b85759d999bd25` (AGPL-3.0: behaviour only, nothing copied). Paths below are relative to that repo.
- **PostJr** was read at this worktree's base commit (caa5c60). Paths are relative to this repo.
- Network API doc links come from the code comments and the vendors' public docs. I did not re-fetch each page in this pass; check the page before acting on a row marked "verify".
- Earlier comparisons are in `docs/research/postiz-verified.md` and `docs/research/postiz-gaps-and-bugs.md`. This file does not repeat them.

## What Postiz actually does (summary)

| Topic | Postiz behaviour | Where |
| --- | --- | --- |
| Scheduling | One Temporal workflow per post: sleep until `publishDate`, post, post the comments (thread items) in order, then run follow-ups | `apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.2.ts:166-173,425-593` |
| Retry policy | Mutating activities run once (`maximumAttempts: 1`); a timeout is "unconfirmed", never retried. Read-only status checks retry 3 times. Token refresh then repeat, up to 5 loops | same file `:83-92,250-307,433-579` |
| Pending media | `postPending`, then `checkPostStatus` every 20 s up to 90 checks (~30 min), then `finalizePost` | same file `:118,334-422` |
| Rate limits | No reading of reset headers. On 429 or "Rate limit": sleep 5 s, retry up to 3 times, then `BadBody`. Concurrency is capped per provider as Temporal worker slots (`maxConcurrentJob`: X 10, Bluesky 6, Threads 20, LinkedIn 8, Reddit 1, Instagram 400), a global cap, not per account | `libraries/nestjs-libraries/src/integrations/social.abstract.ts:612-708`; `.../temporal/temporal.module.ts:57-73`; `.../social/x.provider.ts:86` |
| Error taxonomy | `RefreshToken`, `Disconnect`, `BadBody`; each provider maps response text to them in `handleErrors` (substring match on the body) | `social.abstract.ts:66-148`; `x.provider.ts:152-300` |
| Token refresh | One long-lived workflow per channel sleeps until `tokenExpiration`, then refreshes, in a loop. TikTok sets `expiresIn` to 23 h by hand | `apps/orchestrator/src/workflows/refresh.token.workflow.ts:14-55`; `.../social/tiktok.provider.ts:334` |
| "Plugs" (auto actions) | A decorator (`@Plug`) declares an action with `runEveryMilliseconds: 21600000` (6 h) and `totalRuns: 3`. After the post is published, the workflow queues the runs at 6 h, 12 h and 18 h. Each run reads the post's like count and acts once it reaches a threshold: repost it, or reply to it with a saved text. The first success removes the remaining runs | `libraries/helpers/src/decorators/plug.decorator.ts`; `post.workflow.v1.1.2.ts:608-704`; `.../integration.service.ts:751-786` |
| "Post plugs" | "Add re-posters": after publishing, other connected accounts repost the post after a delay | `x.provider.ts:347-377`; `.../posts.service.ts:826-866` |
| Trigger detection | Polling only, from the workflow timer. No inbound webhooks from any network. No reading of comments anywhere | grep of `libraries/nestjs-libraries/src/integrations/social` for comment reads: none; the only comment calls are writes |
| Comments | Thread items after the first are posted as replies (X, Bluesky, Mastodon, Threads) or comments (Instagram, Facebook, LinkedIn `socialActions`) | `x.provider.ts:1441-1504`; `bluesky.provider.ts:813-846`; `linkedin.provider.ts:785-819`; `instagram.provider.ts:1195` |
| Repeat | Child workflow started after the delay `intervalInDays` minus the time the publish took | `post.workflow.v1.1.2.ts:623-633,706-726` |

Postiz does **not** read comments or replies, and does **not** answer someone else's comment. Its "auto plug" is the same idea as PostJr's `minLikes` gate, with the reply written on the network instead of saved as a later thread part.

## Verdict key

- **same**: equivalent behaviour.
- **PostJr better**: PostJr handles something Postiz does not.
- **PostJr missing**: Postiz has it, PostJr does not.
- **PostJr risky**: PostJr does it in a way that may break, cost too much, or break a vendor rule.

## Per-feature comparison

### 1. Post (create)

| Net | Postiz (endpoint, cadence) | PostJr | Verdict | Action |
| --- | --- | --- | --- | --- |
| X | OAuth 1.0a through `twitter-api-v2`, token stored as `key:secret`, never expires; `POST https://api.x.com/2/tweets` (`x.provider.ts:448-468,1315`). Duplicate is a `bad-body` (`:196-223`) | OAuth 2.0 PKCE, scopes `tweet.read tweet.write users.read offline.access media.write` (`x.ts:53`); `POST /2/tweets` once; a lost answer waits, then looks in `GET /2/users/:id/tweets` (`x.ts:266-284,372-377,453-481`) | PostJr better (no blind retry, no 1.0a) | None. Optional: `reply_settings`, `made_with_ai`, `paid_partnership` fields that Postiz sends (`x.provider.ts:1473-1476`); PostJr has none of them |
| Threads | `POST /me/threads` then `threads_publish`, status checked in `checkPostStatus` (`threads.provider.ts:194-229,394,555-641`). No publishing-limit read | Same two calls; reads `GET /me/threads_publishing_limit` first (`threads.ts:162-166`); status check before publish (`threads.ts:111-131`) | PostJr better | None |
| Instagram | Container, status poll, publish; supports STORIES, REELS, VIDEO, carousel, cover/thumb (`instagram.provider.ts:677-707,800-820,1048`); Graph `v25.0` (`facebook.provider.ts:27`) | Container, status poll, publish; image, carousel, REELS only (`instagram.ts:211-250`); pinned `v27.0` (`instagram.ts:54`) | PostJr risky (version) | Verify `v27.0` against Meta's [version table](https://developers.facebook.com/docs/graph-api/changelog/versions); Postiz uses `v25.0`. Stories not offered: product choice |
| LinkedIn | `POST /rest/posts`, `LinkedIn-Version: 202601`, `X-Restli-Protocol-Version: 2.0.0` (`linkedin.provider.ts:762-782`); personal and page providers | Same endpoint, version `202610`, header present (`linkedin.ts:55,188-194,221-253`); personal profile only | same | None. Pages are out of scope today |
| Bluesky | `agent.post` with `RichText.detectFacets` (`bluesky.provider.ts:629,670`). Logs in with the stored app password on each plug run (`:877,938`) | `createRecord` with a TID rkey saved first, own facets, mentions resolved through the AppView (`bluesky.ts:169-190,233-254,366-383`). Stores only JWTs, never the password | PostJr better | None |
| Mastodon | `POST /api/v1/statuses` with `Idempotency-Key` built from post id (`mastodon.provider.ts:271-276,371-381`) | Same, key per attempt, 55 min replay window (`mastodon.ts:8-9,232-244,294-321`); `visibility` fixed to `public` (`mastodon.ts:237`) | same | Optional: let a post choose visibility and language |
| TikTok | Video and photo; `DIRECT_POST` or inbox `UPLOAD`; privacy defaults to `PUBLIC_TO_EVERYONE` when unset (`tiktok.provider.ts:557-600`) | Video only, Direct Post, privacy has no default, creator_info read before each post (`tiktok.ts:379-429`) | PostJr better on rules; PostJr missing photo and inbox | See finding 8. [Content Sharing Guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines) |

### 2. Media

| Net | Postiz | PostJr | Verdict | Action |
| --- | --- | --- | --- | --- |
| X | v2 chunked upload: `media/upload/initialize`, `append` in 1 MB pieces, `finalize`, status (`x.provider.ts:581-648`) | Same v2 flow, 4 MiB segments, one queue message each, `STATUS` poll honouring `check_after_secs` (`x.ts:287-353`); alt text via `POST /2/media/metadata` (`x.ts:250`) | same | None. [Media upload](https://docs.x.com/x-api/media/introduction) |
| Threads / Instagram | Meta fetches a public URL (`image_url`, `video_url`); poll container status | Same, from expiring public links (`threads.ts:172-187`, `instagram.ts:226-241`) | same | None |
| LinkedIn | `rest/images` and `rest/videos` | `initializeUpload`, PUT, multipart ETags, `finalizeUpload`, status poll (`linkedin.ts:201-218,256-319`). Images wait a fixed 5 s (`linkedin.ts:61`) | same | None |
| Bluesky | `uploadBlob`, video through `video.bsky.app` (`bluesky.provider.ts:82-121`) | Same, with job poll every 5 s (`bluesky.ts:331-356,390-409`) | same | None |
| Mastodon | `POST /api/v2/media`, 202 means processing, poll `/api/v1/media/:id` (`mastodon.provider.ts:227,299`) | Same (`mastodon.ts:181-227`) | same | None |
| TikTok | `FILE_UPLOAD` for video, `PULL_FROM_URL` for photos (`tiktok.provider.ts:877-898`) | `FILE_UPLOAD` chunks (`tiktok.ts:304-333`) | PostJr missing photos | See finding 8 |

### 3. Threads and replies (later parts)

| Net | Postiz | PostJr | Verdict | Action |
| --- | --- | --- | --- | --- |
| X | `reply.in_reply_to_tweet_id` = previous part (`x.provider.ts:1463-1472`) | Same (`x.ts:272`) | same | None |
| Threads | `reply_to_id` on a new container (`threads.provider.ts:281,333,368`) | Same (`threads.ts:170`); scope `threads_manage_replies` (`threads.ts:44`) | same | None. [Reply management](https://developers.facebook.com/docs/threads/reply-management) |
| Bluesky | Reply root and parent read from the parent record (`bluesky.provider.ts:813-827`) | Root and parent fetched with `getRecord` for each part (`bluesky.ts:212-230`) | same | Two extra reads per part. Fine at this volume |
| Mastodon | `in_reply_to_id` (`mastodon.provider.ts:494`) | Same (`mastodon.ts:237`) | same | None |
| Instagram | Comment on the post (`instagram.provider.ts:1195`) | Comment on the root post (`instagram.ts:122-131`), needs `instagram_manage_comments` | same | None. [Comment moderation](https://developers.facebook.com/docs/instagram-platform/comment-moderation) |
| LinkedIn | Personal and page comments through `rest/socialActions/{urn}/comments`, version `202306` (`linkedin.provider.ts:785-819`), scopes include only `w_member_social` for personal (`:66-74`) | None: `THREADS` and `COMMENTS` exclude LinkedIn because comments need `w_member_social_feed` (`networks.ts:23-34`) | PostJr missing, by design | Verify against the [Comments API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/comments-api). Postiz's call may fail for new apps; do not copy it without a live test |
| TikTok | No thread concept | None | same | TikTok has no comment-write API |

### 4. First comment

PostJr has no separate "first comment" field: a thread part is a comment on Instagram, a reply elsewhere. Postiz is the same (the first extra item). Verdict **same** on all networks. Agents set it with `thread[0]` (`packages/domain/src/api.ts:150-159`).

### 5. Read comments and replies

| Net | Postiz | PostJr | Verdict | Action |
| --- | --- | --- | --- | --- |
| All | None (no read endpoint in any provider) | None. Only counts: `likes` and `replies` through `counts` / `countsMany` (`packages/providers/src/adapter.ts:111-134`) | same (both lack it) | If wanted, scopes are: Threads `threads_read_replies` ([docs](https://developers.facebook.com/docs/threads/reply-management)); Instagram `instagram_manage_comments` ([docs](https://developers.facebook.com/docs/instagram-platform/comment-moderation)) plus webhooks; X `tweet.read` and per-read billing ([rate limits](https://docs.x.com/x-api/fundamentals/rate-limits)); Bluesky `app.bsky.feed.getPostThread`; Mastodon `GET /api/v1/statuses/:id/context` ([docs](https://docs.joinmastodon.org/methods/statuses/)). LinkedIn needs `r_member_social_feed`, which is partner-only |

### 6. Reply to someone's comment, auto-reply

None in either product. Postiz's `autoPlugPost` replies to the owner's own post, not to a commenter (`x.provider.ts:404-434`, `threads.provider.ts:825-868`, `bluesky.provider.ts:926-970`, `linkedin.page.provider.ts:683-730`). PostJr's equivalent is `minLikes` on a later part (see 7). Verdict **same**; the missing piece for both is a trigger that reacts to someone else's comment. Event-based detection would need Meta webhooks (`comments`, `mentions` fields: [Instagram webhooks](https://developers.facebook.com/docs/instagram-platform/webhooks), Threads webhooks) and polling for X, Bluesky and Mastodon.

### 7. Trigger-based follow-ups

| Aspect | Postiz | PostJr | Verdict |
| --- | --- | --- | --- |
| Trigger | Likes at or above a number | `minLikes` or `minReplies` on a later part, either one starts it (`packages/domain/src/networks.ts:52-76`, `api.ts:140-147`) | PostJr better (replies too) |
| Cadence | 3 looks at 6 h, 12 h, 18 h (`post.workflow.v1.1.2.ts:609-621`) | 2, 5, 15, 30, 60 min, hourly to 6 h, then every 6 h, 7 days (about 36 looks) (`networks.ts:59-68`) | PostJr denser; costs more reads (see finding 10) |
| Calls | X `GET /2/tweets/:id/liking_users` and reads `meta.result_count`, which is one page, so a threshold above one page (up to 100) can never be reached (`x.provider.ts:335-338`); Threads `insights?metric=likes` (`threads.provider.ts:830-840`); Bluesky `getPostThread` after a fresh `createSession` (`bluesky.provider.ts:877-888`); LinkedIn page `socialActions` (`linkedin.page.provider.ts:610-627`) | X `GET /2/tweets?ids=` batched up to 100, `public_metrics` (`x.ts:501-509`); Threads `insights` (`threads.ts:232-240`); Instagram media fields (`instagram.ts:302-306`); Bluesky `getPosts` (`bluesky.ts:449-460`); Mastodon status (`mastodon.ts:337-346`) | PostJr better |
| Dedupe | In the workflow's in-memory list; an activity retry after a success that returned an error repeats the reply or repost (up to 3 tries, 2 min apart) | Each part is a state-machine step; the `publication_part` insert is `ON CONFLICT DO NOTHING`, the claim is fenced by token (`consume.ts:177-224`) | PostJr better |
| Look sharing | None | Looks of several posts on one X account share one request (`consume.ts:20-21,301-336`) | PostJr better |
| Bug in Postiz | Bluesky `autoRepostPost` returns `true` even when the threshold was not met, so the plug stops after the first look (`bluesky.provider.ts:899`) | n/a | n/a |
| Repost, boost, re-poster accounts | `x-autoRepostPost`, `bluesky-autoRepostPost`, `linkedin-page-autoRepostPost`, `x-repost-post-users` | None | PostJr missing |
| Rule per channel | Plugs are saved per channel and apply to every post of it (`integration.repository.ts:999`) | The rule is on each post (`variants[].later`, thread parts) | PostJr missing a per-channel default |
| Risk | n/a | `minReplies` counts the author's own earlier parts (finding 2) | PostJr risky |

### 8. Insights and metrics

| Net | Postiz | PostJr | Verdict | Action |
| --- | --- | --- | --- | --- |
| X | `userTimeline`, `tweets`, `singleTweet` for analytics (`x.provider.ts:1513,1577,1654`) | Counts only | PostJr missing analytics | Product decision. [Threads insights](https://developers.facebook.com/docs/threads/insights) for the Threads side |
| Threads | `threads_insights` per user (views, likes, replies, reposts, quotes) and per post (`threads.provider.ts:783,882`) | `insights?metric=likes,replies` per post for gates only (`threads.ts:232-240`) | PostJr missing analytics | Same |
| Others | Provider specific | Counts only | PostJr missing analytics | Same |

### 9. Token refresh

| Net | Postiz | PostJr | Verdict | Action |
| --- | --- | --- | --- | --- |
| X | OAuth 1.0a, no refresh | Refresh token is single use; the lease-fenced save keeps the new pair (`x.ts:511-523`, `channels.ts:112-141`) | PostJr better | None |
| Threads | `th_refresh_token` (`threads.provider.ts:107`) | Same, refused-too-young answers are not a broken channel (`threads.ts:248-261`); maintenance refreshes anything expiring within 7 days (`cron.ts:96-103`) | same | None |
| Instagram | Facebook long-lived exchange; standalone `ig_refresh_token` (`instagram.standalone.provider.ts:91`) | No refresh (`instagram.ts:311`); token may carry `expires_in` (`instagram.ts:86,204`) | PostJr risky | See finding 4 |
| LinkedIn | `refreshWait` flag | 60-day token, no refresh, `reconnectBy` shown (`networks.ts:15-18`, `linkedin.ts:421-433`) | same | None. [Programmatic refresh](https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens) is partner-only |
| Bluesky | New `createSession` with the stored app password on each plug and some calls | `refreshSession`, expiry from the JWT (`bluesky.ts:83-96,462-476`) | PostJr better | None. [Rate limits](https://docs.bsky.app/docs/advanced-guides/rate-limits) |
| Mastodon | None | None (tokens do not expire) (`mastodon.ts:154`) | same | None |
| TikTok | `refresh_token`, access expiry forced to 23 h | Refresh token rotates; health asks to reconnect 7 days before the 180-day end (`tiktok.ts:462-487`) | PostJr better | None |
| Schedule | One sleeping workflow per channel | On use when within 10 min of expiry (`channels.ts:221,238`), plus daily cron for anything expiring within 7 days (`cron.ts:96-120`) | same | None |

### 10. Rate-limit handling

| Net | Postiz | PostJr | Verdict | Action |
| --- | --- | --- | --- | --- |
| Generic | Fixed 5 s sleep, 3 retries, then fail (`social.abstract.ts:643-666`) | `RateLimited{retryAt}` from the vendor's header; otherwise backoff 30 s doubling to 30 min with jitter; 5 attempts (`http.ts:60-70`, `domain/publication.ts:36-43`, `consume.ts:100-114,253`) | PostJr better | See finding 1 for the attempt budget |
| X | none | `x-user-limit-24hour-*` and `x-rate-limit-reset` (`x.ts:147-152`); 402 credits message (`x.ts:169`) | PostJr better | None. [Rate limits](https://docs.x.com/x-api/fundamentals/rate-limits) |
| Meta | none | Codes 4, 17, 32, 613, 80002 and subcode daily limit all become "retry in 1 hour" (`meta.ts:27,59`); quota read before every publish (`threads.ts:162`, `instagram.ts:217`) | PostJr risky | Finding 1 |
| LinkedIn | none | 429 has `retryAt: null` (`linkedin.ts:139`) | PostJr risky (minor) | Read `Retry-After` if LinkedIn sends one; verify |
| Bluesky | none | `ratelimit-reset` (`bluesky.ts:76-81`) | PostJr better | None |
| Mastodon | none | `x-ratelimit-reset` (`mastodon.ts:45-50`) | PostJr better | None |
| TikTok | none | Daily cap codes wait one day (`tiktok.ts:172`) | PostJr better | None |
| Across channels | Provider-wide worker slots | One in-flight call per channel (`publisher/lease.ts`, `consume.ts:627-645`); nothing keeps one app's total under its app-wide limit | PostJr risky | Finding 7 |

### 11. Deletion

| Net | Postiz | PostJr | Verdict | Action |
| --- | --- | --- | --- | --- |
| X | Not verified in this pass | `DELETE /2/tweets/:id`, 404 counts as gone (`x.ts:483-492`) | PostJr has it | None |
| Threads | n/a | `DELETE /{id}` (`threads.ts:242-246`) | PostJr has it | None |
| Instagram, TikTok | n/a | Refused, owner deletes by hand (`networks.ts:12`, `instagram.ts:308`, `tiktok.ts:459`) | same (API has no delete) | None |
| LinkedIn, Bluesky, Mastodon | n/a | `DELETE /rest/posts/:urn`, `deleteRecord`, `DELETE /statuses/:id?delete_media=true` (`linkedin.ts:415-419`, `bluesky.ts:432-446`, `mastodon.ts:328-335`) | PostJr has it | None |

### 12. Webhooks, events, scheduling

| Topic | Postiz | PostJr | Verdict |
| --- | --- | --- | --- |
| Inbound network events | None; TikTok is polled | TikTok `post.publish.*` events, HMAC-SHA256 over `t.body`, 5 min tolerance; the event only triggers a status read (`tiktok-webhook.ts:20,31-79`). Meta deauthorize and data-deletion callbacks (`meta-callbacks.ts:9-14`) | PostJr better |
| Outbound events | Post-published webhook | `publication.published/failed/unconfirmed`, `post.scheduled`, `post.deleted`, signed, retried (`webhook-events.ts:78-133`) | PostJr better |
| Scheduler | Temporal sleep per post | Durable Object alarm per workspace, Queues, daily cron for re-arm and maintenance (`publisher/cron.ts:41-67,133-141`) | same |
| Lost result | `posts:missing`, `posts:connect` by hand | `unconfirmed` plus automatic `reconcile` by network (`consume.ts:519-563`) | PostJr better |

## Top findings, ranked by risk

1. **A 24-hour quota wait spends the five-attempt budget.** Meta rate-limit and daily-quota errors return `retryAt = now + 1 h` (`packages/providers/src/meta.ts:59`; `threads.ts:164-166`; `instagram.ts:219-221`). `retryOrFail` fails the publication after `MAX_ATTEMPTS = 5` whatever the cause (`apps/worker/src/publisher/consume.ts:100-114`, `packages/domain/src/publication.ts:36`). A post that hits a Threads or Instagram 24-hour quota is therefore marked failed about five hours later, though the quota resets within 24 h. Action: do not count `RateLimited` waits as attempts, or set a separate longer cap. Docs: [Threads rate limiting](https://developers.facebook.com/docs/threads/troubleshooting#rate-limiting), [Instagram content publishing limit](https://developers.facebook.com/docs/instagram-platform/content-publishing).
2. **`minReplies` counts the author's own parts.** The gate reads the first post's `replies` and compares it to the threshold with no offset (`consume.ts:292-293`). For a gated part 3 or later, the first post already has the author's part 2 as a direct reply on X, Bluesky, Mastodon and Threads, and Instagram has every earlier part as a comment on it. The gate can fire early. Action: subtract the author's own direct replies, then cover it in an e2e with the fake network.
3. **No way to react to other people's comments.** Neither product reads comments or answers them (section 5 and 6). If PostJr builds it, polling X would cost a billed read per look; Meta networks need webhooks plus `instagram_manage_comments` and `threads_manage_replies`/`threads_read_replies`. Plan scopes and app review first: adding a scope forces every user to reconnect.
4. **Instagram has no refresh and no expiry warning.** `instagram.ts:204` stores `expires_in` when Meta sends one, but there is no `refresh` (`instagram.ts:311`) and only LinkedIn is in `EXPIRING_SIGN_IN` (`networks.ts:18`). If the token is the 60-day kind, the channel dies silently and the first sign is a failed post. Action: confirm what the configured login returns; if it can expire, add the reconnect notice or a refresh. [Long-lived tokens](https://developers.facebook.com/docs/instagram-platform/reference/refresh_access_token).
5. **Graph version pin.** Instagram uses `v27.0` (`instagram.ts:54`); Postiz uses `v25.0` (`facebook.provider.ts:27`). Check that `v27.0` exists and note its end date in the [changelog](https://developers.facebook.com/docs/graph-api/changelog/versions). Threads is on `v1.0` (`threads.ts:77`).
6. **LinkedIn comments: two readings.** PostJr drops LinkedIn comments because they need `w_member_social_feed` (`networks.ts:23-25`). Postiz posts them with `w_member_social` and version `202306` (`linkedin.provider.ts:66-69,802`). Test with a real app before deciding either is wrong. [Comments API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/comments-api).
7. **No app-wide throttle.** Leases keep one call per channel (`consume.ts:627-645`), but a morning burst from many workspaces still hits one Meta or X app's shared limit. Postiz caps worker slots per provider (`social.abstract.ts:172`, `temporal.module.ts:57-73`). Action: add a per-network concurrency or token bucket in the consumer if usage grows; Meta's business-use-case limits are per app and account ([Graph rate limits](https://developers.facebook.com/docs/graph-api/overview/rate-limiting)).
8. **TikTok: video only, no inbox mode.** Postiz also posts photos (`tiktok.provider.ts:877-898`, needs a verified URL prefix) and offers an inbox draft (`:540-560`). Until the app is audited, PostJr can only post private videos for at most 5 accounts a day (`tiktok.ts:143`), and a draft in the inbox would avoid that. Postiz defaults privacy to public (`:578-579`), which PostJr correctly refuses. Docs: [Direct Post](https://developers.tiktok.com/doc/content-posting-api-reference-direct-post), [photo post](https://developers.tiktok.com/doc/content-posting-api-reference-photo-post).
9. **Tokens in URLs.** Meta GETs send `access_token` in the query (`meta.ts:84-92`, `threads.ts:83`), so any proxy or error log that keeps the URL keeps the token. Postiz does the same and strips the query only for its heartbeat text (`social.abstract.ts:30-37,624`). `http.ts:24` only names the host, so PostJr's own logs are fine. Verify whether the Authorization header is accepted on each Meta host and prefer it.
10. **Read cost of the gate on X.** About 36 looks over 7 days per gated part (`networks.ts:59-68`), against Postiz's 3. PostJr batches (`x.ts:501-509`) and shares looks (`consume.ts:301`), so the cost is bounded, but a user who gates many posts on X pays for every look. Consider a visible estimate before saving, and a shorter default window on X. Also missing on X: `reply_settings`, `made_with_ai`, `paid_partnership` ([create post](https://docs.x.com/x-api/posts/create-post)).

Smaller notes: Bluesky `counts` reads one URI per call although `getPosts` takes 25 (`bluesky.ts:453`); Bluesky posts carry no `langs` and no link-card embed; Mastodon visibility is fixed to public (`mastodon.ts:237`); `docs/agents-vs-postiz.md:11` says 24 MCP tools, the code has 37 (`apps/worker/src/mcp.ts`, counted by `tool({`); `api.ts:143-146` says likes are readable on "Bluesky, Mastodon, X and Instagram" and replies on "Bluesky, Mastodon, X", while `PART_COUNTS` also has Threads for both (`networks.ts:44-50`) and the MCP text lists Threads and Instagram (`mcp.ts:191`).

## Agent parity: web UI against REST, MCP and CLI

REST has every endpoint the web uses. The explicit decision table is `e2e/specs/parity.spec.ts:398-466`. Gaps for agents:

| Capability | Web | REST | MCP | CLI | Gap and action |
| --- | --- | --- | --- | --- | --- |
| Delete a group | yes | yes | **no** | yes | Add `delete_group` (`parity.spec.ts:422`) |
| Preview, update, check a feed | yes | yes | **no** | yes | Add `preview_feed`, `update_feed`, `check_feed`; an agent can add and remove a feed but not pause it (`parity.spec.ts:425-427`) |
| Require approval, revoke a review link | yes | yes | **no** | yes | Add `set_review_requirement`, `revoke_review_link` (`parity.spec.ts:457-458`); `create_review_link` can set `needsApproval` but cannot lift it later except by creating another link |
| Disconnect a channel | yes | yes | **no** | yes | Add `disconnect_channel`; connect and reconnect need a browser consent page, so they can stay out |
| Generate alt text (`media.describe`) | yes | yes | **no** | **no** | Add both; alt text is required to schedule media (`mcp.ts:191`) |
| Upload a file | yes | yes | no (URL only) | yes | Acceptable: `upload_media_from_url` exists |
| Delete one post | yes | yes | via `delete_posts` | via `posts delete` | Fine (`parity.spec.ts:447`) |
| Single post with TikTok settings, variants, X community, canvas, notes, planned date | yes | yes | yes (`create_post` takes the full schema) | **no** | `postjr posts create` has flags for text, media, thread parts, schedule, repeat, approval and short links only (`apps/cli/src/main.ts:383-392`); the rest need `posts create-many` with a JSON file. Add `--file` to `create` and `update` |
| `posts update` through CLI | yes | yes | yes | partial | It re-sends media, canvas, variants, thread, notes from a fresh read and changes only text and schedule (`main.ts:413-416`); no way to change variants from the CLI |
| API keys | yes | yes | no | no | Intentional (`parity.spec.ts:401-403`) |
| Billing checkout and portal | yes | yes | no | no | Intentional, they are browser pages (`parity.spec.ts:404-407`) |
| Reviewer page (comment, approve) | yes | yes | no | no | Intentional, open to anyone with a link (`parity.spec.ts:460-463`) |
| Connected-agent consent list and revoke (Settings) | yes | not in the contract | no | no | Browser-only by design; confirm it stays that way |
| Health, who am I | yes | yes | no | yes | Add `whoami` to MCP if agents need to know their workspace |
| Event stream (`/v1/events`) | yes | yes | `wait_for_publications` | `publications wait` | Fine |
| Per-channel network settings through MCP descriptions | n/a | n/a | covered in the `create_post` summary | n/a | Keep in sync with finding on doc drift above |

Postiz comparison for parity: its MCP lists 22 tool classes and filters them per client (`docs/research/postiz-verified.md`), with no analytics tool. PostJr has one contract and a parity test; the gaps above are all in the explicit table, so they are deliberate or just not yet decided. Decide each one in `parity.spec.ts` rather than leaving it implicit.

## Not covered

- Postiz providers PostJr does not have (Facebook pages, YouTube, Pinterest, Reddit, and the rest) were not compared; Facebook is listed as "coming soon" in `networks.ts:106-110`.
- No live network calls were made. Every PostJr claim is from the source; the e2e fakes in `e2e/` do not prove a vendor's current behaviour.
