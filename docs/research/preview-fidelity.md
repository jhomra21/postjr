# Preview fidelity checklist

What each network's post shows, what Postiz's preview shows (read for behavior only; AGPL-3.0, nothing copied), and what PostJr's preview (`apps/web/src/components/previews/NetworkMock.tsx`) shows. Postiz has its own preview only for Instagram, LinkedIn and TikTok; X, Threads, Bluesky and Mastodon fall back to its general preview (avatar with a network mark, bold name, grey handle, verified badge, thread line, 2x2 media grid).

Platform details come from each app's public post UI as remembered and from the sources cited in `PreviewMedia.tsx`. They were not re-checked against live pages in this pass; the "still differs" lines in the report say so where it matters. We never invent what we cannot know: no follower counts, verified marks, view counts or headlines.

## Live measurements (2026-11-14)

Captured by `bun e2e/previews-reference.ts` from each network's public post page or official embed, at 1440 and 390, with `getComputedStyle` and element boxes. Screenshots and the raw receipt (`measurements.json`, every distinct text style and icon box) are in `e2e/results/previews-v4/reference/`. Sources:

| Network | Page measured | Notes |
| --- | --- | --- |
| X | `platform.twitter.com/embed/Tweet.html?id=20` | The embed, not x.com (x.com needs a login). The embed sets the post larger (20/24) than the timeline (15/20, from the app, not re-measured) and in the system stack; TwitterChirp is not available to us either way. |
| Threads | `threads.com/@zuck/post/…` | Redirects to the public feed behind a login bar; the rows are the same post anatomy. |
| Instagram | `instagram.com/p/…/embed/captioned/` | The embed: avatar is 30px (the app's feed is 32px), no "• time". |
| LinkedIn | `linkedin.com/embed/feed/update/urn:li:share:…` | The embed: 4-action row is Like, Comment, Share. |
| Bluesky | `bsky.app/profile/bsky.app/post/…` | The real web app (post page and reply rows). |
| Mastodon | `mastodon.social/@Mastodon/…` | The 4.6 web UI: round avatars, "Name • date" on one line. The older rounded-square avatar is gone. |
| TikTok | `tiktok.com/embed/v2/…` | The embed player: 325×578 (9:16), counts under the right rail. |

Typography, as computed (size/line-height, weight, colour):

| Network | Family | Name | Handle / time | Post text | Other |
| --- | --- | --- | --- | --- | --- |
| X | -apple-system (embed) | 15/20 700 #0f1419 | 15/20 400 #536471 | 20/24 400 (embed) | links #006fd6 700; counts 14/16 700; icon boxes 32×20; avatar 48 (embed); verified 19 |
| Threads | system-ui | 15/21 600 #000 | time 15/21 400 #999 | 15/21 400 #000 | counts 13/18.2 #424242; avatar 36 round; icons 20 (send 18); media 242×430 |
| Instagram | -apple-system | 14/18 600 #000 | sub-line 12/14 #737373 | 14/18 400 #1c1e21; mention #00376b | comment line 14/17 #737373; media 390×488 (4:5) full bleed; avatar 30 round |
| LinkedIn | -apple-system | 14/21 600 rgba(0,0,0,.9) | headline 12/16 rgba(0,0,0,.6) | 14/21 400 rgba(0,0,0,.9); link 14/21 600 #0a66c2 | counts 12/18 .6; action labels 14/21 600 .6, icons 20; media 388×218 full bleed, 0 radius |
| Bluesky | InterVariable | 15/17 600 #000 (rows) | 15/17 400 #405168; time 13.1/17 #405168 | 15/20 400 #000 (rows); 16.9/22 on the post page; link #006aff | counts 15/20 #667b99; icons 22 (post page), 18 (rows); avatar 42; ALT 8/10 700; media 358×213 at 390 |
| Mastodon | Inter | 15/21.9 700 #21212c | handle 13/16.9 .8 alpha; "•" and date 15/21.9 .8 alpha | 15/21.9 in the timeline, 18/26.3 on the post page; link #47309c | avatar 40 round; icons 20; ALT 14/20 700 |
| TikTok | TikTokSans | 17.3/19 500 #fff | handle 13/14.3 .9 alpha | none in the embed | counts 12 700; icons 24; avatar 36 round; poster 325×578 |

What the measurements changed in the mocks: Mastodon avatars are round at 40px and the name row reads "Name • now" with the handle on the next line; Threads' time is 15/21 #999 beside the handle, not the 13px meta size; Bluesky names are 600 not 700 and the handle is #405168; LinkedIn's text and name use 21px line height and action labels are 14px 600; Instagram's handle is 14/18 600.

What stays unmeasured: x.com's own timeline (login wall), Instagram's feed (embed only), the TikTok app's caption (the embed has none). Those keep the earlier remembered values below.

## X

| Detail | Platform | Postiz | PostJr (after) |
| --- | --- | --- | --- |
| Name / handle / time | name bold 15px, handle and "· now" grey 15px | same, plus a verified badge | same; no badge (verified is unknown) |
| Menu | "…" at the right end of the name row | none | added |
| Media | 16px corners, 1px hairline border, 2px gaps | 4px gaps, no border | 16px, 1px border, 2px gaps |
| Action row | reply, repost, like, views, then bookmark and share together at the end | none | views row spaced across, bookmark and share grouped at the end |
| Counts | shown only when above zero | invented numbers | none |

## Threads

| Detail | Platform | PostJr (after) |
| --- | --- | --- |
| Header | bold handle, grey time, "…" right | unchanged (already matched) |
| Thread | line between avatars | unchanged |
| Icons | heart, comment, repost, send, 20px, 16px gap, no counts on a new post | unchanged |

## Instagram

| Detail | Platform | Postiz | PostJr (after) |
| --- | --- | --- | --- |
| Header | story-ring avatar, bold handle, "• time", "…" | avatar and name only | handle then grey "• now" |
| Media | full-bleed 4:5 to 1.91:1 | 585px slider | unchanged |
| Icons | heart, comment, send left; save right | heart, comment, send, save with invented counts | no counts |
| Likes line | "Liked by …" only once there are likes | none | "Be the first to like this" (what the app shows on zero likes) |
| Caption | bold handle, "… more" after 2 lines | bold name inline | unchanged |
| Footer | grey "Add a comment…" row, then the timestamp | none | "Add a comment…" |

## LinkedIn

| Detail | Platform | Postiz | PostJr (after) |
| --- | --- | --- | --- |
| Header | 48px avatar, name bold, "now • globe" | name, icon, "• 1st", "Founder" invented | name, "now • globe" (separator is a bullet); no degree or headline, both unknown |
| Text | "…see more" after 3 lines | n/a | unchanged |
| Actions | Like, Comment, Repost, Send with icons under a divider | same | unchanged |

## Bluesky

| Detail | Platform | PostJr (after) |
| --- | --- | --- |
| Header | bold display name, grey @handle, "· time" | unchanged |
| Media | 8px corners, 1px hairline | border added |
| Actions | reply, repost, like, bookmark, share, "…" (18px) | bookmark and share added, 18px |

## Mastodon

| Detail | Platform | PostJr (after) |
| --- | --- | --- |
| Header | rounded-square avatar, display name, @user@instance, time at the right with a visibility icon | globe added beside the time |
| Actions | reply, boost, favourite, bookmark, "…" | unchanged |

## TikTok

| Detail | Platform | Postiz | PostJr (after) |
| --- | --- | --- | --- |
| Frame | 9:16 | 9:16 | unchanged |
| Right rail | avatar with "+", heart, comment, bookmark, forward arrow, spinning sound disc | avatar, heart, comment, bookmark, forward with invented counts | forward arrow (not the share tray) and the sound disc added; no counts |
| Caption | bold @handle, text, "more", sound line | same | unchanged |
| Privacy | chosen on the post page, before posting | n/a | inline select in the card footer instead of an error line |

## Fix actions

"Add video" and "Add image or video" are a secondary small `Button` in the preview, not a link.
