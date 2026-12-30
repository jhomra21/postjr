# Analytics: design

Status: approved by the owner on 2026-11-15. Built: the wider counts, the schedule table, storage (migration 0055), the hourly sweep, reply-trigger reads that store numbers, followers from the health check (X, Bluesky, Mastodon, Instagram, YouTube), the REST API, MCP tools and CLI commands. The web UI (section 7) is built too (`f36b5d3`) and went live on 2026-11-16. Not built: Threads followers (Threads needs a separate insights call), and Instagram views and saves (a separate insights call). The owner's decisions are under "Decisions" at the end. Sources: [analytics-networks.md](research/analytics-networks.md) (what each network's API gives and costs) and [analytics-postiz.md](research/analytics-postiz.md) (how Postiz does it).

## What Postiz does, and what goes wrong

Postiz stores no numbers. Each analytics page view calls the network live, and Redis keeps the answer for an hour. The post-analytics cache is written but never read: its read is commented out (`posts.service.ts:365-370` at `e0991b2`). So every look at a post's stats calls the network again. The design has four other problems:

- An expired token is refreshed before the cache is checked, so even a cache hit can cost a refresh, plus a 10-second sleep on LinkedIn.
- X, Threads and TikTok turn errors into an empty result, and the empty result is cached for an hour.
- X account analytics sends every post ID in one lookup with no chunking, so an account with more than 100 posts in the window gets an error, shown as an empty chart.
- Without Redis, the fallback cache never expires.

No MCP or agent tool reads Postiz analytics. Only the REST API and the CLI do.

## The PostJr approach

Numbers are data we keep, not a page that calls the network. A background job reads each published post a few times on a fixed schedule and stores what it read in D1. Pages, the API, MCP and the CLI only read D1, so opening analytics never calls a network, never waits on one, and never costs a network read.

### 1. One wider counts read, reused

`Counts` in `packages/providers/src/adapter.ts` grows from `likes, replies` to optional `views, likes, replies, reposts, quotes, saves`. A metric the network doesn't report is absent, not 0. The adapters that already read counts call the same endpoints and keep more of the answer:

| Network | Call (already used, or new) | Batch | Fields kept |
| --- | --- | --- | --- |
| X | `GET /2/tweets?ids=…&tweet.fields=public_metrics` (used) | 100 | likes, replies, reposts, quotes, saves (bookmarks), views (impressions) |
| Bluesky | `app.bsky.feed.getPosts` (used) | 25 | likes, replies, reposts, quotes |
| Mastodon | `GET /api/v1/statuses/:id` (used) | 1 | likes, replies, reposts |
| Threads | `/{id}/insights` (used), adding metrics to the same call | 1 | views, likes, replies, reposts, quotes |
| Instagram | media fields (used), plus `/insights` if the grant has it | 1 | likes, replies; views, saves with insights |
| YouTube | `videos.list?part=statistics` (new, 1 quota unit per 50 videos) | 50 | views, likes, replies |

The engagement trigger for replies (`minLikes`, `minReplies`) already makes these reads. Whenever it reads a post, it stores what it read as that post's latest numbers too, so no network is ever asked twice for the same thing.

### 2. A short, fixed read schedule

Each published copy gets `metrics_due_at`. After each read it moves to the next step. After the last step it becomes null, except for YouTube:

- Free networks (Bluesky, Mastodon, Threads): 1 hour, 6 hours, 1 day, 3 days, 7 days, 30 days. That's 6 reads per post, ever.
- YouTube: 1 hour, 6 hours, 1 day, 3 days, 7 days, 30 days, then every 7 days while the channel is connected (`YOUTUBE_REREAD_MS` in `packages/domain/src/networks.ts`), so a video's newest numbers are never older than 30 days. If YouTube no longer returns the video, PostJr erases its stored numbers and stops reading it.
- YouTube numbers are kept 30 days at most (the API Services policy, III.E.4; `YOUTUBE_STATS_KEEP_MS`). The daily maintenance run deletes YouTube `publication_metric` rows whose `read_at` is older than 30 days and YouTube `channel_daily` rows whose day is older than 30 days. Other networks keep their history. A YouTube copy whose rows were all deleted has no numbers line; its subscriber history is whatever the last 30 days hold.
- X: 1 day, 7 days, 30 days. X charges $0.005 for each post a read returns, and a second read of the same post on the same UTC day is free. So 3 reads cost about $0.015 per post, and 30 posts a month cost about $0.45 per X account.
- Instagram: 2 days, 7 days, 30 days, because its insights can lag 48 hours.

The schedule is one table in `packages/domain/src/networks.ts`, next to `PART_COUNTS`.

### 3. One hourly sweep, batched per account

An hourly cron asks, for each account PostJr may read, whether it has a copy with `metrics_due_at <= now` (one index lookup each), and sends one queue message per channel that does. The consumer reads that channel's due posts in the network's batch size (100 on X, 25 on Bluesky) and writes the results in one D1 batch. Reads aren't time-critical, so the hourly grouping folds posts that fall due close together into one request.

- No per-post timers, no new state machine and no polling loop. D1 is the source of truth: a lost queue message just means the next sweep finds the same rows again.
- A read never changes a publication's state. If a read fails, the post stays due and the next sweep tries again. When a channel needs reconnecting, its posts are skipped until it's reconnected. A post the network no longer has (`countsMany` leaves it out) ends its reads; for YouTube its stored numbers are also erased.
- A post's reads also stop when the post is deleted from the network, when the channel is disconnected, or when the workspace has no active plan. Disconnecting YouTube also deletes that channel's follower history and stored video numbers, but not its posts.

### 4. Followers come with the daily health check

The daily cron already reads each account's profile to check its health. On X that call is already paid for: "Each check reads one user, which X bills". We ask that same call for follower counts, for example `user.fields=public_metrics` on X, `followersCount` on Bluesky and `followers_count` on Mastodon, and store one row per channel per day. That gives a follower history no network hands out, at no extra network cost.

### 5. Storage

- `publication_metric(publication_id, read_at, views, likes, replies, reposts, quotes, saves)`: one row per read, about 3 to 6 per post. Columns are nullable, with fixed types, so totals and top posts are plain SQL.
- `publication.metrics_due_at` and `publication.metrics_step`: the schedule, indexed on `(channel_id, metrics_due_at)`.
- `channel_daily(channel_id, day, followers)`: one row per account per day.

YouTube's rows in both tables are deleted once 30 days old (see the schedule above).

At 100 posts a day, that's about 600 row writes a day, far inside D1's free limits.

### 6. API, MCP, CLI

- Every publication gains `metrics`: the latest values, `readAt`, and `nextReadAt` (null once reads have ended). The existing lists and `get` return it, so every MCP tool and CLI command that shows a post shows its numbers with no new tool.
- `GET /v1/analytics?from&to&channelIds`: totals per account, the top posts by likes and by views, and the follower series. Agents get one call that answers "how did last week go?"
- `POST /v1/publications/{id}/metrics/refresh` reads one post now and returns its numbers. It's limited to once per post per the plan's `metricsRefreshMinutes` (60 on Starter, 15 on Pro, 5 on Agency; `PLANS` in `packages/domain/src/billing.ts`). A refresh too soon answers 429 with `retryAfter`. A refresh doesn't change the schedule. On X a second read of a post on the same UTC day costs nothing, so hourly refreshes add little.
- Everything else reads D1. `readAt` tells the caller how old the numbers are.

### 7. Web

- History rows show the post's numbers in the row footer (`t-meta`, a word next to each number: "1.2k views · 48 likes · 6 replies"), using `PostEntry`'s shared anatomy.
- Accounts rows show followers and the change over 7 days.
- An Analytics page in the sidebar: totals for a period, followers over time per account, and top posts. It reads `GET /v1/analytics` only.

## Networks

Reddit is not supported: Reddit closed public Data API access to new apps on 2026-10-31, refused PostJr's request on 2026-11-20, and Devvit forbids automated posting.

| Phase | Networks | Why |
| --- | --- | --- |
| 1 | Bluesky, Mastodon, X, Threads, YouTube, Instagram (likes and comments) | Today's permissions are enough. No app review. |
| 2 | Instagram insights (views, saves), TikTok (built behind `TIKTOK_READS`, waiting for the scopes), Pinterest | Each needs an extra permission and the network's review. |
| Waiting | LinkedIn personal | Needs a partner-only analytics permission. |
| Skip | Discord, Slack, Telegram | Only emoji reactions, or no way to read views later. |

## Decisions (owner, 2026-11-15)

- Build for the networks whose numbers PostJr can already read: Bluesky, Mastodon, X, Threads, YouTube, and Instagram likes and comments.
- Prepare the permission requests for Instagram insights (views, saves), TikTok and Pinterest for the owner to submit.
- X: 3 reads per post (days 1, 7 and 30).
- People and agents can refresh a post's numbers at most once an hour on today's plan. Higher plans may allow more.
- The web app gets an Analytics page as well as the numbers on History rows and Accounts rows.

## Checks

One e2e spec on the fake network covers:

- A published post is read on schedule with the test clock.
- Posts on one account are read together in one request.
- A failed read leaves the post's state alone and is tried again.
- Reads stop after the last step.
- A reply-trigger read also fills the metrics.
- The API, MCP and CLI all return the same numbers.

It writes a JSON receipt of every fake network call, so the number of reads per post can be checked against the schedule above.
