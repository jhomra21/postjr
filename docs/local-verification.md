# Local verification and first deploy

Instructions for a Claude Code session on the owner's machine. Everything here builds on the current branch (`claude/keen-noether-1lmham`, also pushed as `docs/initial-product-architecture` for PR #1). Read AGENTS.md and docs/implementation-plan.md first.

## What is already verified, and what this covers

The cloud session that built this verified everything that runs locally against the fake network: 39 end-to-end specs, including sign-in, the publishing failure table, a mid-publish restart, a ten-channel fan-out, async processing, live updates and the official MCP client.

It could not verify anything that needs real accounts or a Cloudflare login. This document covers those:

1. GitHub and Google sign-in.
2. Real Bluesky and Mastodon posts, with and without images.
3. Mastodon's `Idempotency-Key` replay, which reconciliation relies on.
4. MCP from a real MCP client.
5. Deploying to the Workers Free plan, and whether J-Post fits its limits.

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

The owner already has Better Auth and OAuth credentials from other Cloudflare projects. Ask where they keep them (often `.dev.vars` or `.env` in a sibling project) and copy the values into this repo's `.env`, starting from `.env.example`. J-Post's names may differ:

| J-Post variable | Usual name elsewhere | Local value |
|---|---|---|
| `APP_URL` | `BETTER_AUTH_URL` | `http://localhost:1337` |
| `BETTER_AUTH_SECRET` | same | any existing secret, or `openssl rand -base64 32` |
| `J_POST_MASTER_KEY` | none, new | `openssl rand -base64 32`; J-Post-only, never reuse another value |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | same | from a GitHub OAuth app |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | same | from a Google OAuth client |

OAuth callbacks must match exactly:

- **GitHub** allows one callback URL per OAuth app. If the owner's existing app points elsewhere, ask them to create a "J-Post (local)" app with callback `http://localhost:1337/api/auth/callback/github`.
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
3. Sign out. For a verified social account, sign in through the other provider with the same verified email. Expect the same account. For an email/password account, social sign-in with the same email must fail with `account_not_linked` on the sign-in screen. Password accounts stay unverified because J-Post sends no mail.
4. Better Auth allows 3 email sign-ins per 10 seconds, so a 429 after fast retries is expected.
5. Password sign-up and sign-in derive a key in the browser with 600,000 PBKDF2-HMAC-SHA256 iterations. The form stays busy while deriving. Verify a wrong password fails, then sign in with the correct one. API password clients must call the shared `derivePasswordKey` helper with the instance origin before sending a password. Raw passwords return a 4xx.
6. In Settings, name and add a passkey. Confirm its name and created date appear. Sign out, choose "Sign in with a passkey", and expect Queue. Delete it in Settings and confirm it disappears after reloading. The e2e suite repeats this with Chromium's virtual authenticator at `http://localhost:8790` and saves screenshots and a JSON receipt. Real Windows Hello, phone and security-key flows still need a manual check.

### 3.2 Bluesky and Mastodon

1. On the Channels page, connect a Bluesky test account with an app password (Bluesky settings, Privacy and security, App passwords).
2. Connect a Mastodon test account by entering its server. J-Post registers its own app on the server; the callback is `http://localhost:1337/v1/channels/mastodon/callback`.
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
    -d '{"status":"J-Post idempotency check","visibility":"direct"}' | grep -o '"id":"[0-9]*"' | head -1
done
```

Both lines should print the same id. Delete the status and the token afterwards. If the ids differ, Mastodon reconciliation must fall back to listing statuses; record it as a failure.

### 3.4 MCP from a real client

With the API key from 3.2:

```sh
claude mcp add --transport http jpost-local http://localhost:1337/mcp --header "Authorization: Bearer jp_..."
```

In a new Claude Code session, list the J-Post tools, create a post, schedule it to the test channels, and follow each publication with `get_publication`. Remove the server afterwards with `claude mcp remove jpost-local`.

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
GITHUB_CLIENT_ID=...                       # a separate "J-Post" GitHub app for production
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

1. **The cron publishes on its own.** Schedule a post 3 minutes ahead, close the tab, and confirm it publishes within a minute of its time. A new Cron Trigger can take a few minutes to start after the first deploy.
2. **Live updates over `wss://`.** Keep the Queue page open while a post publishes and confirm it updates without a reload.
3. **MCP against production.** Add it with `claude mcp add --transport http jpost <APP_URL>/mcp --header "Authorization: Bearer jp_..."`.

### 4.6 Free plan limits

These are the estimates most likely to be wrong. Use the Worker's Metrics and Observability pages in the Cloudflare dashboard, or `bun run --cwd infra/alchemy alchemy logs --stage prod --env-file ../../.env.prod --tail` while you test. That stream shows HTTP requests only. Workers Logs, on the Worker's Observability page, list every invocation with its type and CPU time, including queue and cron.

| Check | Limit | If exceeded |
|---|---|---|
| CPU time of `POST /api/auth/sign-in/email` | 10 ms per invocation | The browser now does the slow PBKDF2 hash. The Worker uses a cheap HMAC with a cached HKDF-derived pepper instead of the scrypt that measured 112–121 ms. Measured after deploying: 34 ms on a fresh isolate, 14 ms warm, 8 ms for a refused raw password. Most of the rest is Better Auth's request handling. |
| CPU time of queue invocations publishing images to several channels | 10 ms | The first deploy measured 17–31 ms for one message and 59 ms for a 4-image post to two channels, with no CPU-limit kills. A smaller `batchSize` in `infra/alchemy/alchemy.run.ts` cannot bring one message under 10 ms; if invocations start failing with 1102, profile the publish path first. |
| `exceededResources` or "Too many subrequests" | 50 external requests per invocation | Same: lower `batchSize`. J-Post treats this error as a retry, not an unclear publish. |
| Queue operations per day | 10,000 | Expect a few hundred per day. More means a retry loop; find it in the logs. |
| Durable Object requests and D1 rows per day | 100,000 each | Expect well under 5% |

Measure the first two with the posts from 4.5. Publish one post with 4 images to both Bluesky and Mastodon at once, because that is the heaviest single message.

## 5. Report

Commit fixes with clear messages, run `bun run typecheck` and `bun run e2e` before every push, and push to both branches. Fill this in and give it to the owner:

| Check | Local | Production | Notes |
|---|---|---|---|
| A second account gets its own workspace | | | |
| GitHub sign-in, same email | | | |
| Google sign-in, same email | | | |
| Bluesky text post with link and hashtag | | | |
| Bluesky image post with alt text | | | |
| Mastodon text and image posts | | | |
| Mastodon idempotency replay returns the same id | | n/a | |
| Queue updates live as each result lands | | | |
| MCP: list, create, schedule, follow | | | |
| Cron publishes with the tab closed | n/a | | |
| Sign-in CPU time under 10 ms | n/a | | |
| Queue CPU time and subrequests within limits | n/a | | |
| Images binding works on the Free plan | n/a | | |
