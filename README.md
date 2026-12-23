<div align="center">

<a href="https://postjr.com">
  <img src="apps/site/public/og.png" alt="PostJr: the week calendar with scheduled posts for X, Bluesky, Threads and Instagram." width="100%" />
</a>

<p><strong>A social media scheduler for creators and small businesses.</strong><br />
Write a post once, pick the accounts and choose a time.<br />
PostJr publishes it from Cloudflare, so nothing has to stay open.</p>

<p>
  <a href="https://www.solidjs.com"><img src="https://shieldcn.dev/badge/Solid-2.svg?logo=solid&amp;variant=secondary&amp;mode=dark" alt="Solid 2" /></a>
  <a href="https://effect.website"><img src="https://shieldcn.dev/badge/Effect-4.svg?variant=secondary&amp;mode=dark" alt="Effect 4" /></a>
  <a href="https://developers.cloudflare.com/workers/"><img src="https://shieldcn.dev/badge/Cloudflare-Workers.svg?logo=cloudflare&amp;variant=secondary&amp;mode=dark" alt="Cloudflare Workers" /></a>
  <a href="https://postjr.com/agents"><img src="https://shieldcn.dev/badge/MCP-server.svg?logo=lu:Bot&amp;variant=secondary&amp;mode=dark" alt="MCP server" /></a>
  <a href="./LICENSE"><img src="https://shieldcn.dev/badge/license-AGPL--3.0.svg?logo=lu:Scale&amp;variant=secondary&amp;mode=dark" alt="AGPL-3.0 license" /></a>
</p>

<p>
  <a href="https://postjr.com"><strong>Website</strong></a> ·
  <a href="https://app.postjr.com"><strong>App</strong></a> ·
  <a href="https://postjr.com/features"><strong>Features</strong></a> ·
  <a href="https://postjr.com/agents"><strong>Agents</strong></a> ·
  <a href="https://postjr.com/pricing"><strong>Pricing</strong></a>
</p>

</div>

## What it does

- **Publishes on its own.** A Cloudflare Worker sends each post at its time, one network at a time, with your laptop closed.
- **Many networks.** X, Bluesky, Mastodon, LinkedIn personal profiles, YouTube Shorts, Discord, Telegram and Slack publish today. TikTok videos and photos go to your TikTok inbox as drafts you finish in the app; posting straight to a public profile waits for TikTok's audit. Threads, Instagram and Pinterest are built and show "Awaiting approval" until each network approves PostJr's app.
- **One API for every client.** The web app, the REST API, the `postjr` CLI and the MCP server all call the same endpoints.
- **Built for agents.** Claude, ChatGPT and Codex can draft, schedule and check posts through the MCP server at `https://app.postjr.com/mcp`.
- **Threads, replies and repeats.** Replies can wait for time, likes or replies. Posts can repeat daily, weekly or monthly.
- **Review and results.** Clients approve posts through a review link. Analytics read likes, replies and views from X, Bluesky, Mastodon and YouTube.

On your own instance, X runs on your prepaid X API credits, `META_APPS_LIVE=true` turns on Threads and Instagram, and `NETWORKS_IN_REVIEW` lists the networks still waiting. See [the implementation plan](docs/implementation-plan.md) for the milestone table.

## Stack

- Solid 2 single-page app, served as static assets by the Worker.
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
- **MCP:** `/mcp`. Each tool calls one endpoint and lists it in `_meta["postjr/endpoint"]`. The tools cover posts, scheduling, media, accounts, groups, feeds, webhooks, review links and analytics. `delete_from_networks` really removes the posts from the networks, in the background, with a result per network.
- **CLI:** `bun run cli -- <command>` (or `bun apps/cli/src/main.ts`). `postjr login` (`--url <instance>` for anything but https://app.postjr.com) reads the key from a prompt or stdin, checks it and saves both in `~/.config/j-post/config.json` (mode 0600; `JPOST_CONFIG` moves it; `POSTJR_URL` with `POSTJR_API_KEY`, or `POSTJR_API_KEY` alone, override it; the `JPOST_` names still work; a saved key is never sent to another URL). `bun run --cwd apps/cli pack:npm` bundles it for plain Node into `apps/cli/npm/postjr.js`; `npm pack` there makes the `postjr` package. Commands: `status`, `whoami`, `channels`, `media`, `posts`, `publications`; `--help` on any of them. Output is JSON on stdout; a failure is JSON on stderr with exit code 1.

## Plans

- [Implementation plan](docs/implementation-plan.md)
- [Spike notes](docs/spike-notes.md)
- [Local verification and first deploy](docs/local-verification.md)
- [Architecture](docs/architecture.md)
- [Product and business](docs/product-and-business.md)
- [Engineering instructions](AGENTS.md)

## License

PostJr is licensed under the [GNU Affero General Public License v3.0](LICENSE). You may run, change and host your own copy; if you offer a changed copy to others over a network, you must share your changes under the same license. The `postjr` command line on npm stays MIT, as published.

Postiz is also AGPL-3.0, but PostJr is an independent implementation. Do not copy Postiz source code or UI assets into this repository.
