# Preview fidelity checklist

What each network's post shows, what Postiz's preview shows (read for behavior only; AGPL-3.0, nothing copied), and what PostJr's preview (`apps/web/src/components/previews/NetworkMock.tsx`) shows. Postiz has its own preview only for Instagram, LinkedIn and TikTok; X, Threads, Bluesky and Mastodon fall back to its general preview (avatar with a network mark, bold name, grey handle, verified badge, thread line, 2x2 media grid).

Platform details come from each app's public post UI as remembered and from the sources cited in `PreviewMedia.tsx`. They were not re-checked against live pages in this pass; the "still differs" lines in the report say so where it matters. We never invent what we cannot know: no follower counts, verified marks, view counts or headlines.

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
