# TikTok inbox drafts that report SEND_TO_USER_INBOX but never notify

Research only. No source files changed. Written 2026-12-03.

Verified means I read it in our code, our production D1 (SELECT only), or a page I fetched. Guess means inference.

## Short answer

Nothing in our data or code separates the two missed drafts from the ones that landed. TikTok told us the draft was in the inbox (status SEND_TO_USER_INBOX on the first check, 15 to 25 seconds after init), the same as every draft that did land. The strongest single fact: the 00:53 resend of the 00:30 miss used byte-identical images (same seven file sizes), was sent from the same account 23 minutes later, and landed. So it is not the pictures, the text, the title, the URL, or the account. The most likely cause is on TikTok's side, in the step after "delivered" (the notification or the System notifications entry), and we cannot see that step. We can only improve how fast the owner finds out and how cheaply they can resend.

## 1. Evidence from our data (verified, production D1, read-only)

Inbox drafts to @macrosios since Nov 17: 23 published copies. 16 photo drafts (`p_inbox_url~...`), 7 video drafts (`v_inbox_file~...`). Known misses: 2, both photo. Every other copy is "landed" only as far as the owner has said so ("most others apparently landed"), which is not verified.

| Draft | Sent (UTC) | Kind | Photos | Bytes, total (min to max) | Text chars | Title | Attempt time | Checks to inbox | Result |
|---|---|---|---|---|---|---|---|---|---|
| 01M8QGFW6C1Q... (post 01M84X687WM4...) | 12-03 00:30:02 | photo | 7 | 1,395,601 (148,738 to 255,138) | 296 | Snacks 100 cal or less | 25.6 s | 1 | MISSED |
| 01M8WP7FSSXV... (post 01M8WP7FP58G...) | 12-03 00:53:49 | photo, same 7 files | 7 | 1,395,601 (identical sizes) | 299 | same | 15.7 s | 1 | landed (owner resend) |
| 01M8WK77XNRY... (post 01M8WK77TVMG...) | 12-03 18:00:02 | photo | 7 | 973,627 (115,475 to 159,774) | 300 | Chick-fil-A high protein order ideas | 16.3 s | 1 | MISSED |
| 01M8QQVRAP3G... | 12-02 00:30:02 | video | n/a | 1,462,935 | 157 | none | 17.3 s | 2 | landed |
| 01M8M6EJB44R... | 12-01 00:30:03 | photo | 8 | 1,512,591 | 287 | Target protein finds | 19.3 s | 1 | landed (owner said so for most) |
| 01M8QGFBK7V8... | 12-01 00:36:08 | photo, 8 | 8 | 1,502,574 | 287 | none | 13.7 s | 1 | not stated |
| 01M8HS9VM5Q1... | 11-29 00:30:02 | photo | 7 | 1,350,797 | 336 | Fast-food swaps | 15.6 s | 1 | landed |
| 01M84WXXJTH2... | 11-26 00:30 | photo | 7 | 844,644 | 287 | Snacks 150 cal or less | about 18 s | 1 | landed |

What I compared and found no difference in:
- Format and size: every photo in every draft is image/jpeg 1080x1920, 48 KB to 255 KB. Far under TikTok's 20 MB and 1080p limits. The missed drafts are not larger than the landed ones (the 18:00 miss is the smallest set of the recent seven-photo drafts).
- Photo count: 7 photos missed twice, but 7 photos also landed on Nov 26 and Nov 29.
- Title and text: lengths 296 and 300 (misses) against 287 to 336 (landed). Titles are plain text.
- Timing: both misses got SEND_TO_USER_INBOX on the first status check, like the landed ones. The 00:30 miss took 25.6 s from start to done, the slowest of the group, but 19 to 20 s and 13 to 15 s runs also landed. Too weak to use.
- Drafts in the prior 24 hours: miss 1 had 1 (the Dec 2 video); miss 2 had 2 (00:30 and 00:53 that day). TikTok's cap is 5 pending shares per 24 hours, and exceeding it returns 403 `spam_risk_too_many_pending_share` at init, which we map to a failed copy. We saw no such error, so the cap did not cause these.
- Account: same channel, same token, same app for all.
- Media URL: the links are sealed, valid 2 hours, `no-store`, JPEG. TikTok fetched all seven inside 15 to 25 seconds (it would not otherwise reach SEND_TO_USER_INBOX), so expiry and domain verification are not factors. Domain verification would have returned `url_ownership_unverified`, and did on Nov 17 (copy 01M7JTNBSY21..., attempt 1), before the domain was verified.
- Kind: 0 of 7 video drafts reported missing against 2 of 16 photo drafts. That is too small to mean anything (a 2-of-16 rate versus 0-of-7 is well within chance), but it is the only pattern, so I list it.

Not available: we do not store webhook events, so I cannot say whether TikTok sent `post.publish.inbox_delivered` for the missed drafts. I did not pull Worker logs (optional, and webhook bodies are not logged by the handler).

## 2. Likely causes, ranked

1. TikTok delivers the draft but its notification does not show, a TikTok-side or device-side fault we cannot observe. Confidence: medium-high that it is outside our control. Evidence: identical content landed 23 minutes later; our status check is the same for missed and landed drafts; no field in our data differs. Guess: it is likely tied to the app being unaudited (sandbox-like delivery paths). This part is unverified; no TikTok page says unaudited apps get flaky inbox notifications.
2. The notification went to a place the owner did not look, or was grouped or delayed. Confidence: low-medium. Evidence: third-party help pages say API drafts do not appear in the normal Drafts folder, only as a System notifications entry reading like "Your content from <app> is ready" (post-bridge, Blotato, see section 4). Blotato also advises waiting 15 to 30 minutes when a draft is slow. The owner said the newest system notification was 17 hours old, which argues the entry never arrived, so I rank this below cause 1. Not verified.
3. Silent TikTok validation changes for MEDIA_UPLOAD photo drafts. Confidence: low. Evidence: Postiz issue 1338 reports slideshow UPLOAD drafts that were accepted but never reached the inbox from 2026-03-25 and again 2026-05-15, blamed on `privacy_level` missing from the UPLOAD body; the reporter later said it fixed itself, and a contributor said the cause was never confirmed. We also send no `privacy_level` for inbox drafts (tiktok.ts lines 536 to 551), and TikTok's own docs (as quoted by third parties) do not require it for MEDIA_UPLOAD. That the same body works on most days argues against it as the cause of intermittent misses.
4. Too many unfinished drafts pending for the creator. Confidence: low, guess. TikTok caps pending shares at 5 per 24 hours and errors loudly when exceeded, so a quiet suppression below the cap is speculation. No evidence either way.
5. Our side. Confidence: low. Checked: PULL_FROM_URL links, content type, fit and resize (TIKTOK_PHOTO_FIT, long 1920, short 1080, JPEG), expiry, `photo_cover_index: 0`, status handling, webhook handler. I found no defect that makes a "delivered" read wrong. Known gap (docs/state-machines/background.md T1): a webhook that arrives before the copy is `processing` is dropped; that costs latency only, not delivery.

## 3. What competitors do

- Postiz (gitroomhq/postiz-app, AGPL, behaviour only): photo and video drafts use UPLOAD / MEDIA_UPLOAD, and the copy stays "missing" because there is no post id until the creator finishes it. PR 2212 links the draft to the published post later and sends the user to the TikTok messages page. Issue 1338 (drafts accepted but not delivered, stuck in QUEUE) has no TikTok-side explanation and was closed as stale. Issue 1300: "maximum drafts" error from the 5 pending shares per 24 hours cap, even when the user sees no drafts. https://github.com/gitroomhq/postiz-app/issues/1338 , https://github.com/gitroomhq/postiz-app/issues/1300 , https://github.com/gitroomhq/postiz-app/pull/2212
- Mixpost: drafts by default, Direct Post only after TikTok's audit; its docs name the audit as the way out, nothing on missing notifications. https://docs.mixpost.app/services/social/tik-tok/troubleshooting/ , https://docs.mixpost.app/services/social/tik-tok/direct-post-audit/
- Buffer: for TikTok offers "Notify Me" (a Buffer push notification, not TikTok's) as a fallback when automatic posting is not possible. https://support.buffer.com/articles/using-tiktok-with-buffer-oGEroY9Of2
- Small projects (wizeworksllc/RocketEase PR 14, Crove PR 914, hub-direct PR 13): poll status, treat SEND_TO_USER_INBOX as the end state, and some also take the `post.publish.inbox_delivered` webhook. RocketEase's author saw TikTok deliver a 2-photo draft (webhook inbox_delivered and status SEND_TO_USER_INBOX) and notes a 403 on a status read right after init. None of the repositories I read documents missing notifications or has a recovery path other than "send again". https://github.com/wizeworksllc/RocketEase/pull/14 , https://github.com/DOS/Crove/pull/914
- Nobody I found does anything on the delivery step itself. This is a shared limit, not a PostJr miss.

## 4. What TikTok documents

I could not fetch developers.tiktok.com pages (403 to the fetch tool, and the pages render client-side), so these points come from secondary pages that quote the references. Treat as verified only where our code already relies on them.
- Status SEND_TO_USER_INBOX means the draft has been delivered to the creator and a notification is waiting; `post.publish.inbox_delivered` is the matching webhook. Nothing found promises the notification will show on the device. https://reeling.app/blog/tiktok-content-posting-api-guide , https://skedcast.com/resources/guides/tiktok-content-posting-api
- At most 5 pending shares per creator in any 24-hour period; exceeding returns 403 `spam_risk_too_many_pending_share`. Whether finishing or deleting a draft frees a slot early is undocumented. https://www.postzen.dev/blog/tiktok-content-posting-api-errors
- MEDIA_UPLOAD photo init needs TikTok app 31.8 or newer (`app_version_check_failed` otherwise). https://www.postzen.dev/blog/tiktok-content-posting-api-errors
- Photos: PULL_FROM_URL only, JPEG or WebP, up to 1080p and 20 MB each, up to 35 images, URLs on a verified domain or prefix, no redirects, https. Inbox drafts are exempt from the unaudited private-only restriction. https://www.postzen.dev/blog/tiktok-api
- Drafts from apps do not land in the normal Drafts folder. They show as a System notifications entry ("Your content from <app> is ready"). https://support.post-bridge.com/finding-tiktok-drafts-saved-outside-the-app , https://help.blotato.com/platforms/tiktok/faqs
- Blotato lists slow or stuck draft processing as a known TikTok limit and says to wait 15 to 30 minutes. Same page.
- I found no TikTok forum or Stack Overflow thread about SEND_TO_USER_INBOX with no notification, none about drafts expiring, and nothing about unaudited apps having notification problems. Absence of a hit, not proof it does not happen.

## 5. Recommended changes

Cannot be fixed on our side: whether TikTok shows the notification. Nothing in the API lets us read the inbox, confirm the notification was shown, or delete a draft (packages/domain/src/api.ts line 334 already says PostJr cannot see or delete the earlier draft).

Cheap, worth doing:
1. Record webhook receipts. In apps/worker/src/tiktok-webhook.ts the handler discards every event except to trigger a check. Store or log (event, publish_id, create_time) so next time we can tell "TikTok never said inbox_delivered" from "it said so and the app hid it". This is the one thing that would turn cause 1 from inferred to verified. If the handler is changed, the existing e2e `tiktok-webhook.spec.ts` should extend to cover it (no unit test, per AGENTS.md).
2. Say where the draft is. In the copy's "Sent as draft" text (the strings behind TIKTOK_DRAFTS_HINT in packages/domain/src/networks.ts, line 504) name the place: TikTok app, Inbox, System notifications, "Your content from PostJr is ready", and that it can lag. Follows DESIGN.md "Labels say what happens in plain words". Today the hint talks only about the 5-draft limit.
3. Resending is already one action: "Send again" on a "Sent as draft" row (shipped 2026-12-02, fb7ed56d) sends a new copy and marks the old one Replaced. What is missing is a hint on that row that a draft may not arrive, and that each resend counts toward the 5 per 24 hours.
4. Do not change the photo draft body yet. Adding `privacy_level` to MEDIA_UPLOAD (Postiz theory) has weak support and could cause the failure it is meant to fix. If misses continue after step 1 shows inbox_delivered did fire, try it as an isolated experiment on a throwaway draft.
5. The durable fix is TikTok's audit (docs/networks/tiktok-app-review.md). Direct Post removes the human notification step. Until then, expect an occasional lost notification.

Test plan before any change: list the failure modes first (webhook arrives before processing, duplicate events, event for a copy already published, bad signature), then cover them with one e2e that uses the fake TikTok network and keeps the receipt as an artifact.

## What is verified and what is guessed

- Verified: our code paths; the data table; identical-bytes resend landed; first-check SEND_TO_USER_INBOX for both misses; no cap error; media links fetched by TikTok.
- Not verified: which other drafts landed (owner's word); whether inbox_delivered webhooks fired; TikTok's primary documentation (secondary pages only); anything about why TikTok did not notify.

## Update 2026-12-03, evening: the drafts were late, not lost

The 18:00 UTC Chick-fil-A draft reached @macrosios's TikTok inbox hours later; the owner reported it arriving in the evening. So for these misses TikTok accepted the draft (SEND_TO_USER_INBOX), held it, and delivered it late. That also explains the resends: while the first copy was still held, TikTok refused the same 7 photos for the same account (photo_pull_failed after fetching 6 of 7), but took 7 photos for @jhonra121 and 1 photo for @macrosios.

What this means for PostJr:
- A "Sent as draft" copy that has not shown up yet is most likely still on its way. Sending it again does not help and can fail while the first copy is held.
- A hint on "Sent as draft" rows should say the draft can take hours to appear in TikTok's inbox, and that a resend of the same photos may be refused until it does.
