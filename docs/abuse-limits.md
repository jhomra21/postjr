# Abuse limits

What one workspace, one address or one card can do, and where each number lives. The research and the owner's decisions are in `docs/research/abuse-limits.md` and `docs/research/abuse-limits-plan.md`. The numbers are in `ABUSE` (`packages/domain/src/abuse.ts`); the per-account daily numbers are in `POSTS_PER_DAY` (`packages/domain/src/networks.ts`).

A refusal is never only logged. It is a `429 TooManyRequests` (`message` in plain words, `retryAfter` in seconds, and the same number in the `Retry-After` header) or, where the person can fix the request, a `422 Invalid` that names what to change. MCP returns the same body as its tool error and the CLI prints it on stderr, both with `retryAfter`; the MCP instructions tell an agent to wait that long.

| Limit | Number | Refusal | Where |
| --- | --- | --- | --- |
| Requests per workspace | 600 a minute | 429, 60 seconds | `spendRequest` in `apps/worker/src/http.ts`; Cloudflare `RateLimit` binding `REQUESTS` (`infra/alchemy/alchemy.run.ts`) |
| Writes (not GET or HEAD) per workspace | 240 a minute | 429, 60 seconds | same, binding `WRITES` |
| Posts created per workspace | 300 in 24 hours; 25 with no plan | 429 | `requirePostRoom` in `apps/worker/src/post-limits.ts`, from `createPost` and each post of a bulk |
| Posts per account in any 24 hours | `POSTS_PER_DAY`: 100 Bluesky and Mastodon, 250 Threads, 50 Instagram, X and LinkedIn, 25 TikTok and Pinterest, 6 YouTube Shorts, 100 Discord and Telegram (a channel or chat; neither network has a PostJr-wide quota, so no per-workspace cap, `docs/networks/discord.md` and `docs/networks/telegram.md`), 50 Slack, 10 Reddit; a thread part counts | 422 on the account | `scheduleLimits` in `post-limits.ts`, from schedule, create-with-schedule, update and the dry-run check |
| X posts per workspace in 24 hours | 100; 20 during the free trial | 422 on each X account | same |
| YouTube Shorts per workspace in 24 hours | 10; 3 during the free trial | 422 on each YouTube account | same |
| Pinterest Pins per workspace in 24 hours | 20; 5 during the free trial | 422 on each Pinterest account | same; Pinterest's Trial access gives the whole app 300 writes a day (`docs/networks/pinterest.md`) |
| Posts waiting to go out per workspace | 3,000 | 422 | same |
| Uploads per workspace | 500 files and 5 GB in 24 hours; 250 MB with no plan | 429, before the body is read | `requireUploadRoom` in `apps/worker/src/media-upload.ts` |
| API keys per workspace | 25 | 422 | `createKey` in `http.ts`, in the same insert |
| Sign-ups per address | 5 an hour | 429 | Better Auth `customRules` in `apps/worker/src/auth.ts` |
| Sign-in mail per address (verification, password reset) | 5 an hour | 429 | same |
| Sign-up check | Cloudflare Turnstile, managed mode | 400 without a token, 403 when refused | Better Auth `captcha` plugin in `auth.ts`; widget in `apps/web/src/components/Captcha.tsx` |
| Free trial per card | one | the second workspace pays from the start | `docs/billing.md` |
| Free trial card check | a $1 hold (manual capture), released at once and never captured | the subscription is cancelled and the card detached; the trial is not used up | `checkCard` in `apps/worker/src/stripe.ts`, called from `billing-webhook.ts`; `docs/billing.md` |
| Different accounts connected during the free trial | the plan's account limit, counted over the whole trial: disconnecting one frees no place; reconnecting the same account is always allowed | 402 `trial_limit` | `requireTrialRoom` in `billing.ts`, called from `upsertChannel` |
| Copies per UTC day during the free trial | 20 per workspace (`TRIAL_POSTS_PER_DAY`), counted for days before the trial ends only | 422 on the schedule | `scheduleLimits` in `post-limits.ts`; recurring series occurrences are not checked (open gap) |
| X numbers during the free trial | none read (post metrics, follower counts, the daily account check, manual refresh) | refresh answers 422; the sweep skips the account | `metrics.ts`, `checkChannel` in `channels.ts`; they resume with the plan |
| AI alt text during the free trial | 20 descriptions in 24 hours (`TRIAL_DESCRIPTIONS_PER_DAY`); alt text the person types is never limited | 422, beside the missing-alt-text message when scheduling | `requireDescriptionRoom` in `apps/worker/src/describe.ts`, counted from `media_asset.described_at` |

The 24 hours are counted on both sides of a post's time, so a steady poster reaches an account's number at about half of it a day. A post's own copies are left out when it is rescheduled, a retry of a post id that exists is never counted twice, and the same bytes uploaded again are stored once.

Counting is a read before a write, so calls made at the same instant can pass a daily number by that many calls; API keys are exact because the count is inside the insert.

## YouTube's upload allowance is shared

Every PostJr workspace uploads through one Google Cloud project, and YouTube gives a project 100 `videos.insert` calls a day (a bucket of its own, apart from the 10,000 general units), counted to midnight Pacific time. One busy workspace could use all of it, so a workspace may schedule 10 Shorts in 24 hours (3 on the free trial): ten workspaces at the cap fill the project's day. The cap is `ABUSE.youtubePerDay` and `youtubePerDayTrial`; raise them only after Google's compliance audit has raised the project's allowance (`docs/networks/youtube.md`).

When YouTube answers `quotaExceeded` anyway (other workspaces, or an unaudited project's lower allowance), the copy is not failed. It goes back to scheduled with the message "YouTube's daily upload limit for PostJr is used up; it goes out after midnight Pacific time on <date>", due just after that midnight, and the wait does not spend its attempts (`consume.ts`, rate-limit patience of 48 hours).

## Telegram's limits are per chat and per bot, not a shared allowance

Every workspace posts through one PostJr bot, but Telegram's limits are not a daily allowance one workspace can use up. They are rates: about 1 message a second in one chat, at most 20 messages a minute in one group, and about 30 messages a second across everything the bot sends (core.telegram.org/bots/faq, "How can I message all of my bot's subscribers at once?"). A burst past them is answered 429 with `retry_after` seconds. The copy goes back to scheduled, due after those seconds, and the wait does not spend its attempts. So there is no per-workspace Telegram cap beyond the per-account `POSTS_PER_DAY` of 100, and `abuse.ts` has no Telegram entry. The paid broadcast tier (up to 1,000 messages a second, 0.1 Star each beyond 30 a second) needs 100,000 Stars and 100,000 monthly users and is not used. Revisit this if PostJr's total Telegram traffic nears 30 messages a second: then the bot's rate, shared by all workspaces, becomes a shared allowance like YouTube's.

## Slack has no shared allowance

Slack counts its limits per method, per workspace, per app (`docs.slack.dev/apis/web-api/rate-limits`): one workspace's posts never use up another's. So there is no per-workspace daily cap like X's or YouTube's, only the per-account `POSTS_PER_DAY` of 50 (a channel takes about one message a second; 50 a day is far under it and stops a loop). When Slack answers 429 the copy waits for `Retry-After` and does not spend its attempts. The one tight limit is on reading: an app outside the Slack Marketplace may call `conversations.history` and `conversations.replies` once a minute for 15 messages, which the adapter uses only to look for a message whose answer was lost (`docs/networks/slack.md`).


## Reddit's request allowance is shared, and has no per-workspace cap

Every workspace's Reddit calls go through one Data API app, which gets 100 requests a minute per OAuth client id, averaged over 10 minutes (`docs/networks/reddit.md`). A post costs three to five requests (post requirements, the post, a look in the listing) and the composer reads the subreddit list and flair rules, so the allowance is a rate and not a daily bucket. PostJr adds no per-workspace Reddit cap: the per-account cap (10 a day, well under what Reddit's own spam checks allow a person) already keeps one account from using it, and a 429 or `RATELIMIT` is never a failure: the copy goes back to scheduled until Reddit's own time, without spending attempts. Add a workspace cap (`ABUSE`) if the app's `X-Ratelimit-Remaining` is seen near zero in production.

## Switching the sign-up check on

Set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` (`.env.example`). With either missing there is no check, which is how local development and the suite run. `GET /v1/health` returns the site key as `captchaSiteKey`, and the sign-up form draws the widget only when it is set.

## Checks

`e2e/specs/abuse-limits.spec.ts` runs two instances of its own with the numbers lowered by `FAKE_LIMITS` (local runs only; `alchemy.run.ts` refuses it on a deploy), one with Stripe and Turnstile's published test keys, one with per-minute limits of 20 and 5. It writes `e2e/results/abuse-limits/receipt.json` with every refusal as a client saw it, and screenshots of the composer's per-account refusal and the sign-up form's message at 1440 and 390. The main stack keeps every limit out of reach so parallel specs never meet one.
