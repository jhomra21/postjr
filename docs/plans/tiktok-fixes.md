# TikTok fixes plan (2026-12-03)

Source: the MACROS thread's report of how it uses PostJr for @macrosios (TikTok, inbox mode, 2 posts a day) and the gaps it hit, checked against the code on 2026-12-02. The owner asked to fix items 1-7 below, then prove each one works (screenshots, receipts).

Rules that bind every item (AGENTS.md, DESIGN.md): fix at the shared part, not per page; each change has an e2e test written to fail first (list failure modes first); `bun run check` (lint: blank lines around statements, no map+filter chains, SAFETY comments on assertions), full `bun run e2e` before deploy; one API serves web, CLI and MCP; MCP tool descriptions state facts and never tell the model to call other tools; never claim more than PostJr can know about TikTok.

## Facts from the code

- Inbox photo: `packages/providers/src/tiktok.ts:529-560` sends PULL_FROM_URL with `post_info.title` and `post_info.description` (TikTok docs: both show in the editing flow). Inbox video: `/v2/post/publish/inbox/video/init/` takes only `source_info`; no caption can be sent (`tiktok.ts:497`).
- TikTok refuses a send with `spam_risk_too_many_pending_share` ("5 drafts from apps waiting in its inbox"); PostJr maps it to RateLimited, retry in a day (`tiktok.ts:192, 216`). PostJr cannot see which drafts the creator finished or deleted.
- TikTok takes JPEG or WebP photos (`packages/domain/src/networks.ts:621`). PostJr already serves TikTok a JPEG through `fittedUrl` (`apps/worker/src/media.ts:243`, `public-media.ts` with `f`) only when the image must shrink (`fitSizeFor` returns null when it fits), so a PNG that fits is refused at schedule time, after upload.
- MCP media: only `upload_media_from_url` (one URL per call). The REST API has a raw upload `POST /v1/media` (`api.ts:1278`), not exposed to MCP.
- `update_post` replaces the post: omitted media, variants, channelIds, shortenLinks are cleared (`apps/worker/src/mcp.ts:266`, `UpdatePostInput` `api.ts:813`).
- `view: brief` returns ids, states, due times, URLs, errors only (`api.ts:428`), no words.
- Web: an inbox copy reads "Sent as draft" (`apps/web/src/format.ts:353`); its row menu is `components/PostActions.tsx`.

## Fixes

### 1. TikTok's 5-draft limit, visible before it bites
- Count, per TikTok channel, PostJr's inbox sends (publication.inbox = 1, published_at) in the last 24 hours.
- `check_post` / schedule: when a TikTok inbox copy would be the 6th inside the 24 hours before its due time (counting already-sent and already-scheduled inbox copies), return a warning problem (not a refusal) that says TikTok refuses a 6th waiting draft and the copy will wait a day unless the creator finishes or deletes one in TikTok.
- Accounts row for a TikTok channel in inbox mode: "N of 5 drafts sent in the last 24 hours" in its meta line.
- Wording is honest: PostJr counts its own sends, not what is still waiting.

### 2. Every TikTok photo served as JPEG
- `fittedUrl` (or the TikTok call) asks for JPEG whenever the stored mime is not one the network takes, even when no resize is needed: `public-media.ts` gets a convert-to-JPEG flag, or `f` with the original size.
- TikTok's `imageMimes` check stops refusing PNG (GIF stays refused: animated). `upload_media_from_url` and schedule then accept a PNG carousel.

### 3. Copy caption for TikTok drafts
- Web: a "Copy caption" action on a TikTok copy that went (or will go) to the inbox, in the row menu everywhere `PostActions` draws it (History, Agenda, calendar popover), copying that copy's text (variant text when it has one). Toast "Caption copied".
- MCP/REST already return the text in the full view.

### 4. MCP upload without a public URL, and many at once
- New MCP tool `upload_media` taking base64 for images (cap: decoded 20 MB, MCP body sizes in mind); videos stay on URLs or the REST upload. Or a tool that returns a one-time upload URL for `POST /v1/media`. Pick one (reviewer: which is safer and simpler on Workers?).
- `upload_media_from_url` takes `urls` (up to 35) as well as `url`, returning media in order, so a carousel is one call.

### 5. Partial post edits
- `PATCH /v1/posts/:id` and MCP `patch_post`: only the fields sent change; `expectedRevision` required. Same validation as update. `update_post` keeps replace semantics and its description says so.

### 6. Words in brief views
- `PostBrief` and `PublicationBrief` gain `excerpt`: the first line of the post's (copy's) text, at most 80 characters, cut on a word with an ellipsis.

### 7. "Send again" and the drafts to clean up
- On a TikTok copy that was sent as a draft: a "Send again" menu action that sends the same copy to the inbox now (a new publication of the same post and channel), and marks the old copy "Replaced" (neutral pill, like Cancelled), so History lists drafts the owner may want to delete in TikTok.
- MCP: the same through an existing tool if one fits (schedule_post with a channel already published?), else `resend_publication`.

## Not in this round
TikTok numbers (needs audit + read scopes), per-workspace caption rules, format tags, recurring slots, carousel builder, sound notes, search insights.

## Proof the owner asked for
For each fix: the e2e test name, its failing-before and passing-after run, and a screenshot or receipt: the Accounts row counter, the check_post warning JSON, a PNG carousel scheduled to TikTok (fake network receipt showing JPEG served), the Copy caption menu and toast, MCP transcripts for upload_media / urls / patch_post / brief excerpt, and the Send again row with "Replaced". Then live: deployed, and the read-only parts checked on prod.

## Decisions after review (docs/plans/tiktok-fixes-review.md)

The review is accepted. Where it offered a choice:

- Fix 1: notes in `scheduleLimits` (check's `notes`, never a problem); Accounts wording "N drafts sent from PostJr in the last 24 hours" with the review's `title`; rolling 24 hours; fix the "tomorrow" wording in `tiktok.ts:192`.
- Fix 2: one change in `imageOf.fittedUrl`; PNG joins TikTok's `imageMimes`; a transparent PNG is flattened on white.
- Fix 3: as the review says; check short links before choosing the text.
- Fix 4: a sealed expiring upload link (`create_media_upload`, ~10 minutes, own scope), not base64. Plus `media.fromUrls` (`upload_media_from_urls`): up to 10 URLs, 3 at a time, per-item results.
- Fix 5: `POST /posts/:id/patch` + MCP `patch_post`; a sent top-level field replaces that field whole (variants included); omitted fields and times kept.
- Fix 6: `excerpt` moved to the domain package; brief returns `""` for no text; descriptions updated.
- Fix 7: derived `replacedBy`, shown state "Replaced" with the hint "Still in TikTok's inbox until you delete it there."; "Send again" with a confirm dialog; MCP via `schedule_post` (summary sentence). Analytics: leave counts as they are, noted here.
