# Local verification and first deploy

Instructions for a Claude Code session on the owner's machine. Everything here builds on the current branch (`claude/keen-noether-1lmham`, also pushed as `docs/initial-product-architecture` for PR #1). Read AGENTS.md and docs/implementation-plan.md first.

## First production backup (2026-11-07)

Run by the owner's Droid session on the Windows machine, with Wrangler 4.157.0 signed in to the owner's account, against production at `cce38a6`.

| Check | Result |
|---|---|
| `bun run backup` | Exit 0 in 5 s. Wrote `~/j-post-backups/JPost-Db-prod-obq3ud2jdlg33uqy-2026-11-07T23-47-00.357Z.sql`, 105.6 KB |
| Restore into an empty SQLite database (`bun:sqlite`, in memory) | The file runs without errors and creates all 18 tables. Counts: 3 users, 3 workspaces, 5 channels, 32 posts, 41 publications, 23 media assets, 8 API keys |
| Channel credentials | All 5 channels keep a non-empty `credentials_ct`. They decrypt only with production's `J_POST_MASTER_KEY`, so keep that key with the backups |
| Migration record | `__alchemy_migrations` lists 0001 to 0012, so a restored database will not rerun them |

Not in the file: R2 media. The `originals/` objects need a separate copy; a restored database whose media rows point at missing objects fails those posts with `media_missing`.
## Round 3: deploy of `7b03557` (2026-11-07)

Run by the owner's Droid session on the Windows machine. This deploy brought account and post deletion, batches, the per-workspace alarm in place of the every-minute cron, password reset and email verification (off without mail settings), and the Threads, Instagram, TikTok and X adapters (off without keys).

| Check | Result |
|---|---|
| Before deploying | Typecheck and lint pass; `bun run e2e` 147 of 147 on Windows (the known ECONNRESET video test failed once and passed on rerun) |
| Migration 0011 on a copy of the local dev database | Both channel rows byte for byte identical, `credentials_ct` included; 26 publications kept; `foreign_key_check` clean |
| D1 Time Travel bookmark | `0000000f-00000006-0000511b-890c2af6b426b551cce195d4ec0a7eeb`, 2026-11-06 23:53 UTC, database `JPost-Db-prod-obq3ud2jdlg33uqy` |
| Plan | `[Db] update` and `[Worker] update`, plus 11 new optional bindings, all empty |
| Migrations | `__alchemy_migrations` lists 0009, 0010 and 0011 at 2026-11-07 00:10:54 UTC |
| Existing channels | The owner's Bluesky and Mastodon channels still active |
| `/v1/health` | Mail and the four new networks off, as expected without keys |
| Alarm scheduler | A Mastodon text post scheduled 90 s ahead from the owner's second account (`@jhomra21@mastodon.social` connected to it for this check, and left connected): due 00:13:15 UTC, published 00:13:18 on attempt 1. Deleted through PostJr: Mastodon answers 404 and the account has 0 statuses |
| CPU (Workers Logs) | `WorkspaceEvents` alarm 4 ms; the queue invocation that published 15 ms (outcome ok); the queue invocation that deleted 10 ms; every `jsrpc` call into `WorkspaceEvents` 0 ms, so the object's startup is not billed to the queue consumer. The decision this led to is item 5 in `docs/handoff.md` |
| Old cron | The every-minute trigger still fired at 00:11:55, 00:12:55, 00:13:55 and 00:14:55 UTC, although the schedules API lists only `17 4 * * *` (modified 00:11:03). Cloudflare documents up to 15 minutes for cron changes to propagate. Harmless meanwhile: a cron other than the daily one runs only `catchUp`, the same atomic sweep and claim the alarms use, so a post cannot be claimed twice; it costs one D1 batch a minute. Recheck that it stopped |

Still to record from production: queue CPU for a post to two or more channels in one batch, and for an image or video post, when real posts go out.

## Round 2: changes since the first deploy (`ec461b7`)

Round 1 (sections 1 to 5 below) passed; `docs/handoff.md` records its results. Production still runs `ec461b7`. Since then the cloud session added the following, all verified locally against the fake network (53 end-to-end specs) but not against real accounts or production:

| Change | Real-account or production question |
|---|---|
| Password change in Settings | Works with real sessions; other devices are signed out |
| Deleting published posts (`POST /v1/publications/:id/delete`, MCP `delete_publication`, "Delete from <network>") | Bluesky `deleteRecord` and Mastodon `DELETE /api/v1/statuses/:id` really remove the post |
| Video: trim, crop and compress in the browser with Mediabunny; streamed upload and relay | Bluesky's video service (`uploadVideo`, job polling, `app.bsky.embed.video`) and Mastodon video uploads accept PostJr's files |
| All image processing in the browser (`@postjr/image`); the Worker no longer resizes | Real phone photos come out upright, under 976 KB, without GPS metadata |
| CPU cuts: image bytes as one chunk, one original read per schedule, Better Auth set up at startup, one fewer D1 read per publish | Production CPU per invocation |
| Migrations `0005_deletion.sql` and `0006_video.sql` | They apply to the production database |

Known risks to watch: Bluesky documents the single-request `app.bsky.video.uploadVideo` that PostJr uses, but its own app moved to multipart uploads in August 2026; Bluesky requires a verified email for video and limits videos per day; a self-hosted PDS may cap blobs at 5 MiB. Mastodon turns a video without sound into a looping "GIF".

### R1. Pull and baseline

```sh
git pull origin claude/keen-noether-1lmham
bun install                 # adds mediabunny and @mediabunny/aac-encoder 1.65.2, and the @postjr/image workspace package
bun run typecheck
bun run e2e                 # about 7 minutes; expect 53 passed
```

Local dev data from round 1 can stay: `bun run dev` applies migrations 0005 and 0006 on start.

### R2. Local checks (`bun run dev`)

Use Chrome, then Firefox. Safari and phones cannot reach `localhost` from this Windows machine; R3 covers them against production.

1. **Password change.** Signed in with an email and password account, open Settings, Password. A wrong current password shows "Invalid password". Change it while a second browser is signed in to the same account, then reload the second browser: it shows the sign-in page. The old password stops working and the new one works.
2. **Images from a phone.** Use a JPEG from a phone (Android, or an iPhone set to Most Compatible; the composer does not take HEIC). First run `exiftool -Orientation -GPSPosition <file>`: it must show a GPS position and an Orientation other than "Horizontal (normal)", or this check proves nothing. In Compose, try each crop preset and press "Use image". The thumbnail in the media list is the processed file served by PostJr (the editor's preview shows the original): it must be upright and show the cropped area. Right-click the thumbnail, save it, and run `exiftool` on that file: no GPS fields, at most 976 KB, long side at most 2048 px. Then publish to Bluesky and check the post is upright. Bluesky strips metadata itself, so check the saved thumbnail, not the published image, for GPS.
   The server also strips location from direct API image uploads while keeping EXIF Orientation. API uploads do not need to pass through the composer first.
3. **Video in the composer.**
   - The browser strips location first. The server also strips uploads from the API, CLI and MCP clients. Check a direct API upload as well as the composer.
   - Use a phone video recorded with location on; `exiftool -ee -GPS* -Location* <source>` must show a location. Add it, choose "Square (1:1)", set "Trim start (seconds)" and "Trim end (seconds)", press "Use video". The progress line counts up; "Cancel" stops it and leaves the editor open. Press "Use video" again.
   - Publish to Bluesky and Mastodon together. Each shows "Processing" on the Queue page, then "Published". Open both posts: the video plays, is square, has the trimmed length, and has its alt text.
   - Save the attached video (right-click, Save video as) and run `exiftool -ee -GPS* -Location* <file>`: it must print nothing. Repeat with the same video attached unedited (it is only rewrapped): again nothing.
   - Add an iPhone HEVC `.mov` recorded at 1080p and under 95 MB, unedited. Where the browser cannot decode HEVC, the editor says "This browser cannot decode this video's format, so it cannot crop or trim it. You can still post it unedited." and disables crop and trim; where it can (hardware HEVC in Chrome or Edge), they work. "Use video" uploads it, and both networks play it. A 4K `.mov` in a browser without HEVC decoding must show "This browser cannot convert this video's format…".
4. **Live script.** It publishes text, an image and a video, then deletes all three through PostJr (`KEEP_POSTS=1` keeps them):

   ```sh
   JPOST_API_KEY=jp_... BLUESKY_HANDLE=<handle> BLUESKY_APP_PASSWORD=<app password> bun run live bluesky
   JPOST_API_KEY=jp_... bun run live mastodon
   ```

   Expect every publication `published` and every deletion `deleted`, and the posts gone from both networks. If the Bluesky video fails, the receipt in `e2e/results/live/` holds the network's message; record it. The script uploads the same clip every run, so from the second run on Bluesky may answer with the video it already processed and skip the "Processing" state; item 3 covers that state.
5. **Deleting from the UI.** Publish a post to Bluesky, open History, press "Delete from Bluesky", then "Delete". It shows "Deleting from Bluesky…", then "Deleted from Bluesky", the "View post" link goes away, and the post is gone on Bluesky. On the Queue page the post leaves "Published in the last hour" as soon as deletion starts.
6. **MCP deletion.** In the Claude Code session from 3.4, call `delete_publication` on a published post and follow it with `get_publication` until `deletion` is `deleted`. The post is gone on the network.
7. **Old drafts.** A draft whose image was uploaded before this round and is over a network's limit (976 KB for Bluesky) is refused when scheduled. Attach the image again through the composer.

### R3. Deploy and production checks

Deploy from the machine that holds the Alchemy state, as in 4.4. Build the web app first, or the old composer ships: `bun run --cwd apps/web build && bun run --cwd infra/alchemy deploy --yes` (reads `.env.prod`). The stack's resources are unchanged in this round, so the plan should show only the Worker and the D1 migrations updating, with no creates. If it shows a create, stop: the state is missing.

The Worker now builds Better Auth's context during startup (`await auth.$context` in `apps/worker/src/caller.ts`). Cloudflare checks startup when the script is uploaded, and local runs do not enforce that limit. If the upload is refused with a startup error (for example "Script startup exceeded CPU time limit"), stop and record it.

Then, against `APP_URL`:

1. **Migrations.** In the D1 console for the production database, run `SELECT * FROM __alchemy_migrations` (expect 0005 and 0006), then `SELECT kind, count(*) FROM media_asset GROUP BY kind` (round 1 rows are all `image`). Open a round 1 post that has an image: the composer loads its thumbnail and alt text. In History, delete the round 1 test posts with "Delete from <network>"; that checks deletion of rows published before 0005.
2. **Real-account checks.** Repeat R2 items 1, 3, 4 and 7, with `JPOST_URL=<APP_URL>` for the live script. For item 3 use a video Bluesky has not seen before (a new clip, or a different trim): its Bluesky publication must show "Processing" before "Published", which is the only way the job polling runs.
3. **Round 1 uploads.** Old image originals keep their stored metadata, but the publisher now removes location before sending them to networks. They no longer need reattaching just to remove GPS. Network size limits still apply, and malformed metadata remains an availability fallback that needs manual checking.
4. **Phones and Safari.** On an iPhone in Safari, and on an Android phone in Chrome if available: pick a video from the photo library, crop and trim it, press "Use video", and publish it. The tab must not reload or crash, and the attached video must play and seek. Also pick a photo and check the thumbnail is upright.
5. **Byte ranges from real R2.** Take a video's id from the address of the attached video in the composer (`/v1/media/<id>/file`). Run `curl -s -D - -o /dev/null -H "authorization: Bearer jp_..." -H "range: bytes=0-1" <APP_URL>/v1/media/<id>/file`: expect `206`, `content-range: bytes 0-1/<bytes>` and `content-length: 2`. Repeat with `range: bytes=-100`.
6. **A large video.** Publish one video of 60–95 MB (a long phone clip with only "Square (1:1)" crop) to Bluesky and Mastodon together. Both posts play. This tests the 100 MB request limit, the 55 s provider upload timeout and the 128 MB memory limit while streaming.
7. **CPU.** In Workers Logs, record `$workers.cpuTimeMs`, wall time and `$workers.outcome` for each of these. Earlier numbers are in `docs/handoff.md`:
   - the first `/v1` request on a fresh isolate (Better Auth's setup now runs at startup);
   - `POST /v1/media` for an image (handed to the Images binding as one chunk) and for the large video (streams into R2; expect a few ms);
   - `GET /v1/media/:id/file` for a whole video and for a 206 range (a native pipe; expect a few ms);
   - `POST /v1/posts/:id/schedule` with images (no server resizing any more);
   - queue invocations publishing text, images and the large video, the Bluesky video job checks, the Mastodon media checks (every 10 s for up to 30 minutes), and the deletions;
   - `POST /v1/publications/:id/delete` and `POST /api/auth/change-password`.
8. **Limits.** Note any `exceededCpu` outcome or 1102 error. After the video tests, record the day's queue operations on the Queues dashboard (the Free plan allows 10,000).

### R4. Report

Results from 2026-11-05 (Windows, in-app Chromium and Playwright Firefox 157; production at `34c8667`):

| Check | Local | Production | Notes |
|---|---|---|---|
| Startup accepted (`await auth.$context`) | n/a | Pass | Deploy uploaded with no startup error |
| Migrations 0005 and 0006 applied; round 1 posts open | n/a | Pass | `__alchemy_migrations` lists 0001–0006; 5 `image` rows. A round 1 post opens with its four thumbnails and alt text. All 8 round 1 publications deleted |
| Password change signs out other devices | Pass | Pass, other device not checked | Production: "Invalid password" for a wrong current one, then "Password changed. Other devices were signed out."; old password refused, new one signs in. The second-device sign-out was checked locally only |
| Phone photo upright, under 976 KB, no GPS | Pass | Pass | iPhone 17 Pro Max original (HEIC) converted to an iPhone-style JPEG with all metadata (8064×6048, Orientation 6, GPS). All five presets upright, 424–773 KB, at most 2048 px, no EXIF. Bluesky and Mastodon show it upright. HEIC itself gets "Use a JPEG, PNG, WebP or GIF image…" |
| Video trim and crop: Chrome, Firefox | Pass | n/a | Firefox cannot decode HEVC and shows the expected message; H.264 Portrait 4:5 trim works there |
| Video trim and crop: Safari, iPhone, Android | n/a | iPhone Safari pass; Android not run | The owner's square edit in iPhone Safari uploaded as H.264 + AAC, 1920×1920, 21.9 s, 25 MB, no location, and published Processing → Published to Bluesky and Mastodon; the owner reported the run done without problems. From the phone the owner also republished the earlier failed Bluesky video post to both networks (revision 2, first attempt). No phone photo was tried |
| Video location stripped, edited and unedited | Pass | Pass | ExifTool finds no GPS, Keys, UserData or XMP in any stored file. A raw API upload of the same MOV is stripped by the Worker, same byte length |
| Bluesky video: Processing, then Published, plays | Not rerun | Pass | Blocked until the owner confirmed the account's email (Bluesky answered 401 `unconfirmed_email`; PostJr now shows a readable message and keeps the channel active). Then a new Portrait 4:5 trim went Processing → Published on Bluesky and Mastodon together: Bluesky 1080×1350 with alt text and an HLS playlist (360×450, 720×900); Mastodon 1080×1350, 7.0 s. Queue invocations 7–59 ms |
| Mastodon video publishes and plays | Pass | Pass | Edited 1080×1080 6.0 s and unedited 1080×1920 12.6 s, with alt text |
| HEVC `.mov` posts unedited | Pass | Pass | Rewrapped to MP4 (hvc1, rotation 90) and published to Mastodon |
| Byte ranges (206) from real R2; Safari seeks | n/a | Pass, Safari not run | `bytes=0-1` and `bytes=-100` return 206 with the right `content-range` and `content-length` |
| 60–95 MB video publishes to both networks | n/a | Pass | The owner's 68 s, 80 MB clip from iPhone Safari published to Bluesky and Mastodon (Mastodon after one 503 retry, no duplicate) |
| Live script: text, image, video published and deleted | Pass, Bluesky video blocked | Pass | Both networks, all three, after the Bluesky email was confirmed |
| Delete from the UI removes the post | Pass | Pass | "Deleting from …", then "Deleted from …" |
| MCP `delete_publication` | Pass | n/a | Droid as the client |
| Old images over a network's limit are refused | Pass | Pass | 422: "Bluesky allows images up to 976 KB; one is 4.7 MB." |
| CPU: first request, uploads, file, schedule, queue, delete | n/a | See notes | Composer video upload (37 MB) 13 ms; its Mastodon publish 18 ms, checks 13–42 ms; raw API upload of a MOV with location 876 ms (the Worker copies it through the sanitizer). Image upload 15–30 ms, schedule 10–32 ms, delete 4–37 ms, file 3–10 ms, range 6–16 ms, change-password 12 ms, sign-up 22 ms, cron 3–12 ms, first session request 27–39 ms. No `exceededCpu` outcome |
| Queue operations for the day | n/a | Pass | 159 of 10,000 (63 writes, 53 reads, 43 deletes), 0 retried, backlog 0 at 10:58 CST, after all round 2 production checks |
## What round 1 verified, and what it covered

The cloud session that built this verified everything that runs locally against the fake network: 39 end-to-end specs, including sign-in, the publishing failure table, a mid-publish restart, a ten-channel fan-out, async processing, live updates and the official MCP client.

It could not verify anything that needs real accounts or a Cloudflare login. This document covers those:

1. GitHub and Google sign-in.
2. Real Bluesky and Mastodon posts, with and without images.
3. Mastodon's `Idempotency-Key` replay, which reconciliation relies on.
4. MCP from a real MCP client.
5. Deploying to the Workers Free plan, and whether PostJr fits its limits.

Report results in the table at the end. Fix what fails on the same branch, with the usual checks.

## Rules for this session

- Never print, commit or paste secret values. `.env` and `.env.prod` are gitignored; keep them that way.
- Use disposable or test social accounts where possible, and delete test posts afterwards.
- The owner runs anything interactive (browser sign-ins, OAuth app settings, consent screens). Ask them when a step needs it.
- Do not force-push. Commit fixes to `claude/keen-noether-1lmham` and push to both branches as before.

## 1. Pull and run the baseline

Requires Bun 1.4.4 or newer and Node 22.12 or newer.

```sh
git fetch origin
git checkout claude/keen-noether-1lmham
git pull origin claude/keen-noether-1lmham
bun install
bunx --cwd e2e playwright install chromium   # skip if browsers are already installed
bun run typecheck
bun run e2e                                  # about 6 minutes; expect 39 passed
```

If an older checkout of this branch ever ran `bun run dev`, delete its local data first, because migration 0003 changed after it was first pushed. Delete the dev stage's Alchemy state with it: otherwise Alchemy still records the local database as created, skips the migrations, and every sign-in fails with `no such table`:

```sh
rm -rf infra/alchemy/.alchemy/local infra/alchemy/.alchemy/state/JPost/dev_*
```

Only the `dev_*` stage state goes; never delete `infra/alchemy/.alchemy/state/JPost/prod`.

## 2. Local environment

The owner already has Better Auth and OAuth credentials from other Cloudflare projects. Ask where they keep them (often `.dev.vars` or `.env` in a sibling project) and copy the values into this repo's `.env`, starting from `.env.example`. PostJr's names may differ:

| PostJr variable | Usual name elsewhere | Local value |
|---|---|---|
| `APP_URL` | `BETTER_AUTH_URL` | `http://localhost:1337` |
| `BETTER_AUTH_SECRET` | same | any existing secret, or `openssl rand -base64 32` |
| `J_POST_MASTER_KEY` | none, new | `openssl rand -base64 32`; PostJr-only, never reuse another value |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | same | from a GitHub OAuth app |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | same | from a Google OAuth client |

OAuth callbacks must match exactly:

- **GitHub** allows one callback URL per OAuth app. If the owner's existing app points elsewhere, ask them to create a "PostJr (local)" app with callback `http://localhost:1337/api/auth/callback/github`.
- **Google** allows several redirect URIs per client. Ask the owner to add `http://localhost:1337/api/auth/callback/google`.

`J_POST_MASTER_KEY` encrypts provider tokens. Losing it means reconnecting every channel; changing it does the same.

## 3. Local checks

Start the app:

```sh
bun run dev        # http://localhost:1337
```

Stop it with Ctrl+C. `alchemy dev` leaves its `workerd` runtime running; if port 1337 stays busy afterwards, find and stop the leftover `workerd` process.

### 3.1 Sign-in

1. Open http://localhost:1337 and create an account with email and password, GitHub or Google. Expect a private workspace.
2. Create a second account with another email, by form or social sign-in. Expect a separate, empty workspace. Confirm it cannot read or change the first account's resources.
3. Sign out. For a verified social account, sign in through the other provider with the same verified email. Expect the same account. For an unverified email/password account, social sign-in with the same email must fail with `account_not_linked` on the sign-in screen. Once mail is configured and the account is verified (Settings, "Send a verification link", opened while signed in), the same sign-in lands in that account.
4. Better Auth allows 3 email sign-ins per 10 seconds, so a 429 after fast retries is expected.
5. Password sign-up and sign-in derive a key in the browser with 600,000 PBKDF2-HMAC-SHA256 iterations. The form stays busy while deriving. Verify a wrong password fails, then sign in with the correct one. API password clients must call the shared `derivePasswordKey` helper with the instance origin before sending a password. Raw passwords return a 4xx.
6. In Settings, name and add a passkey. Confirm its name and created date appear. Sign out, choose "Sign in with a passkey", and expect Queue. Delete it in Settings and confirm it disappears after reloading. The e2e suite repeats this with Chromium's virtual authenticator at `http://localhost:8790` and saves screenshots and a JSON receipt. Real Windows Hello, phone and security-key flows still need a manual check.

### 3.2 Bluesky and Mastodon

1. On the Channels page, connect a Bluesky test account with an app password (Bluesky settings, Privacy and security, App passwords).
2. Connect a Mastodon test account by entering its server. PostJr registers its own app on the server; the callback is `http://localhost:1337/v1/channels/mastodon/callback`.
3. In Settings, create an API key, then run the live checks. Each one publishes a text post with a link and hashtag and a post with an image, then records the URLs in `e2e/results/live/`:

   ```sh
   JPOST_API_KEY=jp_... BLUESKY_HANDLE=<handle> BLUESKY_APP_PASSWORD=<app password> bun run live bluesky
   JPOST_API_KEY=jp_... bun run live mastodon
   ```

4. Open each URL. Check the text, that the link and hashtag are clickable on Bluesky, and that the image shows its alt text. Delete the posts afterwards.
5. In Compose, write one post with an image, select both channels and Publish. On the Queue page, each channel should show its own result without a reload.

### 3.3 Mastodon idempotency replay

Reconciliation re-sends a Mastodon status with the same `Idempotency-Key` to find out whether an unclear publish went through. Confirm the server returns the original status instead of posting twice. Ask the owner for a short-lived token: Mastodon Preferences, Development, New application, scope `write:statuses`.

```sh
KEY=$(uuidgen); HOST=<instance>; TOKEN=<token>
for i in 1 2; do
  curl -s -X POST "https://$HOST/api/v1/statuses" -H "Authorization: Bearer $TOKEN" \
    -H "Idempotency-Key: $KEY" -H "Content-Type: application/json" \
    -d '{"status":"PostJr idempotency check","visibility":"direct"}' | grep -o '"id":"[0-9]*"' | head -1
done
```

Both lines should print the same id. Delete the status and the token afterwards. If the ids differ, Mastodon reconciliation must fall back to listing statuses; record it as a failure.

### 3.4 MCP from a real client

With the API key from 3.2:

```sh
claude mcp add --transport http postjr-local http://localhost:1337/mcp --header "Authorization: Bearer jp_..."
```

In a new Claude Code session, list the PostJr tools, create a post, schedule it to the test channels, and follow each publication with `get_publication`. Remove the server afterwards with `claude mcp remove postjr-local`.

## 4. Deploy to the Workers Free plan

### 4.1 What the account needs

The stack uses one Worker with static assets, a D1 database, an R2 bucket, a queue with a consumer, a SQLite-backed Durable Object, the Images binding and one Cron Trigger. All of these run on the Workers Free plan. The owner's account already has R2 and D1 in use.

The docs disagree on one point: the Images pricing page says the Free plan includes 5,000 unique transformations a month, while an older tutorial says the binding needs Images Paid. If the deploy rejects the `IMAGES` binding, or the first image upload fails with an Images error, record it and stop there; do not buy anything.

### 4.2 Cloudflare credentials

Only `bun run deploy` talks to Cloudflare. `bun run dev` and `bun run e2e` run entirely on this machine with no account and no login.

Alchemy has its own login; it does not read wrangler's or `cf`'s. Pick one:

- **Browser sign-in (recommended).** The owner runs this once and picks their account in the browser. Alchemy stores and refreshes the session, and later deploys need nothing else:

  ```sh
  bun run --cwd infra/alchemy alchemy profile edit --add Cloudflare   # choose OAuth
  ```

  If it reports that no profile exists, run `bun run --cwd infra/alchemy alchemy profile create default` first. Check with `bun run --cwd infra/alchemy alchemy profile show`. Use `bun run`, not `bunx`: on Windows, Bun 1.4.4's `bunx` mistakes the local Alchemy binary for a git URL.

- **API token.** Use this only if the browser sign-in is not possible. Alchemy uses environment credentials before any profile. The owner creates a token in the Cloudflare dashboard (My Profile, API Tokens) scoped to their account, with edit access to Workers Scripts, D1, Workers R2 Storage and Queues, plus read access to Account Settings. Put it in `.env.prod`:

  ```sh
  CLOUDFLARE_ACCOUNT_ID=<account id>
  CLOUDFLARE_API_TOKEN=<token>
  ```

Deploys run from this machine. There is no Git-triggered deploy yet: Cloudflare's Workers Builds expects a wrangler config, and Alchemy keeps its state in a local file that a fresh build machine would not have.

### 4.3 Production environment

Create `.env.prod` next to `.env`. Use fresh secrets here, not the local ones:

```sh
APP_URL=https://placeholder.invalid        # replaced after the first deploy
BETTER_AUTH_SECRET=<openssl rand -base64 32>
J_POST_MASTER_KEY=<openssl rand -base64 32>
GITHUB_CLIENT_ID=...                       # a separate "PostJr" GitHub app for production
GITHUB_CLIENT_SECRET=...
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
# CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN only if you chose the token in 4.2
```

Leave `FAKE_PROVIDER_URL` unset in production.

### 4.4 Deploy twice

The Worker's `workers.dev` hostname is only known after the first deploy, and Better Auth and the OAuth callbacks need it.

```sh
bun run deploy          # builds the SPA, then: alchemy deploy --stage prod
```

1. Read the printed URL (`https://<worker-name>.<subdomain>.workers.dev`).
2. Set `APP_URL` in `.env.prod` to it, then run `bun run deploy` again.
3. Ask the owner to register the production callbacks: GitHub `<APP_URL>/api/auth/callback/github`, Google `<APP_URL>/api/auth/callback/google`.

Alchemy keeps deployment state in `infra/alchemy/.alchemy/state`. It is gitignored. Do not delete it; without it the next deploy creates a second copy of every resource. Ask the owner to back it up.

### 4.5 Production checks

Repeat 3.1 to 3.4 against `APP_URL`, connecting the channels again. Production has its own database, so Mastodon registers a new app for the production callback. Then check what only the deployed instance does:

1. **The alarm publishes on its own.** Schedule a post 3 minutes ahead, close the tab, and confirm it publishes within a few seconds of its time (Workers Logs show the `WorkspaceEvents` alarm). Record the alarm's CPU time. The daily cron (04:17 UTC) should show one run a day in Workers Logs.
2. **Live updates over `wss://`.** Keep the Queue page open while a post publishes and confirm it updates without a reload.
3. **MCP against production.** Add it with `claude mcp add --transport http postjr <APP_URL>/mcp --header "Authorization: Bearer jp_..."`.

### 4.6 Free plan limits

These are the estimates most likely to be wrong. Use the Worker's Metrics and Observability pages in the Cloudflare dashboard, or `bun run --cwd infra/alchemy alchemy logs --stage prod --env-file ../../.env.prod --tail` while you test. That stream shows HTTP requests only. Workers Logs, on the Worker's Observability page, list every invocation with its type and CPU time, including queue and cron.

| Check | Limit | If exceeded |
|---|---|---|
| CPU time of `POST /api/auth/sign-in/email` | 10 ms per invocation | The browser now does the slow PBKDF2 hash. The Worker uses a cheap HMAC with a cached HKDF-derived pepper instead of the scrypt that measured 112–121 ms. Measured after deploying: 34 ms on a fresh isolate, 14 ms warm, 8 ms for a refused raw password. Most of the rest is Better Auth's request handling. |
| CPU time of queue invocations publishing images to several channels | 10 ms | The first deploy measured 17–31 ms for one message and 59 ms for a 4-image post to two channels, with no CPU-limit kills. A smaller `batchSize` in `infra/alchemy/alchemy.run.ts` cannot bring one message under 10 ms; if invocations start failing with 1102, profile the publish path first. |
| `exceededResources` or "Too many subrequests" | 50 external requests per invocation | Same: lower `batchSize`. PostJr treats this error as a retry, not an unclear publish. |
| Queue operations per day | 10,000 | Expect a few hundred per day. More means a retry loop; find it in the logs. |
| Durable Object requests and D1 rows per day | 100,000 each | Expect well under 5% |

Measure the first two with the posts from 4.5. Publish one post with 4 images to both Bluesky and Mastodon at once, because that is the heaviest single message.

## 5. Report

Commit fixes with clear messages, run `bun run typecheck` and `bun run e2e` before every push, and push to both branches. Fill this in and give it to the owner:

| Check | Local | Production | Notes |
|---|---|---|---|
| A second account gets its own workspace | | | |
| GitHub sign-in, same email | | Sign-in passes; linking not checked | 2026-11-05: GitHub sign-in reached the Queue. The owner's GitHub email differs from the existing account's, so it created a new account; no same-email account was tried |
| Google sign-in, same email | | | |
| Bluesky text post with link and hashtag | | | |
| Bluesky image post with alt text | | | |
| Mastodon text and image posts | | | |
| Mastodon idempotency replay returns the same id | | n/a | |
| Queue updates live as each result lands | | | |
| MCP: list, create, schedule, follow | | | |
| The workspace alarm publishes with the tab closed | n/a | | |
| Sign-in CPU time under 10 ms | n/a | | |
| Queue CPU time and subrequests within limits | n/a | | |
| Images binding works on the Free plan | n/a | | |
