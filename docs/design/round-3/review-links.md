# Client review links

A workspace member shares a post through a link. Anyone with the link, no account needed, reads the post the way each network would show it, comments under a display name, and approves it or asks for changes. A post can require that approval before it is published.

Out of scope: email notifications, several reviewers with roles, threaded replies.

## Data model (`apps/worker/migrations/0022_review_links.sql`)

- `post.needs_approval` (0/1) and `post.review_state` (`none`, `waiting`, `approved`, `changes_requested`). The state lives on the post so the scheduler and every list read it without a join into the review tables.
- `review_link`: `id`, `workspace_id`, `post_id`, `token_hash` (unique), `created_at`, `expires_at`, `revoked_at`. The token is 32 random bytes, shown once in the URL (`/review/jpr_…`). Only its SHA-256 is stored; a leaked database cannot open a link. A random 256-bit token needs no slow hash.
- `review_comment`: comments and decisions in one table, told apart by `kind` (`comment`, `approved`, `changes_requested`). Each row records the post `revision` the reviewer saw. `resolved_at` is set by a workspace member. One table keeps the thread in time order and the per-post counts to one index.
- `review_hit`: fixed-window counters for rate limits (below).
- Deleting a post or an account deletes its review rows in the same batch, before the post rows (`post-deletion.ts`, `accounts.ts`).

## API (one contract, `packages/domain/src/api.ts`)

Workspace side (signed in or API key):

| Endpoint | Purpose |
| --- | --- |
| `POST /v1/posts/:id/review-links` | Make a link (`expiresInDays`, default 14, max 90; optional `needsApproval`). The answer holds the URL with the secret, once. At most 20 links per post. |
| `GET /v1/posts/:id/review` | State, links, comments, decisions. `view=brief` lists only the open comments. |
| `PATCH /v1/posts/:id/review` | Turn the approval gate on or off. |
| `DELETE /v1/review-links/:id` | Revoke. The comments stay. |
| `POST /v1/review-comments/:id/resolve` | Resolve or reopen a comment. |

Public side (no middleware, the token is the authority): `GET /v1/review/:token`, `POST /v1/review/:token/comments`, `POST /v1/review/:token/decision`. The page answers only what a reviewer needs: state, revision, expiry, the text each connected account would post (handle, display name, avatar, limits), media as sealed two-hour links, comments (author, text, time, resolved) and decisions. No ids of the workspace, posts, accounts or users, no email, no credentials, nothing of other posts. An unknown, expired or revoked token answers the same 404.

`Post.review` (`state`, `needsApproval`, `openComments`) is on every post. Every `Publication` carries `held` and `review`, so the Agenda and Calendar draw their badge from the lists they already read.

MCP: `create_review_link`, `list_review` (brief view), `resolve_comment`. The other endpoints are web and CLI only (`parity.spec.ts` keeps that decision explicit). CLI: `postjr review link|show|require|revoke|resolve`, and `posts create --needs-approval`.

## Approval gate and the scheduler

While `needs_approval = 1` and `review_state != 'approved'` a post's `scheduled` copies are held. A held copy stays `scheduled`: nothing about the publication state machine changes, so cancel, move and delete work as before. The hold is one SQL predicate, `HELD_SQL` in `publisher/due.ts`, used in three places:

- the claim statement does not claim a held copy, so neither the alarm, the cron sweep nor an immediate "publish now" can take it;
- the next-deadline query ignores held copies, so a held copy that is long overdue does not keep the alarm firing every minute;
- the cron rearm query skips them for the same reason.

Releasing needs a push, because a held copy has no alarm. These commits release: an approval, turning the gate off, and creating a link with `needsApproval: false`. After each, `release()` in `review.ts` claims the post's due copies (`claim` honours the same predicate, so a still-held copy is untouched), arms the alarm for the rest and announces the change. `armBefore` runs first, as for any commit that creates a deadline.

An edit bumps the post revision. `updatePost` sets `approved` or `changes_requested` back to `waiting` in the same UPDATE, so approval never covers text it was not given for. A decision counts only for the revision the reviewer saw: the insert has `post.revision = ?` in its condition and a stale reviewer gets 409.

A copy already claimed or publishing is not recalled: the gate decides before a claim, not after. That matches every other claim rule.

## Rate limiting and limits

Cloudflare's rate limiting binding is per colo and approximate, and not available in the local stack the end-to-end suite runs on. The limits here are D1 fixed-window counters (`review_hit`, one upsert per request): 60 public requests a minute per caller, and 20 comments plus decisions a minute per link. The caller key is a SHA-256 of `cf-connecting-ip`, kept for an hour and deleted by the daily maintenance run. Counting happens before the token lookup, so guessing tokens spends the guesser's budget. The cost is one D1 write per public request, which a review page (one read, a few writes) can afford. Over the limit: 429 with the seconds left.

Size limits: comment 2,000 characters, name 80, 200 comments and 100 decisions per post, 20 links per post, token at most 100 characters, expiry 1 to 90 days. The cap and the insert are one statement, so two concurrent requests cannot both pass a count read.

Idempotency: a comment may carry a client ULID. The same id with the same content answers 200 and adds nothing; the same id with other content, or from another link, answers 409. A repeated decision for the state the post already has adds nothing.

## Edge cases

- Link expires while the page is open: the next write answers 404 and the page says so.
- Post edited while the reviewer reads: the decision answers 409, the page reloads its data and asks for a new decision. Comments are still accepted and show "on an earlier version" in the panel.
- A removed or disconnected account leaves the page's list of previews. A post with no account chosen shows its shared text and media.
- Deleting the post deletes its links and comments; the link answers 404 afterwards.
- Revoked links keep their comments; revoking twice answers 404.
- Another workspace gets 404 for every workspace-side endpoint (existence is not leaked).
- A reviewer's display name is shown as text only; the page and toast escape it. The toast truncates an 80-character name.
- A comment sent to a link that was just revoked shows the refusal inline; a reload shows "This link is not available". The public page has no live channel, so a resolved comment shows on the reviewer's next load.
- A token longer than 100 characters is refused before it is hashed or looked up. An overlong path segment can be turned away by the router with an empty 404; the spec accepts that and checks the message of every token that reaches the handler.
- The rate counters are fixed one-minute windows, so a burst that straddles a window boundary gets a fresh budget; the limit is a ceiling per window, not a sliding one.
- A copy scheduled for later is held at its time; approving it makes it due, and it goes out at its time (or at once if that has passed). Approval does not move the time.
- The page sets `referrer: no-referrer` and `robots: noindex` so the secret in the address does not leave in a Referer header or reach a search engine.

## What was built

- Worker: `review.ts` (links, comments, decisions, limits), the gate in `publisher/due.ts` and `cron.ts`, `Post.review` in `posts.ts`, the `review` event in `events.ts`, MCP tools, deletion rows.
- Web: Review panel in the composer (state, gate switch, links with copy and revoke, comments with resolve, decisions); badge in Agenda rows and a dot in Calendar blocks; the public page at `/review/:token` (no session, previews reused from `components/previews` in read-only mode, comment form, Approve and Request changes, a fixed action bar on a phone); live toast on a new comment or decision.
- CLI: `review` commands.
- Proof: `e2e/specs/review.spec.ts` (failure modes listed at its top), with screenshots under `docs/design/round-2/built/review/` and publication receipts attached to the run.
