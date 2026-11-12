Overall J-Post scores 7.5, Buffer 7.8 and Postiz 6.6. J-Post is clearly ahead on showing what each post's status is. The biggest weakness is a CSS bug that stops long posts from being cut short in History and the calendar's "+N more" list. Buffer's lead comes from calmer spacing and more consistent type, not from features.

## 1. Category scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.4 | 6.8 | 7.8 |
| Typography | 7.0 | 6.5 | 7.8 |
| Color and contrast | 7.7 | 6.2 (grey-on-dark descriptions and tables) | 8.0 |
| Spacing and layout | 7.1 | 6.8 | 8.0 |
| Consistency | 7.2 | 7.2 | 8.0 |
| Iconography | 7.0 | 7.4 | 7.7 |
| Clarity of state | 8.6 | 5.0 (calendar cards show no state) | 6.8 (approval shown only in the collaborate shot) |
| Mobile | 7.7 | not visible | not visible |
| **Overall** | **7.5** | **6.6** | **7.8** |

For Postiz, the agents and teams images are marketing art, and the analytics shots carry the typography and color scores. For Buffer, the composer, calendar and collaborate shots carry most of the scores.

## 2. Per-screen scores

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 7.2 | 7.8 | Desktop: titles are cut mid-word ("tomorr…", "test a…"), and the open "+1 more" list shows a 12-line post that covers the title and toolbar. Phone: a good list, but it is just the agenda again. |
| agenda | 8.0 | 8.0 | Status pills and account stacks sit at a different x position on every row, so you cannot scan down a column. |
| composer | 6.9 | 7.4 | Desktop: no page title, about 45% of the viewport empty, and "Delivery details" and "Review" float outside the card. Phone: the "+2" chip overlaps a half-visible third tab. |
| history | 7.5 | 8.0 | Desktop: long posts are not cut (the last row runs 4+ lines), and the status pills are misaligned. Phone: solid. |
| accounts | 7.6 | 7.8 | A dev-only "Connect Test network" button is shown. Rows are 640px wide but hold only two facts each. There are three separate "connect" entry points. |
| settings | 7.4 | 7.5 | One long scrolling page with an 11–12px section nav. Fine, but flat. |
| review | 7.8 | 7.7 | "Approve all 3 versions" looks active while the required name field is empty. Network names ("X", "Bluesky") sit as 11px grey text at the bottom of each card instead of beside the author. |

## 3. Ranked problems

### Quick wins

**1. Long posts are never cut short in History or the "+N more" list (bug).**
- Where: History (desktop and phone), and the calendar's "+N more" list.
- What is wrong: both elements carry the classes `block` and `line-clamp-N`. Tailwind's `line-clamp` only works with `display:-webkit-box`, and `block` overrides it. So the cut never happens.
- What the user sees: in calendar-more-open, the first entry runs about 12 lines and the list climbs over the "Mar 10 – 16" title and the toolbar. In History, the "We rebuilt the scheduler…" row runs 4+ lines while every other row stops at 2.
- Fix: delete `block` from `components/PublicationItem.tsx:67` and from `pages/Calendar.tsx:559`.
- Evidence: Agenda uses `t-task line-clamp-2` without `block` (`pages/Agenda.tsx:311`), and its cut works correctly.

**2. The "+N more" list opens upward over the page header.**
- Where: `pages/Calendar.tsx:552`.
- Fix: open the list below the card and cap its height, by adding `side="bottom"` and `max-h-[min(22rem,60vh)] overflow-y-auto` to the list container.

**3. A dev-only network shows in the product.**
- Where: Accounts, under "Not connected".
- What is wrong: the "Connect Test network" button comes from `format.ts:88` (`fake: "Test network"`). `AddAccount.tsx:15` describes it as "Local end-to-end runs only."
- Fix: hide the `fake` network from the "Not connected" list (`pages/Accounts.tsx` near line 404) unless a dev/e2e flag is set.

**4. Status pills do not line up from row to row.**
- Where: Agenda and History.
- What is wrong: each pill follows an account stack of varying width. "Publishing" sits at about x 690 while "Scheduled" sits at about x 475, and "Failed" at 685 next to "Published" at 640.
- Fix: use fixed grid columns in the row layout: time 56px, text 1fr, accounts 88px, status 104px, action auto. In History the row is `PublicationItem.tsx:71`; give that right-hand group a fixed width.

**5. "New post" appears twice on the same screen.**
- Where: Calendar and Agenda. The filled sidebar button and an outlined toolbar button sit about 200px apart.
- Fix: show the toolbar button only when the sidebar is collapsed. It lives at `Calendar.tsx:710` and `Agenda.tsx:389`; add `group-data-[state=expanded]` hiding, or remove it.

**6. Type below 12px.**
- What the checks show: `11px/14px` is used 19 times on calendar-week, `10px/15px` 3–5 times on Calendar, Agenda and History, and `11px/11px` everywhere. The network badges on avatars are about 10px.
- Fix: set a floor of 12px/16px for anything a user reads. Make the badges 14px at the `sm` avatar size. Raise the Settings section nav from 12px to 13px/18px (`t-meta`).
- Bonus: this also brings the pair count down from 11–14 per screen to about 7.

**7. The review page's main button looks active before it can work.**
- Where: Review.
- Fix: disable "Approve all 3 versions" and "Request changes" until the name field is filled, with the hint "Add your name to approve" (the same pattern as the disabled "Send comment"). Also put each network's mark and name in the card header row, not as 11px footer text.

### Larger changes

**8. Week cards cut titles to 2 lines at a 127px width.**
- Evidence: 12 of 14 truncations on calendar-week are post titles.
- What is wrong: the first row of each card spends about 40px on the account stack and "+1" (`Calendar.tsx:353–356`).
- Fix: move the account stack into the status row, next to the chip. This gives the title the full card width and roughly one more word per line. Also allow 3 lines when the card is at least 60 minutes tall.

**9. The composer on desktop has no frame.**
- What is wrong: there is no heading. "Delivery details" and "Review" are orphan buttons under the card. Everything below about y 440 is empty.
- Fix:
  - Add the page header ("New post" plus the draft state).
  - Put "Delivery details" inside the card as a collapsible section above the Save/Schedule row, open by default when anything in it is set.
  - Let the editor grow to `min-h-[320px]`.
- Where: `components/compose/Composer.tsx:349`.

**10. The composer's copy tabs on phone look broken.**
- What is wrong: the "+2" chip overlaps a partly hidden third tab.
- Where: `components/compose/CopyTabs.tsx:108,141`.
- Fix: count only fully visible tabs as shown, add `pr-14` to the scroller so the chip never covers a tab, and add a 16px fade mask before the chip.

**11. Accounts rows say little with a lot of space.**
- Fix: limit the list to `max-w-3xl`. Put "Connected · 7 scheduled" next to the handle and give the right side the next scheduled time ("Next: Thu 07:30").
- Also reduce the three connect entry points (the sidebar "Connect an account", the header "Add account", and the "Not connected" buttons) to the header button plus the "Not connected" section.

**12. Settings is one flat scroll.**
- Fix: make the left section nav sticky with a visible active marker for the section in view. Split "Developer access" and "Danger zone" behind the nav instead of stacking 9 cards.

## 4. Keep these in a redesign

- **Status always shown in words plus color.** Each card has a colored left border and a word chip ("Published", "Failed", "Needs approval", "Publishing"). Postiz cards show no state; Buffer relies on color and layout.
- **Partial delivery counts** ("Published 2/2", "3/3") and the week summary line ("14 posts this week · 3 published · 1 failed · 1 publishing").
- **The "Needs attention" block** at the top of Agenda: the network's exact rejection reason ("aspect ratio must be between 4:5 and 1.91:1") plus Retry on the same row. History repeats it.
- **Per-network character counters** under the editor ("X 150 left · Bluesky 170 left"), and the preview rail that leads with the strictest limit ("Tightest limit · X").
- **"Times in UTC"** stated on every time-based screen, and the "Next departure" card in the sidebar.
- **The review page's progress line** ("Viewed 3 of 3 versions") and its one preview per network.
- **The phone work:** 0 tap targets under 44px, the sticky schedule bar in the composer, and the status dropdown replacing the tabs in History.
- **Measured basics:** 0 contrast failures and 0 overflow across all 19 captures.
- **The warm, low-chroma palette with one blue accent.** It is calmer than Postiz's purple-on-black and holds up in dense views.

This was a read-only review; I changed no files. I found the bug in item 1 by reading the source and matching it against the screenshots. I did not run the app to confirm it.
