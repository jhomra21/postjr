# Handoff: continuing J-Post in a cloud session

Written on 2026-11-05 at the end of a local Windows session. Read AGENTS.md, then this file, then the docs it points to.

## Where things stand

- Branch `claude/keen-noether-1lmham` holds all work. Push every commit to it and to `docs/initial-product-architecture` (PR #1, https://github.com/jhomra21/j-post/pull/1). Never force-push.
- Production runs at https://jpost-worker-prod-i4o4rxjfbvwr2rhj.jhonra121.workers.dev on the owner's Cloudflare account (Workers Free plan, 10 ms CPU per invocation), deployed from `a8f418a` on 2026-11-05 with migrations 0001–0008.
- Before every push: `bun run typecheck` and `bun run e2e` (92 tests in 19 specs, about 8 minutes). Known flake: "files that are not usable video are refused" in `video.spec.ts` can fail with `socket hang up (ECONNRESET)`, because the Worker answers 422 from the headers before the local runtime has read the body. A rerun passes.
- Round 2 is verified locally and in production; `docs/local-verification.md` (R4) holds the table. iPhone Safari passed, including an 80 MB, 68 s video to both networks.
- All test posts are deleted from the owner's Bluesky (`jhomra21.bsky.social`) and Mastodon (`@jhomra21@mastodon.social`) accounts. Both public feeds were empty on 2026-11-05. Leftovers that no endpoint can delete: unscheduled drafts (including "Prod check 0008") and a throwaway password account `pw-r2-prod-…@example.com`.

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

## Rules for the cloud session

1. **Do not deploy from the cloud.** Alchemy keeps deployment state in `infra/alchemy/.alchemy/state/JPost/prod` on the owner's Windows machine (gitignored; backup in `Documents\j-post-alchemy-state-backup`). Deploying without it creates a second copy of every resource. Production secrets (`BETTER_AUTH_SECRET`, `J_POST_MASTER_KEY`) live only in that machine's `.env.prod`. A different value signs everyone out and changes every password hash, or makes stored channel credentials unreadable. Hand deploys back to the owner's machine.
2. To enable cloud deploys, propose the plan under "Proposal" below to the owner first. Do not guess the secret values or generate new ones for production.
3. Local commands work on Linux as documented. `bun run dev` and `bun run e2e` need no Cloudflare login. Install browsers with `bunx --cwd e2e playwright install chromium` (add `--with-deps` on a fresh Linux image).
4. Never print or commit secrets. `.env` and `.env.prod` are gitignored. Never rewrite `.env.prod` from a tool's view of it: file reads can mask secret values with `*`, and writing that view back destroys them. Edit it with a script that reads and writes the file itself.
5. Post to the owner's real accounts only when a check needs it, and delete those posts afterwards.

## Open work, in suggested order

1. **Cloud deploys** (rule 2 and the proposal). Waiting on the owner.
2. **Queue CPU.** A cold image message still measures 14–27 ms, and a 4-image post to two channels in one batch measured 59 ms, with no CPU-limit kills so far. A queue batch shares one 10 ms budget and 50 subrequests. Owner decisions, with measured effect:
   - `batchSize: 1` in `infra/alchemy/alchemy.run.ts` gives each message its own budget. No saving per message. Untested against `concurrency.spec.ts`, which relies on a batch running channels together.
   - Replacing Effect with plain async on the queue path measured 17.3 → 9.3 ms cold for a text post. It conflicts with AGENTS.md and rewrites the timeout, lease and record logic. Not recommended without the owner's call.
   - Workers Paid raises the limit to 30 s.
3. **Renditions after upload.** A schedule with images builds renditions inline at about 10 ms each. Building them from a `render` queue message per asset and profile, sent from `storeUpload`, measured 0.65–1.6 ms per schedule and 4–7 ms per render message. Keep the inline build as the fallback (`INSERT OR IGNORE` already makes a duplicate harmless), and give renders their own queue or `batchSize: 1`. Not built: let production numbers decide.
4. **Not yet run:** Android browsers, Safari seeking (206 ranges are verified with curl), a source video with a very long keyframe interval (each 5 s segment re-decodes from the previous keyframe), and confirming that a 4-image post shows all four images on both networks.
5. **Password reset.** Not built, because J-Post sends no mail.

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
