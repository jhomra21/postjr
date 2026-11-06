# Handoff: continuing J-Post in a cloud session

Written on 2026-11-05 at the end of a local Windows session; updated by the cloud session on 2026-11-06. Read AGENTS.md, then this file, then the docs it points to.

## Where things stand

- Branch `claude/keen-noether-1lmham` holds all work. Push every commit to it and to `docs/initial-product-architecture` (PR #1, https://github.com/jhomra21/j-post/pull/1). Never force-push.
- Production runs at https://jpost-worker-prod-i4o4rxjfbvwr2rhj.jhonra121.workers.dev on the owner's Cloudflare account (Workers Free plan, 10 ms CPU per invocation), deployed from `a8f418a` on 2026-11-05 with migrations 0001–0008.
- Before every push: `bun run typecheck`, `bun run lint` (Oxlint with the `@effect/tsgo` Effect rules, under a minute) and `bun run e2e` (110 tests in 23 specs, about 11 minutes; do not edit `apps/` or `packages/` while it runs, because the local Worker rebuilds and tests fail). Known flake: "files that are not usable video are refused" in `video.spec.ts` can fail with `socket hang up (ECONNRESET)`, because the Worker answers 422 from the headers before the local runtime has read the body. A rerun passes.
- Round 2 is verified locally and in production; `docs/local-verification.md` (R4) holds the table. iPhone Safari passed, including an 80 MB, 68 s video to both networks.
- All test posts are deleted from the owner's Bluesky (`jhomra21.bsky.social`) and Mastodon (`@jhomra21@mastodon.social`) accounts. Both public feeds were empty on 2026-11-05. Leftovers that no endpoint can delete yet: unscheduled drafts (including "Prod check 0008"), a throwaway password account `pw-r2-prod-…@example.com`, and the owner's second account from the GitHub sign-in check (kept on purpose).

### Done on 2026-11-05

| Area | Result |
|---|---|
| Location | The composer strips it in the browser. The Worker strips image uploads, and checks a video's metadata boxes with R2 range reads, copying it through the sanitizer only when it carries location. Top-level `©xyz` and `loci` boxes are now stripped too. Stored videos are never re-streamed through JavaScript (about 25 ms of CPU per MB) |
| Video processing on phones | Converts within 1920 px long side and 1080 px short side. Frame rate option (Original up to 60, or 30 fps). Wake lock while processing. Video is encoded in 5 s segments and audio in one pass, then muxed once. After iOS reclaims the encoder in the background, processing resumes at the last finished segment ("processing resumed at N%"). It gives up after 3 attempts that finish no new segment. The owner confirmed on an iPhone that locking the phone or switching apps mid-processing resumes instead of restarting |
| All-or-nothing Publish | `POST /v1/posts` and `PATCH /v1/posts/:id` take an optional `schedule` and write the post, variants and publications in one D1 batch. The composer sends one keepalive request with a client ULID (create) or `expectedRevision` (update). It resends that request after a network failure once the page is visible again, up to 3 times. Migration 0008 stores a hash of the save intent (`mutation_key`) and a per-save token (`mutation_token`). An identical replay returns 200 with no writes, and a different save under the same id or revision gets 409. Production check: replay 200 at the same revision, different body 409. The owner confirmed that locking the phone right after Publish publishes exactly once. `/schedule` and the MCP tools still work; MCP `create_post` takes the same optional `id` and `schedule` |
| Automatic alt text | Caption from EXIF, XMP or IPTC, else Workers AI `@cf/google/gemma-4-26b-a4b-it` through the `AI` binding. `POST /v1/media/:id/describe`, migration 0007 (`media_asset.description`). Alt text is optional for API and MCP clients. Describe costs 14–32 ms of CPU in production |
| Bluesky errors | `unconfirmed_email` on video upload shows a readable message and keeps the channel active. A missing stored file fails with `media_missing`; HEIC is refused with advice |
| GitHub sign-in in production | OAuth app "J-Post" (owner's GitHub, app 3996512) with callback `<APP_URL>/api/auth/callback/github`; values in `.env.prod`, deployed. Signing in with GitHub reached the Queue. The owner's GitHub email differs from their existing account's, so it created a second, empty account; the two are not linked |
| Untangle pass | Decisions in `docs/untangle-log.md`. New `apps/worker/src/publications.ts`; a JPEG encoder replaced the image conversion wrappers; e2e timing assumptions replaced by behavior checks |

Earlier sessions finished sign-up with private workspaces, tenant isolation (`e2e/specs/tenants.spec.ts`), browser-side password hashing (34 ms cold, 14 ms warm sign-in), passkeys, password change, deletion from the networks (`POST /v1/publications/:id/delete`, MCP `delete_publication`) and the first production deploy.

## What J-Post is, and how accounts work

J-Post schedules a post once and publishes it to each social account the user connected. It stores the post, the media and the encrypted network credentials, and the server publishes at the due time with no browser open. Browser, REST API (with API keys) and MCP clients all use the same API.

- **Accounts.** Sign-up is open: email and password, GitHub, or Google. Every new account gets one private workspace (`workspace` and `workspace_member` with role `owner`), created by the Better Auth user-create hook. Channels, posts, media, publications, API keys and live events belong to a workspace, and every endpoint checks it (`e2e/specs/tenants.spec.ts`). Shared teams are not built; a workspace has one member.
- **History.** Until commit `6b92cdd` (2026-11-04) J-Post allowed exactly one owner per deployment: the first user created the workspace and the hook refused every later sign-up with `OWNER_EXISTS`.
- **Linking.** GitHub and Google are trusted providers: signing in with one whose verified email matches an existing account signs into that account. A password account links only once its address is verified, and a verification link only verifies when opened while signed in to that account, so someone who pre-registers another person's email cannot get it verified by that person's click or mail scanner. A password reset on an unverified account hands it to the inbox owner: passkeys deleted, API keys revoked, address verified. Without mail nothing is verified and the refusal shows `account_not_linked` on the sign-in screen.
- **Channels.** Each user connects their own social accounts. Bluesky takes a handle and an app password (never the main password). Mastodon asks for the server, then the user approves J-Post on that server (one Mastodon app is registered per server and per deployment). Tokens are encrypted with AES-256-GCM under `J_POST_MASTER_KEY`, bound to workspace, channel and field, and never reach the browser.
- **Networks.** Bluesky and Mastodon are built and verified in production. Threads, Instagram and X are in the v1 scope (`docs/product-and-business.md`) but not started; see "Only the owner".

## Rules for the cloud session

1. **Do not deploy from the cloud, yet.** Alchemy keeps deployment state in `infra/alchemy/.alchemy/state/JPost/prod` on the owner's Windows machine (gitignored; backup in `Documents\j-post-alchemy-state-backup`). Deploying without it creates a second copy of every resource. Production secrets (`BETTER_AUTH_SECRET`, `J_POST_MASTER_KEY`) live only in that machine's `.env.prod`. A different value signs everyone out and changes every password hash, or makes stored channel credentials unreadable. Hand deploys back to the owner's machine.
2. To enable cloud deploys, propose the plan under "Proposal" below to the owner first. Do not guess the secret values or generate new ones for production.
3. Local commands work on Linux as documented. `bun run dev` and `bun run e2e` need no Cloudflare login. Install browsers with `bunx --cwd e2e playwright install chromium` (add `--with-deps` on a fresh Linux image).
4. Never print or commit secrets. `.env` and `.env.prod` are gitignored. Never rewrite `.env.prod` from a tool's view of it: file reads can mask secret values with `*`, and writing that view back destroys them. Edit it with a script that reads and writes the file itself.
5. **Effect is required.** Write every API and backend service with Effect (AGENTS.md). Do not replace it to save CPU: an earlier test rewrite of the queue path in plain async measured 17.3 → 9.3 ms cold for a text post, and the owner rejected that trade. Cut CPU inside Effect instead (less work per message, renditions after upload, smaller batches).
6. Post to the owner's real accounts only when a check needs it, and delete those posts afterwards. "Browsers and production checks" below has the rules for the owner's browser.

## Open work

The cloud agent owns all of this except the short list under "Only the owner". It builds each change, runs `bun run typecheck` and `bun run e2e`, pushes to both branches, hands the deploy back (see "Handing a deploy back"), and after the owner deploys, checks the result in production itself, through its own browsers and the owner's browser (see "Browsers and production checks"). Ask the owner before changing a public contract.

### The cloud agent does these

1. **Delete an account.** Built on 2026-11-06, awaiting deploy. Settings, Delete account: Better Auth `/delete-user` with a `beforeDelete` hook (`apps/worker/src/accounts.ts`) that runs one D1 batch over the workspace's data and the user (sessions, accounts and passkeys cascade), then deletes its R2 files. Confirmation is the password key, or a sign-in from the last 10 minutes (passkey, GitHub or Google; older sessions get `SIGN_IN_AGAIN`). Settings warns that published posts stay on the networks and offers deleting them first. `e2e/specs/account-deletion.spec.ts`. After the deploy, delete the leftover `pw-r2-prod-…@example.com` account through Settings.
2. **Delete a post or draft, and batches.** Built on 2026-11-06, awaiting deploy. `DELETE /v1/posts/:id` (409 while a copy is live or publishing), drafts listed on the Queue, "Delete post" in the editor. The owner then asked for batches, also built: `POST /v1/posts/bulk` (up to 20 posts, per-item results, client ids make retries safe), `POST /v1/posts/delete` (up to 100; `fromNetworks` deletes live copies first and the post when the last is gone, migration 0009), `POST /v1/publications/delete` (by publication or post ids), MCP `create_posts`, `delete_posts`, `delete_from_networks`, and selection in the Queue (delete or schedule drafts together) and History (delete from networks); "Delete everywhere" in the editor. Postiz only hides deleted posts and Post Bridge refuses to delete published ones, so real network deletion with a result per network is a selling point. `e2e/specs/post-deletion.spec.ts`, `batch.spec.ts`. A review of this work found and fixed: copies marked published by their link alone (no network id) blocked deletion for good; "delete everywhere" left scheduled copies to publish; more than 100 network copies broke the queue send; deleted posts sent no live event; the account could go while its network deletions were still queued (now 409 `DELETIONS_PENDING`); `/delete-user` had the default rate limit (now 3 per 10 seconds, like sign-in); refusal messages in the Queue and History disappeared with the selection. Open for the owner: an attacker holding a session under a day old can register their own passkey (Better Auth's 1-day freshness), sign in with it and pass the 10-minute check; requiring a 10-minute sign-in for adding passkeys closes that but adds a step to Settings. After the deploy, delete the leftover drafts in production ("Prod check 0008" and others) from the Queue.
3. **Password reset and email verification.** Researched on 2026-11-06; waiting on the owner's choice. No free option reaches any address from `workers.dev` without a domain or a personal mailbox: (A) a domain (about $11 a year at Cloudflare Registrar) plus Resend Free, recommended; (B) a domain plus Cloudflare Email Service, which needs Workers Paid ($5 a month) and is in beta; (C) the owner's Gmail through the Gmail API, $0 but heavy setup and a personal sender. Whatever the choice, only the From domain changes: moving `APP_URL` would break every password key (its salt includes the origin), passkey and session. Built on 2026-11-06 for option A: `apps/worker/src/mail.ts` sends through Resend's HTTP API when `MAIL_FROM` and `RESEND_API_KEY` are set (both optional; without them `/v1/health` says `mail: false` and the web app offers neither feature). "Forgot your password?" emails `/reset-password?token=…&email=…` (the address salts the key), the page derives the new key, resets, signs in, and every other session is signed out. Sign-up emails a verification link, and Settings sends another for unverified addresses. `e2e/specs/password-reset.spec.ts` against the fake outbox. Option B or C replaces only `mail.ts`. To turn it on: buy the domain, verify it in Resend, add `MAIL_FROM` and `RESEND_API_KEY` to `.env.prod`, deploy.
4. **Scheduling without the every-minute cron** (owner raised it on 2026-11-06). The cron claims due posts once a minute, so posts can go out up to a minute late and the Worker wakes 1,440 times a day. Proposed: a Durable Object alarm per workspace set to the next due time (scheduling, editing and cancelling re-arm it; the alarm claims what is due and arms the next), with an hourly cron kept only for lease recovery and maintenance. SQLite-backed Durable Objects and their alarms are on the Free plan. Waiting on the polling provider checks (Bluesky video jobs, Mastodon media) cannot be removed: those networks offer no callbacks, and J-Post already waits with delayed queue messages, not a loop.
5. **Queue CPU.** A cold image message measures 14–27 ms against the 10 ms Free plan budget, and a 4-image post to two channels in one batch 59 ms, with no CPU-limit kills so far. A batch shares one 10 ms budget and 50 subrequests. The agent chooses and builds between:
   - Less work per message. Server renditions no longer exist (since `3796648` the browser processes media and the Worker stores it as uploaded), so the remaining cost is loading image bytes for publishing, credential decryption, and Effect's cold start. Those figures predate that change: measure first.
   - `batchSize: 1` in `infra/alchemy/alchemy.run.ts`, which gives each message its own budget. No saving per message. Check it against `concurrency.spec.ts`, which relies on a batch running channels together.
   After the deploy, measure the change in Workers Logs and record the numbers in `docs/local-verification.md`.
6. **Backups (milestone 5.4).** Add `bun run backup` (`wrangler d1 export` of the production database to a dated file outside the repo) and document D1 Time Travel restore. Running it needs the deploy credentials, so it runs with the deploys until cloud deploys exist.
7. **Self-host install guide** (release gate 2 in `docs/product-and-business.md`): deploying J-Post into your own Cloudflare account, registering your own GitHub, Google and Mastodon apps, and which networks need approved apps. Today the README covers local setup only.
8. **Threads, Instagram and X code** (milestones 6 and 7). Build the adapters, connect flows and composer rules against the fake network and e2e while the owner sets up the apps; live checks follow once the apps exist and are deployed.
9. **Production and device checks** that are still open: Google sign-in, same-email linking for GitHub and Google, Android browsers, Safari seeking (206 ranges are verified with curl), a video with a very long keyframe interval (each 5 s segment re-decodes from the previous keyframe), and a 4-image post showing all four images on Bluesky and Mastodon. Record each result in `docs/local-verification.md`.
10. **Cloud deploys.** Prepare the change in "Proposal" below (the code switch and the steps) so the owner can run the migration in one sitting.
11. **Keep the docs current.** `docs/implementation-plan.md` has the milestone status table; update it when a milestone changes.

### Only the owner

1. **Deploys,** until cloud deploys are set up: the deploy state and the production secrets exist only on the owner's Windows machine. This includes adding any new secret to `.env.prod`.
2. **Meta and X developer apps and accounts** for Threads, Instagram and X: the Threads use case and Instagram API with Instagram Login, tester roles on the owner's professional accounts, the production callback URLs; an app at console.x.com with OAuth 2.0 user authentication, the production callback, and prepaid credits (about 1.5 cents a post, 20 cents with a URL).
3. **Anything that costs money:** Workers Paid (raises the CPU limit to 30 s), a domain for sending email, a paid mail plan.
4. **Checks on the owner's iPhone.** Ask when a change touches phone behavior (media processing, background handling, Safari).

## Browsers and production checks

The cloud agent can test with its own browsers and devices, and can drive the owner's Helium Chrome on the Windows machine through the Chrome DevTools connection the owner sets up. That browser carries the owner's real signed-in sessions; which ones exist is up to the owner, so ask when one is missing.

- **Allowed:** using production J-Post as a user (connect, compose, publish, delete), reading Workers Logs and the D1, R2 and Queues pages in the Cloudflare dashboard, and reading GitHub settings.
- **Not allowed:** changing anything Alchemy manages from the dashboard (Worker settings, variables and secrets, D1 data or schema, queues, R2 buckets). That is a deploy by another route, and it puts production out of step with the deploy state. Also never change account security, rotate or delete OAuth secrets or API tokens, or create tokens without asking.
- **Posts:** publish to the owner's real accounts only when a check needs it, and delete them afterwards (Bluesky `jhomra21.bsky.social`, Mastodon `@jhomra21@mastodon.social`). Check both public feeds when done.
- **Accounts:** for checks that need a separate J-Post account, create one reusable test account and note it here; accounts cannot be deleted until item 1 ships.
- **Tabs:** open your own tabs, close them when done, and leave the owner's tabs alone. Never copy a secret value off a page into chat, logs or files.
- **Workers Logs with CPU time:** from a tab on `dash.cloudflare.com`, `POST /api/v4/accounts/6884b72291d54415811cad922f61d472/workers/observability/telemetry/query` with `{queryId, dry: true, view: "events", limit, timeframe: {from, to}, parameters: {datasets: ["cloudflare-workers"], filters: [{key: "$metadata.service", operation: "eq", type: "string", value: "jpost-worker-prod-i4o4rxjfbvwr2rhj"}]}}`. Rows carry `$workers.cpuTimeMs`, `wallTimeMs`, `outcome` and `event.request`. The dashboard session authorizes it; no token needed.
## Handing a deploy back

When a change is ready, give the owner:

1. The commit to deploy, and confirmation that `bun run typecheck` and `bun run e2e` passed on it.
2. New migrations (`apps/worker/migrations/00NN_*.sql`), and whether they are safe to run before the new code (add columns and tables; never drop or rename in the same deploy).
3. New or changed environment variables and secrets, with where the owner gets each value. Never put values in the repo or the message.
4. The plan to expect: usually `[Db] update` for a migration and `[Worker] update`. Any create, delete or replace, or a change to `BETTER_AUTH_SECRET` or `J_POST_MASTER_KEY`, means stop.
5. What to check on the live site afterwards, and what to measure in Workers Logs.
## Useful facts

- Use `bun run --cwd infra/alchemy alchemy ...`, not `bunx`: on Windows `bunx` mistakes the local Alchemy binary for a git URL.
- Deploy (owner's machine only): `bun run --cwd apps/web build`, then `bun run --cwd infra/alchemy deploy --yes`. Build first, or the old web app ships. Check `alchemy plan --no-input --env-file ../../.env.prod --stage prod alchemy.run.ts` first; it should show only updates.
- `alchemy logs --tail` shows HTTP requests only. Workers Logs show every invocation type with CPU time.
- Resetting local dev data: `rm -rf infra/alchemy/.alchemy/local infra/alchemy/.alchemy/state/JPost/dev_*` (never the `prod` state).
- e2e uses fixed ports 4311, 8790 and 8791, and Playwright clears `e2e/results` at startup, so two suites at once break both.

## Proposal: deploying from cloud sessions

Nothing here has been done. The owner decides and runs every step from the Windows machine that holds the state.

Alchemy 2.0.0-beta.85 ships a state store that runs on the owner's own Cloudflare account: `Cloudflare.state()` in `@alchemy.run/cloudflare` (`src/StateStore/State.ts`). It deploys a Worker named `alchemy-state-store` with a SQLite Durable Object, and keeps its bearer token and encryption key in Cloudflare Secrets Store. Secrets Store is available on the Free plan, with 100 secrets and one store per account. `alchemy state migrate` copies existing local stages into the configured store, and `--rollback` moves them back.

1. On the Windows machine, back up `infra/alchemy/.alchemy/state` again.
2. In `infra/alchemy/alchemy.run.ts`, choose the store from the environment, for example `state: process.env.ALCHEMY_STATE === "cloudflare" ? Cloudflare.state() : Alchemy.localState()`, and commit it. The stack's `state` layer also applies to `alchemy dev` (beta.85 has no dev override), so a plain switch would make local dev and e2e need a Cloudflare login. Set `ALCHEMY_STATE=cloudflare` only where deploys run.
3. With `ALCHEMY_STATE=cloudflare` set, run `bun run --cwd infra/alchemy alchemy state bootstrap` (it provisions the store) and then `bun run --cwd infra/alchemy alchemy state migrate --stage prod`.
4. Run `bun run --cwd apps/web build && bun run --cwd infra/alchemy deploy --yes`. The plan should show no creates. If it shows any, stop and roll back with `alchemy state migrate --rollback`.
5. Give the cloud environment `ALCHEMY_STATE=cloudflare`, a Cloudflare API token scoped to this account (Workers Scripts, D1, R2, Queues, Secrets Store, Workers AI, and Account Settings read), plus `BETTER_AUTH_SECRET`, `J_POST_MASTER_KEY`, and the GitHub/Google client values from `.env.prod`. Store them as environment secrets, not in the repository.

After that, a cloud session can deploy with the same command, and local dev keeps using its own local stages. Until the owner finishes step 4, rule 1 still applies.
