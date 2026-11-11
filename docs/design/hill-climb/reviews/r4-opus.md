I scored all three products and ranked J-Post's problems below. J-Post ties Buffer overall (7.5) and beats Postiz (6.0). It leads clearly on showing what is scheduled, published or failed. Its weakest areas are dense calendar weeks, the History list and the desktop composer layout.

The measured checks pass on all 28 screens: no text below WCAG contrast, no horizontal overflow, and no phone tap targets under 44 px. So the problems below are about layout, hierarchy and how state is shown, not accessibility minimums. This was a read-only review; I changed no files.

## Scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.4 | 6.5 | 7.8 |
| Typography | 7.6 | 6.0 | 7.5 |
| Color and contrast | 7.8 | 5.5 | 7.5 |
| Spacing and layout | 6.8 | 6.5 | 8.0 |
| Consistency | 7.3 | 6.0 | 7.5 |
| Iconography | 7.5 | 7.0 | 8.0 |
| Clarity of state | 8.4 | 4.5 | 6.0 |
| Mobile | 7.6 | not visible | not visible |
| **Overall** | **7.5** | **6.0** | **7.5** |

What the scores rest on:
- **Postiz:** dark UI where a purple "Create Post" button competes with a pink AI button. Gray-on-charcoal text has low contrast. Calendar blocks show only a "Personal" tag and an avatar, with no published or failed state. Account avatars carry a network badge, which works well. Its marketing images vary in style.
- **Buffer:** the cleanest spacing and the best channel avatars (photo plus network badge). Its calendar is driven by post images and shows no status. Approval state appears only in `collaborate.png` (Approve post / Reject). Neither reference shows a phone screen.

## J-Post problems, ranked by impact

### Quick wins

1. **Calendar week: status is cut off on overlapping posts (highest impact).**
   - **Where:** desktop week view, Wed 12 and Thu 13.
   - **Problem:** posts side by side become narrow sub-columns. The pills read "Needs…" and "Publis…", and "Posting our…" shows only "…" where its status should be. "Needs review" is the state a user most needs to read, and it is the one that gets cut.
   - **Fix:** when a post shares its slot (`compact`), drop the text pill. Show a 6 px status dot plus the left border color, and put the full label in `title` and `aria-label`. When a pill does render, give it `shrink-0` so the network icons truncate first.
   - **File:** `pages/Calendar.tsx`, the `Event` component around lines 300–345, `PostChip` with `truncate`, and `MAX_LANES = 2`.

2. **History: a "Published" pill on every account row.**
   - **Where:** History, desktop and phone.
   - **Problem:** about 18 identical green pills. The one failed row has to compete with all of them, and the page reads as noise.
   - **Fix:** show a pill only for states other than published. Put one summary at the post level, such as "Published · 4/4" in a sage color with a ✓ icon. A failed row keeps its red pill and Retry button.
   - **File:** `components/PublicationItem.tsx:129` (`STATE_BADGES`).

3. **History on phone: each publication takes about 100 px.**
   - **Problem:** the badge drops to its own row (`max-sm:row-start-2`), so lists get long.
   - **Fix:** keep the badge on the handle's row, aligned right. After fix 2, only failed or pending rows show a badge at all.
   - **File:** `components/PublicationItem.tsx:129`.

4. **History phone filter tabs are cut off.**
   - **Problem:** the last tab reads "Canc…" and nothing signals that the row scrolls.
   - **Fix:** add a 24 px fade on the right edge with `mask-image: linear-gradient(to right, #000 calc(100% - 24px), transparent)`, or shorten the labels ("Cancelled" to "Off").
   - **File:** `pages/History.tsx:90`.

5. **Composer: character counts don't say which network they belong to.**
   - **Problem:** the row reads "150 left · 170 left · 370 left · 2070 left". The user cannot tell which number is which network.
   - **Fix:** put a 14 px network icon before each count. Better, show only the tightest one ("X: 150 left") and reveal the rest in the tooltip.
   - **File:** `components/compose/Composer.tsx:219`.

6. **Composer: account tabs are truncated.**
   - **Problem:** "jordan.bsky.s…" and "jordan.makes…". On a per-network tab, the handle is the least useful part to show.
   - **Fix:** use the network icon plus the network name ("Bluesky"). Use the handle only when two accounts share a network, and keep the full handle in `title`.
   - **File:** `components/compose/CopyTabs.tsx:94`.

7. **Composer on phone: the recipients are shown twice.**
   - **Problem:** the pill "jordanmakes · 4 accounts" is followed by the same four handles as chips. This costs about 70 px above the text field.
   - **Fix:** on narrow screens, show only the pill (it already opens the picker).
   - **File:** `components/AccountPicker.tsx:37–44` (the `to-handles` list).

8. **"UTC" sits alone on its own line.**
   - **Where:** Calendar and Agenda headers, desktop and phone.
   - **Problem:** about 20 px of space spent on a single word that reads like a stray label.
   - **Fix:** append it to the summary line: "13 posts this week · 3 published · 1 failed · times in UTC".
   - **File:** the meta line in `pages/Calendar.tsx` and `pages/Agenda.tsx`.

9. **The phone new-post button covers row menus.**
   - **Problem:** on the phone calendar it sits over the "…" menu of the 11:30 row. It sits right next to the menus on Agenda and History too.
   - **Fix:** add `padding-bottom: calc(56px + 16px + env(safe-area-inset-bottom))` to the scrolling list on phone, so the last rows can scroll clear of the button.

10. **Sidebar: TikTok and "Test network" are listed as accounts.**
    - **Problem:** these "Connect" rows look like real accounts. "Test network" should never reach users.
    - **Fix:** hide test-only networks outside dev builds. Collapse the unconnected networks into one "+ Connect an account" row.
    - **File:** `components/Sidebar.tsx:95`.

### Larger changes

11. **Composer desktop wastes height.**
    - **Problem:** about 40% of the viewport below the card is empty. Meanwhile the previews column is cut off at the bottom and the text field is a small box.
    - **Fix:** size the composer card with `min-height: calc(100dvh - <header>)`. Give the previews column `position: sticky; top: 0` with its own scroll. Let the text field grow to fill the space.
    - **Files:** `components/compose/Composer.tsx`, `pages/Compose.tsx`.

12. **Composer on phone: Publish is not in the first screen.** Review and Save draft show, but the primary action does not. Pin a bottom bar with "Publish now" or "Schedule" as the filled button, the way Review already pins its decision bar.

13. **Calendar week: short posts render as 50 px blocks that can't hold their content.**
    - **Problem:** at the current hour height, a post gets two text lines and a pill, so text cuts mid-word ("Good mornin…").
    - **Fix:** raise the hour row from about 50 px to 64 px, or render a block as "time · first 40 characters" on one line plus a row of status and icons.
    - **File:** `ROW` in `pages/Calendar.tsx`.

14. **Agenda: handle and post text share one bold run.**
    - **Where:** "Needs attention" items and day rows, mostly on phone.
    - **Problem:** "jordan.makes.studio · New on the blog…" is all one weight, so the account is hard to scan.
    - **Fix:** make the handle 13 px muted on the meta line with the network icon, and keep the post text at 15 px/500.
    - **File:** `pages/Agenda.tsx`, around lines 141 and 263.

15. **Settings inputs are narrow and the email repeats.**
    - **Problem:** inputs are about 270 px wide in a wide card, and the email shows again under the heading.
    - **Fix:** use a two-column field layout (label 200 px, input max 420 px) and drop the repeated email.
    - **File:** `pages/Settings.tsx`.

## Keep these in a redesign

- **Agenda's "Needs attention" panel.** It shows the failure reason, an inline Retry button and a count in the nav. Neither reference has anything like it.
- **The calendar summary line.** "3 published · 1 failed (linked) · 1 publishing" is the clearest week-level state of the three products.
- **Status shown by the left border color plus a labelled pill.** It is consistent across Calendar, Agenda and the phone list. Neither Postiz nor Buffer shows post state on the calendar.
- **The phone calendar.** It becomes a list grouped by day instead of a squeezed grid.
- **The composer's per-network previews and per-account copy tabs**, including the "Custom copy" marker and the X cost hint.
- **The public review page.** "Viewed 1 of 3 versions", "Approve all 3 versions", per-network previews that fold open, comments, and a decision bar pinned to the bottom on phone. It is clearer than Buffer's Approve/Reject card.
- **The type pairing and palette.** Fraunces with Work Sans on the warm cream background gives J-Post its own identity, and it passes every contrast check. Postiz's dark theme does not.
- **Small touches:** the "Next departure" card in the sidebar, the Ctrl K search, and Accounts rows that read "Connected · 6 scheduled".
