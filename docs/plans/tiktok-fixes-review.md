# Review of docs/plans/tiktok-fixes.md (2026-12-02)

Read against the code only. Nothing was run and TikTok's docs were not re-read, so claims about TikTok are marked unverified.

## Facts check

All seven cited facts match the code, with these corrections:

- `update_post` is `mcp.ts:263-267`. Its endpoint is **already `PATCH /v1/posts/:id`** with replace semantics (`api.ts:1384`). Fix 5 as written collides with it.
- `check` has no "warning problem". A channel's `problems` refuse a schedule (`posts.ts:750-752`); `notes` exists for "things that are not errors" (`api.ts:1350`).
- `schedule_post` on a channel whose copy is already published already creates a new copy: `planPublications` cancels only `scheduled`/`failed` rows (`posts.ts:772`), `busy` blocks only in-flight ones (`posts.ts:801`), and `publication_live` covers live states only. Fix 7 needs no new send path.

## Findings, by severity

### 1. Fix 5: the route is taken (blocker)
Web, CLI and the replay rule (`api.ts:816-821`) depend on PATCH replacing. Add a second endpoint:

- `HttpApiEndpoint.post("patch", "/posts/:id/patch", { payload: PatchPostInput, ... })`, where `PatchPostInput` is every `PostInput` field optional plus a required `expectedRevision`.
- `patchPost(workspaceId, postId, input)` in `apps/worker/src/posts.ts`: read the post, spread the sent fields over its content, call `updatePost`. One validation path; the required revision makes the read-merge-write safe.
- State the grain: a sent top-level field replaces that field whole. `variants` is an array, so changing one channel's text still means resending that channel's `tiktok` settings. Decide now whether variants merge per channel.
- Omitted `schedule` must keep times, as update does.
- Add `"posts.patch": ["mcp", "cli"]` to `SURFACES` (`parity.spec.ts:399`), or the parity test fails.

E2E: schedule a TikTok inbox post with media and a variant; `patch_post` with only `body`; assert media, variants, channelIds, `shortenLinks` and due time are unchanged and the scheduled copy's text is new. A stale revision answers 409. Also assert `update_post` with the same arguments still clears media.

### 2. Fix 7: "Replaced" overclaims, and needs no new state
PostJr replaces nothing in TikTok. The old draft stays in the inbox and still counts toward TikTok's cap.

- Send: `api.schedule(c.postId, [c.channelId])`, the call Retry makes (`PostActions.tsx:280`). MCP: `schedule_post` already does it; add one sentence to its summary, no `resend_publication`.
- It sends the post's **current** content, not "the same copy". Say so in the plan.
- Model: no new `PublicationState`. That list drives the transition table, the partial indexes, list filters and webhooks. Add a derived field on `Publication`, `replacedBy: Nullable(String)`: the id of a newer copy of the same post and channel that is live or published, computed where `returnsToDrafts` is (`publications.ts`, an `EXISTS` in the list SQL). No migration.
- Web: one new `ShownState`, `"replaced"`, set in `shownState` (`format.ts:289`) when `inbox && replacedBy`. The exhaustive records (`STATE_LABELS`, `STATE_BADGES`, `STATE_RANK`, Calendar `FILL`) then make every screen handle it. Muted pill, as Cancelled.
- Wording: pill "Replaced"; row hint "Still in TikTok's inbox until you delete it there." The existing "mark deleted" action then turns it to "Deleted".
- History counts by `p.state` (`History.tsx:49`), so a replaced copy stays in the Published tab. Say so in the plan. `analytics.ts:17,66` will count both copies as posts: exclude `inbox = 1` or accept it explicitly.
- A menu click sends to an outside network. Add a confirm dialog that names the post (`postName`) and says the earlier draft stays in TikTok.
- Offer it only on a `published`, `inbox`, undeleted copy whose post has no live copy on that channel.

E2E: send an inbox draft; "Send again"; assert the fake TikTok received two inits, the old row reads "Replaced", the new one "Sent as draft", History's Published count is 2, and marking the old one deleted reads "Deleted". Fail the second send: the first reads "Sent as draft" again.

### 3. Fix 1: wrong channel for the warning, and the count overclaims
- Put the count in `scheduleLimits` (`post-limits.ts:72`), which both check (`posts.ts:676`) and schedule (`posts.ts:746`) call, returning `notes` beside `channels`. Surface it in check's `notes`. Scheduling returns a `Post`, with no slot for a warning; add none. The web composer does not call check (`SURFACES["posts.check"]` is mcp and cli), so the web sees it only on Accounts.
- Count, per channel, in the 24 hours ending at the copy's due time: `state = 'published' AND inbox = 1 AND deletion IS NULL AND published_at` in the window, plus live copies whose snapshot has `settings.tiktok.mode = 'inbox'` and `due_at` in the window, excluding this post's own copy on that channel (it is replaced). Failed and cancelled rows are left out, so retries do not double count. Check an index serves it.
- Rolling 24 hours avoids time zones. Never say "today". `tiktok.ts:192` already does, and tells the owner to "send again tomorrow" although PostJr retries by itself; fix that message in this round.
- Overclaim: "N of 5 drafts sent" implies PostJr knows the remaining room. It does not: finished or deleted drafts free room, and drafts from other apps use it. Use "3 drafts sent from PostJr in the last 24 hours" with `title` "TikTok keeps at most 5 unfinished drafts from apps. PostJr cannot see which ones you finished or deleted." Note wording: "This would be the 6th draft PostJr sends this account in 24 hours. If 5 are still unfinished in TikTok, TikTok refuses it and PostJr tries again a day later."
- That the cap is 5 and rolling is TikTok's documentation, unverified here.

E2E: extend `tiktok-photo-inbox.spec.ts:269`. After five inbox sends, `check_post` for a sixth returns the note and no problem, and scheduling still succeeds. A direct sixth has no note. A copy marked deleted lowers the count. The Accounts row shows it.

### 4. Fix 4: choose the upload link, not base64
- Base64: an LLM client must emit the file as tool-call tokens, so anything past a few kilobytes does not fit a context window. A 20 MB image is about 27 MB of JSON parsed inside the Worker's 128 MB.
- Link: tool `create_media_upload` on a new endpoint `media.createUpload` returns `{ uploadUrl, expiresAt }`; the client sends the raw file with `curl --data-binary`. The receiving route sits outside `Authenticated` and calls `storeUpload`, so sniffing, the 20 MB and 95 MB caps and the daily caps (`media-upload.ts:86`) all apply.
- Security: seal `{workspaceId, expiry}` exactly as `public-media.ts:43` does, with its own scope and about 10 minutes of life. Stateless means "expiring", not "one-time"; say that, or store a nonce. Never log the URL.
- `urls` on the existing tool: each tool presents one endpoint (`mcp.ts:20-23`), so the list belongs in the contract, as a new `media.fromUrls` with per-item results like `posts.bulk`, not a second shape of `fromUrl`'s answer. Images are buffered whole (`media.ts:111`) and each fetch may take 20 seconds: 35 in sequence is 700 seconds, 35 in parallel up to 700 MB. Cap at 10, three at a time, or drop it; clients can already call in parallel.
- Each new endpoint needs a `SURFACES` row.

E2E: over MCP, call `create_media_upload`, POST a PNG to the link with no Authorization header, `get_media` returns it; an expired or altered link answers 404.

### 5. Fix 2: mostly right; one shared change
- `imageOf.fittedUrl` (`media.ts:243`): `fit: fitSizeFor(fit, w, h) ?? (native.has(i.mime) ? undefined : { width: i.width, height: i.height })`. `public-media.ts:66-70` then re-encodes at the same size with no change to that file. Pass TikTok's native set from the adapter (`tiktok.ts:531`).
- Adding `image/png` to `imageMimes` (`networks.ts:621`) changes the refusal text (`networks.ts:780`) to "JPEG or WEBP or PNG" and the public site's list (`network-pages.ts:34`).
- Missed: transparent PNGs get an opaque background (decide the colour); HEAD also runs the transform (`public-media.ts:66`).

E2E: flip `tiktok-photo-inbox.spec.ts:382` and add a PNG that already fits to the slideshow test (`:191`); assert the fake received `image/jpeg` at the stored size.

### 6. Fix 6: reuse `excerpt`, fix descriptions
Move `excerpt` (`apps/web/src/format.ts:445`) to the domain package and call it from `toBriefPublication` (`api.ts:431`) and `toBriefPost`. It flattens whitespace rather than taking the first line, and returns "Untitled post" for empty text; a brief should return `""`. Update `BriefView`'s description (`api.ts:428`) and the summaries that say brief omits text (`mcp.ts:252`, `:311`).

E2E: `list_publications` with `view: brief` returns `excerpt` of at most 80 characters ending in "…" for long text, the variant's text for a variant copy, `""` for none.

### 7. Fix 3: fine; three details
- Lives in `actions()` under `ofCopy` (`PostActions.tsx:257`), for `network === "tiktok" && (inbox || sendsAsDraft)`; label gains `· handle` when several, as `draftActions` does.
- Omit it when the text is empty (DESIGN: a control appears only where it can act).
- Copy what was sent: if short links are applied at publish time, `c.text` may differ from the photo draft's description. Check before claiming "that copy's text".

E2E: grant clipboard permission, choose "Copy caption" on an inbox video copy with a variant, read the clipboard, assert the variant text and the toast; assert the entry is absent on a direct TikTok copy.

## Smaller points
- That TikTok shows the title and description in its editing flow is unverified.
