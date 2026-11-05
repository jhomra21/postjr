# Handoff: continuing J-Post in a cloud session

Written on 2026-11-04 at the end of a local Windows session. Read AGENTS.md, then this file, then the docs it points to.

## Where things stand

- Branch `claude/keen-noether-1lmham` holds all work. Push every commit to it and to `docs/initial-product-architecture` (PR #1, https://github.com/jhomra21/j-post/pull/1). Never force-push.
- Production runs at https://jpost-worker-prod-i4o4rxjfbvwr2rhj.jhonra121.workers.dev on the owner's Cloudflare account (Workers Free plan), deployed from commit `34c8667` on 2026-11-05.
- Before every push: `bun run typecheck` and `bun run e2e` (65 specs, about 7 minutes). Known flake: "files that are not usable video are refused" in `video.spec.ts` can fail with `socket hang up (ECONNRESET)`, because the Worker answers 422 from the headers before the local runtime has read the body. A rerun passes.
- **Round 2 is verified locally and in production** (`docs/local-verification.md`, R4 holds the table). Still open: Safari and phones, and a 60–95 MB video.
- Location: the composer strips it in the browser; the Worker strips image uploads, checks a video's metadata boxes with R2 range reads and copies it through the sanitizer only when it carries location, and strips images again on publication. Streaming every video through JavaScript cost about 25 ms of CPU per MB in production (918 ms for a 37 MB upload), so stored videos are never re-streamed. A raw phone video with location sent through the API still costs that much once, at upload.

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
2. **Cloud deploys** (see rule 2, and the proposal below). Waiting on the owner.
3. **Queue CPU.** Profiled in the cloud session (local workerd, Bun and V8 harnesses; production numbers still need a deploy). Startup is not charged to invocations: module evaluation has its own 1 s budget. What is charged is lazy first-call setup, JavaScript around I/O (the D1 wrapper, buffer copies), and WebCrypto. A queue batch shares one 10 ms budget and 50 subrequests across its messages. Done: one fewer D1 read per publish message (the attempt insert's change count replaces the ownership SELECT), facet regexes skipped when the text has no `http`, `#` or `@`. These save about 3–5 ms cold. A single cold image message still measured 14–27 ms, so no safe change gets image posts under 10 ms. Owner decisions, with measured effect:
   - `batchSize: 1` in `infra/alchemy/alchemy.run.ts`: each message gets its own 10 ms and 50 subrequests (the 59 ms case was two channels in one batch). No saving per message. Untested against `concurrency.spec.ts`, which relies on a batch running channels together.
   - Replace Effect with plain async on the queue path: 17.3 → 9.3 ms cold on V8 for a text post. Conflicts with AGENTS.md ("Effect for service lifecycle and errors") and rewrites the timeout, lease and record logic. Not recommended without the owner's call.
   - Workers Paid: lifts the limit to 30 s by default; `limits.cpu_ms` is not available on Free.
4. **Scheduling posts with images.** Done: image bytes go to the Images binding as one chunk instead of a Blob stream read in 4 KiB pieces (measured 21–24 → 9–10 ms per rendition of a 3 MB original; `info()` on upload 18 → 5 ms), and each original is read from R2 once per schedule instead of once per profile. Better Auth's context is now built at startup (`await auth.$context` in `caller.ts`), which cut the first session request in an isolate from 18–45 to 14–17 ms. A schedule with images still builds renditions inline at about 10 ms each. To get under 10 ms, build renditions after upload instead (a `render` queue message per asset and profile, sent from `storeUpload`; keep the inline build as the fallback when a rendition is missing, since `INSERT OR IGNORE` already makes a duplicate build harmless; give renders their own queue or `batchSize: 1` so four do not share one budget). Measured: a schedule with ready renditions costs 0.65–1.6 ms, and each render message 4–7 ms for originals up to 3 MB. Not built yet: it adds a message kind that runs outside a channel lease, and the first numbers from production should decide it.
5. **Password change and reset.** Change is done (Settings → Password; `e2e/specs/password.spec.ts`). Reset is not built, because J-Post sends no mail.
6. **Post deletion on the networks.** Done: `POST /v1/publications/:id/delete`, the `delete_publication` MCP tool, and "Delete from <network>" on each published item (`e2e/specs/deletion.spec.ts`). Migration `0005_deletion.sql` must reach production with the next deploy. Check it once against real Bluesky and Mastodon posts.
7. Small: confirm a 4-image post shows all four images on Bluesky and Mastodon (published fine, image count not checked before cleanup).

## Useful facts

- Use `bun run --cwd infra/alchemy alchemy ...`, not `bunx`: on Windows `bunx` mistakes the local Alchemy binary for a git URL.
- Non-interactive deploys need `--yes`: `bun run --cwd apps/web build && bun run --cwd infra/alchemy deploy --yes` (build first, or the old web app ships).
- `alchemy logs --tail` shows HTTP requests only. Workers Logs show every invocation type with CPU time.
- Resetting local dev data: `rm -rf infra/alchemy/.alchemy/local infra/alchemy/.alchemy/state/JPost/dev_*` (never the `prod` state).
- Running two e2e suites at once breaks both: Playwright clears `e2e/results` at startup.

## Proposal: deploying from cloud sessions

Nothing here has been done. The owner decides and runs every step from the Windows machine that holds the state.

Alchemy 2.0.0-beta.85 ships a state store that runs on the owner's own Cloudflare account: `Cloudflare.state()` in `@alchemy.run/cloudflare` (`src/StateStore/State.ts`). It deploys a Worker named `alchemy-state-store` with a SQLite Durable Object, and keeps its bearer token and encryption key in Cloudflare Secrets Store. Secrets Store is available on the Free plan, with 100 secrets and one store per account. `alchemy state migrate` copies existing local stages into the configured store, and `--rollback` moves them back.

1. On the Windows machine, back up `infra/alchemy/.alchemy/state` again.
2. In `infra/alchemy/alchemy.run.ts`, choose the store from the environment, for example `state: process.env.ALCHEMY_STATE === "cloudflare" ? Cloudflare.state() : Alchemy.localState()`, and commit it. The stack's `state` layer also applies to `alchemy dev` (beta.85 has no dev override), so a plain switch would make local dev and e2e need a Cloudflare login. Set `ALCHEMY_STATE=cloudflare` only where deploys run.
3. With `ALCHEMY_STATE=cloudflare` set, run `bun run --cwd infra/alchemy alchemy state bootstrap` (it provisions the store) and then `bun run --cwd infra/alchemy alchemy state migrate --stage prod`.
4. Run `bun run --cwd apps/web build && bun run --cwd infra/alchemy deploy --yes`. The plan should show no creates. If it shows any, stop and roll back with `alchemy state migrate --rollback`.
5. Give the cloud environment `ALCHEMY_STATE=cloudflare`, a Cloudflare API token scoped to this account (Workers Scripts, D1, R2, Queues, Secrets Store, and Account Settings read), plus `BETTER_AUTH_SECRET`, `J_POST_MASTER_KEY`, and the GitHub/Google client values from `.env.prod`. Store them as environment secrets, not in the repository.

After that, a cloud session can deploy with the same command, and local dev keeps using its own local stages. Until the owner finishes step 4, rule 1 still applies.
