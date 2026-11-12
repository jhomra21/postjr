I reviewed every round-11 screenshot and every reference image. J-Post is ahead on status and failure handling and tied with Buffer overall. Its biggest weaknesses are the desktop week calendar and the phone floating button.

I did not edit any files. `checks.json` reports 0 contrast failures, 0 overflow, 0 small tap targets and 0 cut-off essential text. It does report 67 cut-off texts in total, most of them on calendar cards.

## Scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.8 | 6.4 | 8.0 |
| Typography | 7.8 | 6.0 | 7.6 |
| Color and contrast | 8.2 | 5.8 (dark, low-contrast greys) | 7.6 |
| Spacing and layout | 7.3 | 6.0 (dense) | 8.1 |
| Consistency | 7.6 | 6.5 | 8.0 |
| Iconography | 7.3 | 7.0 | 7.8 |
| Clarity of state and information | 8.5 | 5.5 | 7.0 |
| Mobile | 7.6 | Not visible | Not visible |
| **Overall** | **7.7** | **6.2** | **7.7** |

Neither reference shows failure handling, settings or phone screens, so their state and mobile scores rest on very little.

## Per-screen scores

| Screen | Desktop | What holds it back | Phone | What holds it back |
|---|---|---|---|---|
| calendar-week | 7.3 | Cards show no account or network at 1440. Titles cut to 2–3 lines in 130 px columns. | 7.2 | "Earlier this week · 2 days" hides Tuesday's failure behind a 6 px dot. The floating New post button covers the Tomorrow card. |
| agenda | 8.2 | Two identical failures each get a solid blue "Fix image" button, which makes three solid primary buttons on screen. | 8.0 | The floating button covers row text and the Drafts header. Four actions share one row in Needs attention. |
| composer | 7.3 | About 330 px of empty text area sits between two lines of copy and the media. The network list repeats information the chips already show. | 7.8 | There is no "New post" title; the page starts at "Drafts 6". Previews are collapsed by default. |
| history | 7.8 | Rows with a thumbnail start 60 px further right than rows without, so the left edge is ragged. | 7.5 | Same ragged edge. The floating button sits over the Fix image row. |
| accounts | 7.9 | Healthy accounts show nothing but "N scheduled": no last post and no last check. | 7.3 | The line under each account wraps with a stray "·" at the end of the line. The List/Board switch takes a row on a phone. |
| settings | 8.3 | Plain but correct. "Manage sign-in methods" is the only underlined link in the app's main pages. | 8.1 | The email row stacks the badge and the button awkwardly. |
| review | 8.0 | Approve and Request changes sit above the comments and the feedback box that "Request changes" needs. | 8.4 | The image fills most of the screen. Otherwise it is the best phone flow. |

## Problems, ranked by impact

### Quick wins

**1. Week cards do not say where a post goes.**
- **Screen:** calendar-week, desktop.
- **Problem:** At 1440 no card shows an account or network, because the stack only renders at 2xl (1536 px) and above (`Calendar.tsx:407`, `sr-only … 2xl:not-sr-only`). A user cannot tell an X post from an Instagram post without hovering. Postiz and Buffer both show avatars on calendar cards.
- **Fix:** Below 2xl, render bare 12 px network glyphs (no avatar, no ring, at most 2 plus "+N") on the title row in place of `PostThumb` when a post has no media. Alternatively, put them after the time and shorten the status word as described in problem 2.

**2. The "Needs approval" badge wraps onto its own line.**
- **Screen:** calendar-week, desktop (Thu 13:00 card).
- **Problem:** The longer badge pushes the title down to "Q2 launch announcement : the new…". This is one of the 11 cut-off texts measured on this screen.
- **Fix:** Use "Approval" in the week view (`PostChip small`); the card's ochre left edge already carries the meaning. Also narrow the time column from 56 px to 44 px, which gives each of the 7 columns about 2 px more.

**3. The phone week view hides a failure.**
- **Screen:** calendar-week, phone.
- **Problem:** The only sign of Tuesday's failed post is a 6 px red dot. The "Earlier this week" button (`Calendar.tsx:773–778`) never says it contains a failure.
- **Fix:** When past days contain a failed or unconfirmed post, add "· 1 failed" to the label in `text-rust-ink`, or show that day expanded.

**4. Same-reason failures repeat full primary buttons.**
- **Screens:** agenda and history, desktop.
- **Problem:** The two failures have the same Instagram aspect-ratio reason, but each gets its own error line and solid "Fix image" button. The eye has nowhere to land first.
- **Fix:** Keep the solid style for the first fix only and make the rest outline (secondary) buttons. Better still, group failures with the same reason under one line: "2 posts · Instagram rejected the image: aspect ratio must be between 4:5 and 1.91:1".
- **File:** `Agenda.tsx` around 391–402.

**5. Accounts wrap with a stray separator.**
- **Screen:** accounts, phone.
- **Problem:** The second line breaks as "jordan@hachyderm.io ·" then "Mastodon · 5 scheduled". The "·" lives inside the handle's span (`Accounts.tsx:100`).
- **Fix:** Put separators on the following item (`[&>*+*]:before:content-['·']`) so a separator wraps together with the item after it.

**6. Two nearly identical text sizes.**
- **Screens:** agenda and history.
- **Problem:** `checks.json` shows both 15/21 and 15/22, which produces 6 type pairs where 5 would do.
- **Fix:** Merge 15/21 into 15/22 in the type utilities in `styles.css` (the `t-*` utilities around line 143).

**7. The sidebar "Next departure" card is always cut off.**
- **Screens:** every desktop screen.
- **Problem:** The title reads "Behind the scenes: our …"; this is the truncation measured on all 7 desktop screens. It repeats what Agenda already shows.
- **Fix:** Clamp to 2 lines and add the account stack, or show only the time and account. The card is in `Sidebar.tsx:169`.

### Larger changes

**8. The phone floating New post button covers content.**
- **Screens:** calendar, agenda, history and accounts, phone.
- **Problem:** The 56 px button (`PageHeader.tsx:58`) sits over the right edge, where the row "…" menus, status pills and the Fix image row are. The `fab-clear` padding only protects the last item on the page, not the rows you scroll past.
- **Fix:** Move New post into the phone top bar as a 44 px icon next to search, which empties that corner on every screen. If the floating button must stay, hide it while scrolling down.

**9. The composer text area wastes height and separates media from text.**
- **Screen:** composer, desktop.
- **Problem:** `Composer.tsx:150` (`md:min-h-[calc(100dvh-14rem)]`) and line 184 make the text area fill the screen. Two lines of copy are followed by about 330 px of blank space, then the media. Buffer's composer stays compact.
- **Fix:** Set the minimum height to 220 px and let `field-sizing:content` grow it. Keep the media row directly under the text. The counters and the schedule bar then sit near the content, and the previews column lines up.

**10. The composer shows the recipients three times.**
- **Screen:** composer.
- **Problem:** The chips plus "+2", then the line "X · Bluesky · Threads · Instagram", then the previews list.
- **Fix:** Drop the network text line, since the chips carry network badges and "+2" opens the list. Alternatively, drop the chips on desktop and keep only one summary: "4 accounts ▾" with avatars, as the phone already does.

**11. History rows have a ragged left edge.**
- **Screen:** history, desktop and phone.
- **Problem:** Rows with a thumbnail start at about 360 px and rows without start at 300 px, which makes dates and titles harder to scan. The details line also changes shape between "handle · date" and "date" plus "N accounts".
- **Fix:** Move the thumbnail to the right, before the avatar stack, at 40×40, so every title starts in the same column. The row layout is in `PublicationItem.tsx`.

**12. Review asks for a decision before the feedback.**
- **Screen:** review, desktop.
- **Problem:** The decision bar comes first and the feedback box sits about 250 px below. "Request changes" depends on a comment the user has not reached yet.
- **Fix:** Put the comment field inside the decision area. "Request changes" should open and focus it, and "Send comment" should go away as a separate action.
- **File:** `Review.tsx` around 213.

Not ranked: Accounts could show "last post Mar 11" or "checked 2h ago" for healthy accounts to fill the empty right side. Buffer's account list does something similar.

## What J-Post already does better than the references (keep these)

- **Needs attention:** The exact error from the provider ("Instagram rejected the image: aspect ratio must be between 4:5 and 1.91:1") appears next to a specific fix button ("Fix image"). Neither reference shows anything like it.
- **One set of status words everywhere:** Scheduled, Publishing, Published, Failed and Needs approval use the same pills, dots and colored left edges on every screen.
- **Partial-success counts:** "Published 2/2" and "3/3" show how many networks a post reached.
- **Summary line under each title:** For example "14 posts this week · 3 published · 1 failed · 1 publishing · Times in UTC", where "1 failed" is a link. The time zone is always visible.
- **Per-network counters in the composer:** "X 150 left · Bluesky 170 left…", plus a "Tightest limit · X" preview and "Compare all".
- **Network badge on every avatar:** The account without a profile picture falls back to an initial cleanly.
- **Phone review flow:** "Next version · 2 of 3" and "View all 3 versions, then approve" make a reviewer see every version before approving. This is the strongest phone screen.
- **Phone layout:** a sticky schedule bar with the time in the button ("Schedule · Thu 09:00"), a week strip with dots per day, and a section dropdown in Settings instead of cramped tabs.
- **Calendar extras:** the current-time line, the "+1 at 11:30" link that opens a popover listing each post's accounts, and the per-account delivery counts in History.
- **Light theme:** 0 contrast failures across 19 screens, while Postiz's dark theme fails visibly. Keep the warm cream background and the serif page titles; together they give J-Post an identity that neither reference has.
