# J-Post round 8: design review

J-Post scores 7.4 overall, against 6.3 for Postiz and 7.8 for Buffer. Buffer's score comes from polished marketing images. J-Post does better on what users most need from a scheduler: showing clearly what was published, what failed, and what needs attention. It loses points on layout precision: the week calendar, ragged status columns, the composer's desktop layout, and too many type sizes.

I viewed every shot. Only 10 images stay open at a time, so I scored from notes taken as I went. My notes on the phone screens for history, accounts, settings and review are thinner than for the rest.

## 1. Scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.4 | 6.4 | 8.0 |
| Typography | 6.9 | 6.0 | 7.8 |
| Color and contrast | 7.8 | 6.2 (dark theme; purple on near-black, gray meta text) | 8.0 |
| Spacing and layout | 6.9 | 5.8 (dense, cramped cards) | 8.2 |
| Consistency | 6.8 | 6.6 | 8.0 |
| Iconography | 7.0 (network badges about 10 px) | 7.5 | 8.2 |
| State clarity (scheduled, published, failed, needs attention) | 8.6 | 5.8 (preview chips only, no failure state shown) | 6.4 (approve and reject shown; no failed or published state) |
| Mobile | 7.6 | Not shown | Not shown |
| **Overall** | **7.4** | **6.3** | **7.8** |

J-Post passes every measured check: no contrast failures, no overflow, no phone tap targets under 44 px, and no cut-off essential text. What holds it back is how it looks, not accessibility.

## 2. Scores per screen

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 6.6 | 7.0 | Desktop cards are about 127 px wide and cut to 2 lines, so 12 of 14 post texts are cut off. The grid stops at 16:00, which pushes posts into a "+1 later" footer. On phone it is clearer as a day list, but names are cut off. |
| agenda | 7.8 | 7.3 | Status pills sit at a different x on each row because they follow avatar stacks of varying width. On phone the round "New post" button (FAB) covers the last row's text. |
| composer | 6.8 | 7.9 | On desktop, Save draft, the date and Schedule sit inside the editor card. "Delivery details" and "Review" float outside it, and the bottom 45% of the page is empty. The phone version has a clean sticky footer. |
| history | 7.6 | 7.4 | Same ragged status column. Long posts are not cut off ("We rebuilt the scheduler…" runs 3+ lines), so row heights jump. |
| accounts | 7.7 | 7.6 | The list stops at about 640 px and the right 40% of the desktop is empty. "Not connected" is a pair of small buttons with no network icons. |
| settings | 7.2 | 7.3 | Two navigation columns sit side by side (the sidebar and the section list). The section list is small gray text, and the page is one long scroll. |
| review | 7.5 | 7.6 | A required "Your name" field comes before the content being reviewed. The approve bar sits above versions the reviewer has not seen yet. |

## 3. Problems, ranked by impact

### Quick wins

**1. Agenda and History (desktop): the status column is ragged.**
- **Problem:** Pills ("Published 2/2", "Failed", "Scheduled") follow 1–3 stacked avatars, so they land anywhere from about x=640 to x=760. Scanning a status column is the main job of these screens.
- **Fix:** Give the row's right side fixed tracks: `grid-cols-[minmax(0,1fr)_64px_112px_96px]` for content, avatars (right-aligned), status (left-aligned) and actions. Keep the actions slot even when it is empty.
- **Where:** `components/PublicationItem.tsx:75`, which pushes the actions right with `ml-auto`, and the agenda row in `pages/Agenda.tsx` around line 311.

**2. Agenda, History and Calendar: Retry is the wrong main action for some failures.**
- **Problem:** "Instagram rejected the image: aspect ratio must be between 4:5 and 1.91:1" gets a solid blue Retry button. Retrying sends the same image and fails again.
- **Fix:** When the error comes from the content (media, length), make the main action "Fix image" or "Edit", opening the composer on that network's tab. Keep Retry as an outline button only for temporary errors such as timeouts or rate limits. Also raise the error line from 12/16 to 13/18 (`t-meta`) in rust ink.
- **Where:** `pages/Agenda.tsx` near line 401 (the Needs attention card), `components/PublicationItem.tsx`, and `api.ts:159`.

**3. Agenda and Calendar (phone): the round "New post" button covers content.**
- **Problem:** The 56 px FAB sits over the 17:00 row's text and its menu.
- **Fix:** Pages that show the FAB need list bottom padding of `pb-[calc(56px+2rem+env(safe-area-inset-bottom))]`.
- **Where:** `components/PageHeader.tsx:58`, then the scroll containers in Agenda and Calendar.

**4. Every screen: too many type sizes.**
- **Problem:** checks.json counts 8–14 size and line-height pairs per screen. Several are off-scale: 10/15, 11/11, 13/18.57, 13/19.5, 16/16 and 28/30.8. That is why meta text looks like slightly different grays and sizes from screen to screen.
- **Fix:** Collapse to five sizes: `t-micro` 11/14, `t-meta` 13/18, `t-task` 15/21, `t-head` 16/22, and display 28/32. Remove the stray `leading-none` and unitless leading.
- **Where:** `styles.css`, lines 138–185.

**5. Calendar (desktop): two "New post" buttons, and the toolbar moves between screens.**
- **Problem:** The sidebar and the calendar toolbar both have a filled "New post" button. The Month/Week/Agenda switch sits in the toolbar row on Calendar but top right on Agenda. Switching views moves the controls under the user's pointer.
- **Fix:** Drop the toolbar's "New post" on desktop, where the sidebar has one. Render `ViewSwitch` in the same `PageHeader` slot on both screens.
- **Where:** `components/ViewSwitch.tsx` and `components/PageHeader.tsx`.

**6. Review: the name field comes before the content.**
- **Problem:** "Your name, required to approve or comment" is the first thing a client sees, and it is empty. They have not read anything yet.
- **Fix:** Show the versions first. Ask for the name inside the decision bar when the client first clicks Approve or Request changes, or put the field next to the comment box. Remember the name in the URL session after that.
- **Where:** `pages/Review.tsx:185`, and the decision bar at lines 194–199.

**7. Sidebar on every desktop screen: always-visible text is cut off.**
- **Problem:** "Jordan Ellis · perso…" and the "Next departure" excerpt are cut on every screen, so these 2 of checks.json's cut-off items repeat on all of them.
- **Fix:** Put the workspace kind on its own `t-micro` line under the name. Cut the departure text to 1 line and keep the time in bold.
- **Where:** `components/Sidebar.tsx`, lines 169–177.

**8. Calendar: the "+1 more" popover covers the toolbar and has nothing to act on.**
- **Problem:** A large card floats over the toolbar. Each row shows only full text and a "…" menu, with no time, status or network.
- **Fix:** Anchor the popover to the pill with a 320 px maximum width. Show each row the way Agenda does (time, avatars, status pill), with text cut to 2 lines.
- **Where:** `pages/Calendar.tsx`.

### Larger changes

**9. Calendar week (desktop): cards are too narrow, and the visible hours hide posts.**
- **Problem:** Posts at 17:00 fall into the "+1 later" footer even though Saturday and Sunday are almost empty. Text is about 127 px wide and cut to 2 lines, so cards look alike.
- **Fix:**
  - Fit the visible hours to the week: from the earliest post minus 1 h to the latest plus 1 h. The "+N later" footer then only appears when the range cannot fit.
  - Lay each card out as: time and status pill on line 1, then 1 line of text, then 16 px network badges. This replaces the current 10 px badges.
  - Show a 32 px thumbnail when the post has media, as Buffer does.
- **Where:** `pages/Calendar.tsx`, lines 321–365 (the card) and 469–516 (the later/earlier calculation).

**10. Composer (desktop): the layout breaks apart and wastes the page.**
- **Problem:**
  - The "To" chips wrap onto 2 lines.
  - Actions sit inside the editor card while "Delivery details" and "Review" hang below it.
  - Previews collapse to rows apart from X.
  - About 45% of the page below the editor is empty.
- **Fix:**
  - Use two columns: editor at `minmax(560px,1fr)` and previews in a sticky 400 px right column.
  - Collapse the "To" chips to a single row ending in "+2".
  - Put Save draft, the date and Schedule in a sticky bottom bar, as the phone already does.
  - Put "Delivery details" and "Review" inside the editor card, under a divider.
- **Where:** `components/compose/Composer.tsx`, lines 349 and 417, and `components/previews/PreviewColumn.tsx`.

**11. Accounts (desktop): the page uses only about 60% of its width.**
- **Problem:** A narrow list sits on a 1440 px screen. "Not connected" shows as plain text buttons.
- **Fix:**
  - Cap the content at 960 px.
  - Make "Not connected" a row of network tiles with icons, at the same height as connected rows.
  - Make "7 scheduled" a link that opens the calendar filtered to that account.
- **Where:** `pages/Accounts.tsx` and `components/AccountsBoard.tsx`.

**12. Settings: the section navigation competes with the app navigation.**
- **Problem:** On desktop the inner section list (12 px gray) sits next to the app sidebar, so there are two side columns. "Name" shows as read-only with no edit control.
- **Fix:** Turn the section list into a sticky row of 13/18 tabs at the top of the content. Give Name an inline Edit. Keep the danger zone last.
- **Where:** `pages/Settings.tsx` and `components/SettingsCard.tsx`.

## 4. What J-Post does better than the references

A redesign should keep these:

- **The status summary line** under the calendar title: "14 posts · 3 published · 1 failed (link) · 1 publishing · UTC". Neither reference shows anything like it.
- **The "Needs attention" card** at the top of Agenda, with the network's error text inline on each row. Buffer and Postiz show no failure state at all.
- **Partial results** such as "Published 2/2", "Published 3/3" and "3 accounts ⌄" that expand to each network.
- **The time zone,** shown on the calendar and on the review page ("Times in UTC").
- **"Next departure"** in the sidebar.
- **The phone layout:** the composer's sticky footer, the review page's fixed decision bar that never covers the form, and a 44 px tap minimum everywhere.
- **The review page's guard:** "Viewed 3 of 3 versions" before "Approve all 3 versions", with each network's version shown side by side.
- **The account picker's groups:** the "Launch channels" group with a checkbox, and "Show in composer".
- **The danger zone's warning** that 16 published posts will stay on the networks after deletion.
- **The warm light palette** with a serif display face (Fraunces) and Work Sans. It reads as its own product, while Postiz looks like a generic dark dashboard, and it passes every contrast check.
