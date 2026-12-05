# PostJr

PostJr is a social publishing app for people who manage multiple accounts.

Write once, customize per network, attach images or a video (cropped, trimmed and compressed in your browser), and schedule delivery. PostJr publishes from Cloudflare without a browser open, each network on its own, and the queue page shows every result the moment it lands. You can drive it from the web app, the REST API, or an MCP client.

Status: first version in progress, with a private workspace per account. At launch Bluesky, Mastodon, X (on the instance owner's prepaid X API credits), TikTok (video, private until TikTok audits the app) and LinkedIn (personal profiles; text, images and video, with sign-in renewed every 60 days) are live. Threads, Instagram and Facebook show as "Awaiting approval" until Meta approves the app; Threads and Instagram are built against a fake network, and `META_APPS_LIVE=true` turns them on. See [the implementation plan](docs/implementation-plan.md) for the milestone table.

## Stack

- Solid 2 single-page app (release candidate), served as static assets by the Worker.
- One Cloudflare Worker for the API, Better Auth, the MCP server, the publish scheduler (a Durable Object alarm per workspace, with a cron backstop) and the queue consumer.
- Effect 4 for the API and typed errors; Cloudflare D1, R2, Queues and Images.
- Alchemy 2 (beta) declares the resources and runs them locally with `alchemy dev`.
- Bun for packages and scripts; Playwright for end-to-end tests.

## Run it locally

Requires Bun 1.4 and Node 22.12 or newer (for Playwright).

```sh
bun install
cp .env.example .env
# Fill BETTER_AUTH_SECRET and J_POST_MASTER_KEY with: openssl rand -base64 32
bun run dev            # builds the SPA and serves everything on http://localhost:1337
bun run dev:web        # optional: Vite with hot reload on :5173, proxying to :1337
```

Anyone can sign up. Each account gets a private workspace. For GitHub or Google sign-in, set their client id and secret in `.env` with callback `http://localhost:1337/api/auth/callback/github` (or `/google`). Matching verified social accounts can link. A password account links to a GitHub or Google sign-in with its email only after its address is verified, which needs mail (below) and opening the link while signed in to that account; without mail it never links.

Password sign-in derives a key in the browser with PBKDF2 before sending it over HTTPS. The Worker stores only a peppered HMAC to avoid a slow server hash on the Workers Free plan. API password clients must use `derivePasswordKey` from `packages/domain/src/password.ts` with the instance origin. Treat that key as a password, never log it, and keep `APP_URL` and `BETTER_AUTH_SECRET` stable. Changing either invalidates password sign-in. Settings changes the password (both keys derived in the browser) and signs out other devices. With `MAIL_FROM`, `SMTP_USER` and `SMTP_PASSWORD` set (see `.env.example`), "Forgot your password?" emails a reset link and sign-up emails a verification link; the reset page derives the new key in the browser and signs out every other session. Without them PostJr sends no mail and offers neither.

Add a passkey in Settings, then use "Sign in with a passkey" on the sign-in screen. Passkeys require HTTPS or localhost and belong to the instance hostname. Use `localhost`, not `127.0.0.1`, for local passkey checks.

Connect Bluesky with an app password and Mastodon by entering your server. Mastodon redirects back to `<APP_URL>/v1/channels/mastodon/callback`.

## Test it

```sh
bun run typecheck
bun run e2e            # builds once, then starts an isolated Worker and fake network per Playwright worker
```

The suite runs up to eight workers, about one per 3 GiB of memory (`E2E_WORKERS` sets the count). Each worker gets an isolated local state directory, Worker, fake provider, owner account and receipt file. Reports land in `e2e/report`, traces, screenshots and per-worker receipts in `e2e/results`.

To publish real posts through a running instance, create an API key in Settings and run:

```sh
JPOST_API_KEY=jp_... BLUESKY_HANDLE=you.bsky.social BLUESKY_APP_PASSWORD=xxxx-xxxx-xxxx-xxxx bun run live bluesky
JPOST_API_KEY=jp_... bun run live mastodon   # connect Mastodon in the web app first
```

## Deploy your own instance

[docs/self-hosting.md](docs/self-hosting.md) is the full guide: Cloudflare credentials, secrets that must never change, the two-step first deploy, GitHub and Google sign-in, mail, backups, updates, and which networks need developer apps of your own. In short:

Create `.env.prod` with `APP_URL=https://<worker>.<subdomain>.workers.dev` and fresh secrets, log in to Cloudflare for Alchemy (`bun run --cwd infra/alchemy alchemy profile`), then:

```sh
bun run deploy
```

Alchemy keeps deployment state in `infra/alchemy/.alchemy`; keep that directory if you deploy from one machine. Register production OAuth callbacks for GitHub and Google with the deployed URL.

### Backups

`bun run backup` exports the production D1 database to `~/j-post-backups/JPost-Db-prod-…-<time>.sql` (`bun run backup <stage> <directory>` for another stage or place; it refuses a directory inside the repository). It needs Wrangler signed in to the account (`bunx wrangler login`) or `CLOUDFLARE_API_TOKEN` with D1 edit access. Uploaded media lives in R2 and is not part of it.

D1 also keeps a point-in-time history (Time Travel): 7 days on the Free plan, 30 on Workers Paid. To roll the database back:

```sh
bunx wrangler d1 time-travel info JPost-Db-prod-<suffix>                                  # the current bookmark; note it
bunx wrangler d1 time-travel restore JPost-Db-prod-<suffix> --timestamp 2026-11-06T09:00:00Z
```

A restore replaces the whole database and prints the bookmark from before it, so restoring to that bookmark undoes it. To rebuild from a backup file instead, create an empty database and run `bunx wrangler d1 execute <name> --remote --file <backup>.sql`.

## Agents and the CLI

Web, MCP and the CLI are presentations of one API (`docs/one-api-many-clients.md`): each calls the endpoints in `packages/domain/src/api.ts` through `packages/client`.

Connect an MCP client with your instance's URL, then sign in in the browser and approve its workspace access:

```sh
claude mcp add --transport http postjr https://your-instance.example/mcp
```

For Claude.ai, ChatGPT custom connectors, or Cursor, add the same `/mcp` URL and follow the client's sign-in prompt. No API key is needed. Settings lists connected agent apps beside API keys; Revoke stops their access immediately. The client controls whether local HTTP development URLs are allowed.

API keys still work unchanged for MCP, REST, and the CLI. Make one in Settings and send it as `Authorization: Bearer <key>`. Only a signed-in session can manage keys or connected apps. [MCP authorization details](docs/mcp-oauth.md) cover discovery, token storage, and registration limits.

- **REST:** `/v1`, described at `/v1/openapi.json`.
- **MCP:** `/mcp`. Each tool calls one endpoint and lists it in `_meta["postjr/endpoint"]`: `list_channels`, `check_channel`, `get_tiktok_options`, `get_media`, `list_posts`, `get_post`, `create_post`, `create_posts` (up to 20), `update_post`, `schedule_post`, `cancel_post`, `delete_posts`, `list_publications`, `get_publication`, `resolve_publication`, `delete_publication`, `mark_publication_deleted` and `delete_from_networks`. Deleting from the networks really removes the posts there, in the background, with a result per network.
- **CLI:** `bun run cli -- <command>` (or `bun apps/cli/src/main.ts`). `postjr login` (`--url <instance>` for anything but https://app.postjr.com) reads the key from a prompt or stdin, checks it and saves both in `~/.config/j-post/config.json` (mode 0600; `JPOST_CONFIG` moves it; `POSTJR_URL` with `POSTJR_API_KEY`, or `POSTJR_API_KEY` alone, override it; the `JPOST_` names still work; a saved key is never sent to another URL). `bun run --cwd apps/cli pack:npm` bundles it for plain Node into `apps/cli/npm/postjr.js`; `npm pack` there makes the `postjr` package. Commands: `status`, `whoami`, `channels`, `media`, `posts`, `publications`; `--help` on any of them. Output is JSON on stdout; a failure is JSON on stderr with exit code 1.

## Plans

- [Implementation plan](docs/implementation-plan.md)
- [Spike notes](docs/spike-notes.md)
- [Local verification and first deploy](docs/local-verification.md)
- [Architecture](docs/architecture.md)
- [Product and business](docs/product-and-business.md)
- [Engineering instructions](AGENTS.md)

No license has been selected yet. Postiz is AGPL-3.0; PostJr is an independent implementation. Do not copy Postiz source code or UI assets into this repository.
