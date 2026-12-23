# Self-hosting PostJr on Cloudflare

This guide deploys PostJr into your own Cloudflare account. Everything runs on the Workers Free plan: one Worker (web app, API, MCP server, queue consumer), a D1 database, an R2 bucket, a queue, a Durable Object per workspace (live updates and the publish alarm), the Images binding, Workers AI for alt text, and one daily Cron Trigger for maintenance.

You need a Cloudflare account, Bun 1.4, and Node 22.12 or newer if you want to run the tests.

## What you get, and what needs your own apps

| Network or feature | What you set up |
|---|---|
| Bluesky | Nothing. Each user connects with a Bluesky app password. |
| Mastodon | Nothing. PostJr registers itself with each Mastodon server the first time someone connects one. |
| Sign-in with email and password, and passkeys | Nothing. |
| Sign-in with GitHub or Google | An OAuth app of your own on each (below). Optional. |
| Password reset and email verification | A sending address on your domain and a Gmail account's SMTP app password (below). Optional; without them PostJr sends no mail and hides both features. |
| Threads | A Meta developer app with the Threads use case (permissions `threads_basic`, `threads_content_publish`, `threads_delete`, `threads_manage_replies`, `threads_manage_insights`; accounts connected before `threads_manage_replies` was added must connect again before a thread can reply to its first part, and before `threads_manage_insights` was added before a part can wait for likes or replies), redirect URI `<APP_URL>/v1/channels/oauth/threads/callback`, and `THREADS_APP_ID` and `THREADS_APP_SECRET` in `.env.prod`. Threads and Instagram stay "Awaiting approval" and refuse to connect until you also set `META_APPS_LIVE=true` in `.env.prod`, which the hosted PostJr does once Meta approves its app. `META_APPS_LIVE` decides whether the Meta adapters exist at all; `NETWORKS_IN_REVIEW` (below the table) is the approval gate on top of it. Meta also asks for a privacy policy, terms and data-deletion instructions: use `<APP_URL>/privacy`, `<APP_URL>/terms` and `<APP_URL>/data-deletion`, which answer 301 to the pages on `SITE_URL` (see "Legal pages" below). Until Meta reviews the app, only Threads accounts you add as Threads Testers can connect. In the Threads use case settings, set the **Deauthorize callback URL** to `<APP_URL>/v1/meta/threads/deauthorize` and the **Data Deletion Requests URL** to `<APP_URL>/v1/meta/threads/delete`; PostJr checks Meta's signature with `THREADS_APP_SECRET`. |
| Instagram | A Meta developer app owned by a business portfolio, with the use case **Manage messaging & content on Instagram** set up as **API setup with Unified login** (Meta's only Instagram option for apps created from October 2026; it needs no Facebook Page, and it works for Pages and Instagram accounts inside a business portfolio). 1) Under **Facebook Login for Business > Settings**, add the valid OAuth redirect URI `<APP_URL>/v1/channels/oauth/instagram/callback`. 2) Set the **Deauthorize callback URL** to `<APP_URL>/v1/meta/instagram/deauthorize` and the **Data deletion request URL** to `<APP_URL>/v1/meta/instagram/delete` (App settings > Advanced, or the use case's settings). 3) Create the login configuration (**API setup with Unified login > Business login settings**, or Facebook Login for Business > Configurations): token type **Business Integration System User access token**, the **Instagram account** asset, and the permissions `instagram_basic`, `instagram_content_publish` and `business_management`, plus `instagram_manage_comments` if you want later parts of a post to go as comments on it (without it Instagram refuses each comment, the post stays published, and the copy says which permission is missing; after adding it, connect the account again). Meta's default configuration also holds `instagram_manage_messages`, which PostJr never uses; the Unified editor does not offer `business_management`, so add it under Facebook Login for Business > Configurations > Edit. Without it Meta returns no accounts from `/me/assigned_instagram_accounts`. 4) Put the Meta app's own **App ID** and **App secret** (App settings > Basic) in `.env.prod` as `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET`, and the configuration's ID as `INSTAGRAM_CONFIG_ID` (not secret); Instagram shows up on Channels only when all three are set. PostJr checks Meta's callback signatures with `INSTAGRAM_APP_SECRET`. The legal pages are the same as for Threads. While the app is in development mode, add each Instagram account that will connect under **App roles > Roles** as an **Instagram Tester** and accept the invitation in Instagram (Settings > Apps and websites > Tester invites); without Advanced Access (App Review) and Live mode only accounts with a role on the app can connect. The account must be a professional (Business or Creator) account. Accounts connect one at a time: if the person shares several, PostJr asks them to connect again with only one. The token belongs to the portfolio and, with the configuration above, does not expire; it stops working if the person removes the app from their portfolio or moves the account, and Channels then asks to reconnect. Meta documents deleting posts only for Facebook Login, so a published Instagram copy cannot be deleted from PostJr: delete it in Instagram, then use "Mark as deleted". |
| TikTok | A TikTok developer app (developers.tiktok.com) with a name, icon, category, and your website, terms and privacy URLs (`<APP_URL>`, `<APP_URL>/terms`, `<APP_URL>/privacy`, which redirect to your legal pages; TikTok asks you to verify them). Add Login Kit for Web with the redirect URI `<APP_URL>/v1/channels/oauth/tiktok/callback`, and the Content Posting API with Direct Post on; the scopes are `user.info.basic` and `video.publish`. For photo posts, TikTok pulls the photos from PostJr, so verify `<APP_URL>`'s domain (DNS TXT record) or the URL prefix `<APP_URL>/v1/public-media/` under URL properties in the portal; without it TikTok answers `url_ownership_unverified`. To let people send drafts to their TikTok inbox, add the Upload scope (`video.upload`) to the app, then set `TIKTOK_INBOX=true`; set it only once the app has that scope, or TikTok refuses every connect. Accounts connected before that must connect again. To let PostJr read TikTok numbers (views, likes, comments, shares and followers), add the Display API scopes `video.list` and `user.info.stats` to the app, then set `TIKTOK_READS=true`; set it only once the app has both scopes, or TikTok refuses every connect. Accounts connected before that must connect again: until they do, PostJr asks TikTok for nothing and says on Accounts and Analytics that reconnecting lets it read their numbers. PostJr reads only copies that have a public video (not inbox drafts, private posts or photo posts). Put the client key and client secret in `.env.prod` as `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET` (sandbox or production keys); TikTok shows up on Channels only when both are set. TikTok checks an app twice. The **app review** turns on the production keys, so anyone can connect and send drafts to their TikTok inbox; before it, use sandbox keys, which work only for the target users you list. The **audit** (Content Posting API > Direct Post > Apply) is separate and allows public posts. TikTok turns away tools that post only to your own accounts in both. Until the audit, every direct post is private ("Only me"), the TikTok account must be set to private, and at most 5 accounts a day can post directly; set `TIKTOK_AUDITED=true` only after it. PostJr posts one video or a photo carousel (up to 35 JPEG or WebP photos), or sends either to the creator's inbox as a draft, which PostJr shows as "Sent as draft", never "Published". TikTok's API cannot delete posts: delete a post in TikTok, then choose "Mark as deleted" in PostJr. TikTok asks you to connect again every 180 days. TikTok gives each app its own id for an account, so after moving from sandbox to production keys, use Reconnect on each TikTok account. PostJr matches it by handle and keeps its scheduled posts. |
| X | An app of your own at console.x.com, since X does not let a self-hosted copy use PostJr's app; prepaid credits are enough to post to your own accounts without app review. Sign in at console.x.com, accept the developer agreement, and create an app (pay-per-use, production environment). Under User authentication settings turn on OAuth 2.0, choose the app type Web App (a confidential client), set the Callback URI to `<APP_URL>/v1/channels/oauth/x/callback` and the Website URL to `<APP_URL>`. For a local live check also add `http://127.0.0.1:1337/v1/channels/oauth/x/callback` and run with `APP_URL=http://127.0.0.1:1337`: X does not take `localhost`. Under Keys and tokens copy the OAuth 2.0 Client ID and Client Secret (not the OAuth 1.0a API key and secret) into `.env.prod` as `X_CLIENT_ID` and `X_CLIENT_SECRET`; X shows up on Channels only when both are set. Buy credits and set a spending limit; each post costs about $0.015, or $0.20 with a link, alt text $0.005 for each image or video, and the daily channel check about $0.01. PostJr refreshes X's sign-in daily; if it cannot for about 6 months (the instance was off), connect X again. |
| LinkedIn | An app of your own at developer.linkedin.com, since LinkedIn does not let a self-hosted copy use PostJr's app. Create an app (LinkedIn asks for a LinkedIn Page to own it; any Page you manage will do) and, on its Products tab, request exactly two products: "Sign In with LinkedIn using OpenID Connect" and "Share on LinkedIn". Both are self-serve and need no review for posting to your own profile. On the Auth tab add the authorized redirect URL `<APP_URL>/v1/channels/oauth/linkedin/callback` (for the hosted app, `https://app.postjr.com/v1/channels/oauth/linkedin/callback`). The scopes PostJr asks for are `openid profile email w_member_social`. Copy the Client ID and the Primary Client Secret into `.env.prod` as `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`; LinkedIn shows up on Channels only when both are set. PostJr posts text, one image, up to 20 images (the composer takes 4 for now) and one video to a personal profile, and can delete a post from LinkedIn. It does not post comments or threads, and cannot read likes: comments need `w_member_social_feed` and reading counts needs `r_member_social_feed`, which Share on LinkedIn does not grant, so only part 1 of a post goes to LinkedIn. LinkedIn cannot be read back, so if PostJr loses LinkedIn's answer to a new post it waits for you to check your profile instead of guessing. LinkedIn's sign-in lasts 60 days and cannot be refreshed: the account says "Reconnect by <date>" in its last week and shows Needs reconnecting after it ends, and you connect again with one click. Company pages are a separate LinkedIn product (Community Management API, with its own app and review) and are not supported yet. |
| YouTube Shorts | A Google Cloud project of your own with the **YouTube Data API v3** enabled. On its OAuth consent screen (user type External) add the scope `https://www.googleapis.com/auth/youtube`. Create an OAuth client ID of type **Web application**, separate from the Google sign-in client below, with the authorized redirect URI `<APP_URL>/v1/channels/oauth/youtube/callback`. Put its Client ID and Client secret in `.env.prod` as `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`; YouTube Shorts shows up on Channels only when both are set. While the consent screen is in Testing, only the test users you list can connect, and each has to connect again after 7 days. Publish the app to end that; until Google verifies it, people see an "unverified app" warning and at most 100 can connect. A new project may upload 100 videos a day, shared by everyone on your instance, and YouTube's quota request form raises it. PostJr's own caps, 10 Shorts a day for each channel and 50 for each workspace, do not know your project's quota; when it runs out, the post waits until after midnight Pacific time. PostJr posts one vertical or square video of up to 3 minutes, and can delete it from YouTube. Full steps: [YouTube Shorts](networks/youtube.md). |

Optional: a network that has not yet approved your app can be offered to nobody else. Set `NETWORKS_IN_REVIEW` in `.env.prod` to its id (comma-separated, for example `tiktok,youtube,pinterest,threads,instagram`) and it shows as "Awaiting approval" and refuses a new connect or reconnect. Workspaces named in `REVIEW_WORKSPACES` (comma-separated ids, your own) can still connect it, to record the network's review demo. Accounts already connected keep publishing and refreshing. Remove a network from the list once it approves the app.

## 1. Get the code

```sh
git clone https://github.com/jhomra21/postjr.git
cd j-post
bun install
```

## 2. Let Alchemy reach your account

Alchemy creates and updates the resources. It has its own login and does not read Wrangler's. Run this once and pick your account in the browser:

```sh
bun run --cwd infra/alchemy alchemy profile edit --add Cloudflare   # choose OAuth
```

If it says no profile exists, run `bun run --cwd infra/alchemy alchemy profile create default` first. Instead of the browser sign-in, you can put `CLOUDFLARE_ACCOUNT_ID` and a `CLOUDFLARE_API_TOKEN` in `.env.prod`; the token needs edit access to Workers Scripts, D1, Workers R2 Storage and Queues, and read access to Account Settings.

## 3. Create `.env.prod`

In the repository root, next to `.env.example`:

```sh
APP_URL=https://placeholder.invalid        # replaced after the first deploy
BETTER_AUTH_SECRET=<openssl rand -base64 32>
J_POST_MASTER_KEY=<openssl rand -base64 32>
```

Keep both secrets for the life of the instance, and keep a copy somewhere safe. A new `BETTER_AUTH_SECRET` signs everyone out and breaks every password. `J_POST_MASTER_KEY` can be replaced only by rotating it (section 7); simply changing it makes every connected channel unreadable, so each has to be connected again. `.env.prod` is gitignored; never commit it.

Leave `FAKE_PROVIDER_URL` unset: it exists for the test suite.

## 4. Deploy twice

The Worker's `workers.dev` address is only known after the first deploy, and sign-in and the OAuth callbacks need it.

```sh
bun run deploy          # builds the web app, then deploys the stack as stage "prod"
```

1. Copy the printed URL, `https://<worker-name>.<your-subdomain>.workers.dev`.
2. Set `APP_URL` in `.env.prod` to it and run `bun run deploy` again.
3. Open the URL and create your account.

Do not change `APP_URL` later. Passwords are derived in the browser with the origin as part of the salt, and passkeys and sessions belong to the hostname, so a new address signs everyone out for good. A custom domain should be chosen before anyone signs up.

Alchemy keeps its deployment state in `infra/alchemy/.alchemy` (gitignored). Back that directory up. Without it, the next deploy creates a second copy of every resource instead of updating the first. To keep the state in your Cloudflare account instead and deploy from any machine, follow "Proposal: deploying from cloud sessions" in `docs/handoff.md` (`ALCHEMY_STATE=cloudflare` and `infra/alchemy/copy-state.ts`).

### Connect an MCP client

MCP clients need no separate OAuth app settings. After deployment, give the client `<APP_URL>/mcp`, or run `claude mcp add --transport http postjr https://your-instance.example/mcp`. Sign in with any method the instance supports and approve workspace access. Settings lists connected agent apps beside API keys and lets you revoke them.

The existing `APP_URL` must be the canonical public HTTPS origin. Migration `0020_mcp_oauth.sql` adds the provider's D1 tables. The Worker must receive `/.well-known/*` as well as `/api/*` and `/mcp`; the Alchemy definition includes these routes. See [MCP authorization](mcp-oauth.md) for the endpoints and limits.

## 5. Optional: GitHub and Google sign-in

- **GitHub:** Settings, Developer settings, OAuth Apps, New OAuth App. Homepage `<APP_URL>`, callback `<APP_URL>/api/auth/callback/github`.
- **Google:** Google Cloud Console, APIs & Services, Credentials, Create OAuth client ID, type Web application. Authorized redirect URI `<APP_URL>/api/auth/callback/google`. While the consent screen is in Testing, only the test users you list can sign in; publish it to open sign-in to everyone.

Add the values to `.env.prod` and deploy again:

```sh
GITHUB_CLIENT_ID=...
GITHUB_CLIENT_SECRET=...
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
```

A GitHub or Google sign-in whose verified email matches an existing account signs into that account. A password account joins only after its address is verified, which needs mail.

## 6. Optional: mail

Password reset and email verification send mail over SMTP, by default through a Gmail account. In that Gmail account, turn on 2-step verification, create an app password, and add your domain address under Settings > Accounts > "Send mail as" (server `smtp.gmail.com`, port 465, the app password). Gmail keeps the From address only when it is a verified alias of the account. A domain of your own is needed for the address (about $11 a year at Cloudflare Registrar); Cloudflare Email Routing can forward its inbound mail to the same Gmail account. Gmail limits how many mails an account sends a day.

```sh
MAIL_FROM=PostJr <no-reply@your-domain.example>
SMTP_USER=you@gmail.com
SMTP_PASSWORD=<app password>
```

`SMTP_HOST` and `SMTP_PORT` default to `smtp.gmail.com` and `465` (implicit TLS); set them for another server that offers implicit TLS.

Deploy again. `GET <APP_URL>/v1/health` then reports `"mail": true`, and the sign-in page shows "Forgot your password?".

"Help and feedback" (web app, `postjr support`, the `contact_support` tool) stores each request in the database and, with mail on, emails it to `SUPPORT_EMAIL` (default `support@postjr.com`) with the person's address as Reply-To. Set `SUPPORT_EMAIL` to your own inbox on a self-hosted instance. Without mail the request is still stored (table `support_request`) and the person still sees "Thanks, we got it". Each person may send 10 an hour.

## Legal pages

The privacy, terms and data-deletion text is on the public site (`apps/site/src/legal-pages.ts`), not in the app. The app's `<APP_URL>/privacy`, `<APP_URL>/terms` and `<APP_URL>/data-deletion` answer 301 to the same paths on `SITE_URL`, and the sign-in page links there. `SITE_URL` is optional and defaults to `https://postjr.com`, whose pages describe the hosted PostJr, not your instance. Set it to the origin of your own pages: deploy the site with `SITE_DOMAIN` (`bun run --cwd apps/site build` after editing `legal-pages.ts`), or any host that serves those three paths. A deletion address with a code (`<APP_URL>/data-deletion?code=...`, which Meta's callback hands out) stays in the app.

## 7. After deploying

- **Scheduling.** Each workspace's alarm publishes posts at their time; nothing polls. The one cron runs once a day (04:17 UTC) to refresh channel tokens, check channels, and re-arm every workspace as a last resort.
- **Backups.** `bun run backup` exports the database to `~/j-post-backups` (it needs `bunx wrangler login` once). D1 also keeps 7 days of point-in-time history on the Free plan; the README shows how to restore. Uploaded media lives in R2 and is not in the export.
- **Updating.** `git pull`, `bun install`, then `bun run deploy`. Alchemy applies new database migrations as part of the deploy. To preview what a deploy changes, run `bun run --cwd infra/alchemy alchemy plan --no-input --env-file ../../.env.prod --stage prod alchemy.run.ts`; on an existing instance it should show only updates.
- **Rotating the master key.** `J_POST_MASTER_KEY` encrypts each channel's tokens and the app secret PostJr holds for each Mastodon server. To replace it, for example after `.env.prod` was exposed:
  1. In `.env.prod`, move the old value to `J_POST_MASTER_KEY_PREVIOUS`, set `J_POST_MASTER_KEY` to a new `openssl rand -base64 32`, and deploy. Both keys now open stored values; new ones are sealed with the new key.
  2. The next daily run re-seals what the old key sealed, 50 channels and 50 Mastodon servers per run, and logs `Master key rotation: re-sealed <n>, <m> left.` in Workers Logs. Wait for `0 left`, from a run that starts at least 2 hours after step 1 and after the deploy reached 100% of traffic. Connection attempts and the media links networks download from were sealed with the old key and last up to 2 hours. A Worker version still serving during a gradual deploy, or a request that started before the deploy, can save refreshed tokens sealed with the old key after a run reported `0 left`; a run that starts after the rollout ends re-seals them. If the count stops at the number the log reports as "open with neither key", those channels were already unreadable before the rotation (sealed under a key that is gone): connect them again, and they count down with the rest. `Master key rotation failed` means `J_POST_MASTER_KEY_PREVIOUS` is not a valid key.
  3. Remove `J_POST_MASTER_KEY_PREVIOUS` and deploy again.

  Keep the old key with any database backup or Time Travel point from before step 2 finished. After restoring one, set the old key as `J_POST_MASTER_KEY_PREVIOUS` again until the next daily run reports `0 left`.

  Rotation protects what is stored from the old key from then on. It cannot take back tokens someone already decrypted: if the database leaked together with the key, also revoke PostJr's access on each network (on Bluesky delete the app password; elsewhere use the network's settings for connected apps), then connect each channel again.
- **Limits.** The Free plan gives each invocation 10 ms of CPU. PostJr keeps its work inside that, and Workers Logs report any invocation that runs out (`exceededCpu`). Workers Paid ($5 a month) raises it to 30 s.

## Removing an instance

`bun run --cwd infra/alchemy destroy` deletes every resource the stack created, including the database and the uploaded media. Back up first.
