# Handoff: continuing J-Post in a cloud session

Written on 2026-11-04 at the end of a local Windows session. Read AGENTS.md, then this file, then the docs it points to.

## Where things stand

- Branch `claude/keen-noether-1lmham` holds all work. Push every commit to it and to `docs/initial-product-architecture` (PR #1, https://github.com/jhomra21/j-post/pull/1). Never force-push.
- Production runs at https://jpost-worker-prod-i4o4rxjfbvwr2rhj.jhonra121.workers.dev on the owner's Cloudflare account (Workers Free plan), deployed from commit `ec461b7`.
- Before every push: `bun run typecheck` and `bun run e2e` (43 specs, about 6 minutes; all pass at `ec461b7`).

### Done in this session

| Area | Result |
|---|---|
| Local verification (docs/local-verification.md, section 3) | Passed: sign-in, Bluesky and Mastodon text and image posts, Mastodon idempotency replay, live queue, MCP from Droid |
| First deploy (section 4) | Passed: deploy twice, Images binding on the Free plan, cron with no tab open, live updates over `wss://`, MCP against production |
| Free plan limits (section 4.6) | 0 CPU-limit kills. Cron 4–8 ms. Queue 17–59 ms per invocation. Old password sign-in 112–121 ms; see "Password sign-in" below |
| e2e on Windows | `e2e/start-worker.ts` and `e2e/process-tree.ts` replaced the bash launcher |
| Accounts | Open sign-up. Every account gets a private workspace. GitHub or Google with a matching verified email signs into the existing account; neither links to an unverified password account (pre-hijack protection) |
| Tenant isolation | Audited every endpoint; fixed foreign variant channels and Mastodon OAuth state. `e2e/specs/tenants.spec.ts` covers REST, MCP, media and live events |
| OAuth errors | A refused or failed social sign-in returns to the sign-in screen with the reason, instead of raw JSON |
| Password sign-in | The browser derives the password key (PBKDF2-SHA256, 600,000 iterations, salt from origin and email; `packages/domain/src/password.ts`). The Worker stores only `jp1$` + HMAC-SHA256 under a key derived from `BETTER_AUTH_SECRET` (`apps/worker/src/password.ts`). Raw passwords are refused |
| Passkeys | `@better-auth/passkey` 1.7.17, migration `0004_passkey.sql`, Settings section, "Sign in with a passkey". `e2e/specs/passkeys.spec.ts` uses Chromium's virtual authenticator |

After the browser-hashing deploy, password sign-in measured 34 ms of CPU on a fresh isolate and 14 ms warm (from 112–121 ms). A refused raw password took 8 ms and a passkey list call 5 ms, so most of what remains is Better Auth's request handling, not hashing.

## Rules for the cloud session

1. **Do not deploy from the cloud yet.** Alchemy keeps deployment state in `infra/alchemy/.alchemy/state/JPost/prod` on the owner's Windows machine (gitignored; backup in `Documents\j-post-alchemy-state-backup`). Deploying without it creates a second copy of every resource. Production secrets (`BETTER_AUTH_SECRET`, `J_POST_MASTER_KEY`) live only in that machine's `.env.prod`; a different value signs everyone out (and changes every password hash) or makes stored channel credentials unreadable.
2. To enable cloud deploys, first propose a plan to the owner: move Alchemy state to a remote store (Alchemy 2 has state-store support; verify against the alchemy 2.0.0-beta.85 source before changing `infra/alchemy/alchemy.run.ts`), and have the owner load the production secrets into the cloud environment's secret store. Do not guess the secret values or generate new ones for production.
3. Local commands work on Linux as documented; `bun run dev` and `bun run e2e` need no Cloudflare login. Install browsers with `bunx --cwd e2e playwright install chromium` (add `--with-deps` on a fresh Linux image).
4. Never print or commit secrets. `.env` and `.env.prod` are gitignored.

## Open work, in suggested order

1. **Production GitHub sign-in.** The owner creates a GitHub OAuth app with callback `https://jpost-worker-prod-i4o4rxjfbvwr2rhj.jhonra121.workers.dev/api/auth/callback/github`, puts its ID and secret in `.env.prod`, and redeploys from the machine that holds the state.
2. **Cloud deploys** (see rule 2).
3. **Queue CPU.** Queue invocations use 17–59 ms of CPU against the Free plan's 10 ms and pass only through Cloudflare's tolerance. Profile `apps/worker/src/publisher/consume.ts` (credential decryption, image handling, Effect overhead) before considering Workers Paid. Measure with one Workers Logs query (Observability page, or `POST /accounts/{id}/workers/observability/telemetry/query`), not repeated GraphQL Analytics calls.
4. **Scheduling posts with images** took 83 ms of CPU in one request (`POST /v1/posts/:id/schedule`, image snapshots). Same approach as item 3.
5. **Password change and reset.** Not built. Any new flow must derive the key in the browser with `derivePasswordKey`; the Worker refuses raw passwords.
6. **Post deletion on the networks.** J-Post cannot delete published posts yet; test posts were removed by hand.
7. Small: confirm a 4-image post shows all four images on Bluesky and Mastodon (published fine, image count not checked before cleanup).

## Useful facts

- Use `bun run --cwd infra/alchemy alchemy ...`, not `bunx`: on Windows `bunx` mistakes the local Alchemy binary for a git URL.
- Non-interactive deploys need `--yes`: `bun run --cwd infra/alchemy deploy --yes`.
- `alchemy logs --tail` shows HTTP requests only. Workers Logs show every invocation type with CPU time.
- Resetting local dev data: `rm -rf infra/alchemy/.alchemy/local infra/alchemy/.alchemy/state/JPost/dev_*` (never the `prod` state).
- Running two e2e suites at once breaks both: Playwright clears `e2e/results` at startup.
