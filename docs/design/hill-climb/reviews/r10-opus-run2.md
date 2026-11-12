J-Post scores **7.5**, level with Buffer (7.6) and well ahead of Postiz (6.0). Its strongest point is showing what is scheduled, published or failed. Its weakest points are week-calendar cards that cut the text short, phone layouts that waste space, and the "New post" button covering content on the phone.

My notes from the cut-off turn did not survive, so I looked at every J-Post shot and every reference image again. The review was read-only: I changed nothing, and nothing from the earlier turn changed any state. The measured checks show 0 contrast failures, 0 overflow, 0 phone tap targets under 44 px and 0 cut-off essential text, so these problems are about judgment, not compliance.

## 1. Scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.4 | 6.5 | 7.8 |
| Typography | 7.6 | 6.0 | 7.8 |
| Color and contrast | 7.8 | 5.8 (small gray text on dark backgrounds) | 7.5 (white text on the light-green Schedule button is weak) |
| Spacing and layout | 7.0 | 6.2 | 8.0 |
| Consistency | 7.2 | 6.8 | 8.2 |
| Iconography | 6.8 | 7.0 | 8.3 |
| Clarity of state | 8.6 | 3.5 (no status anywhere in the shots) | 5.0 (calendar shows no status; only approve/reject is shown) |
| Mobile | 7.6 | not visible | not visible |
| **Overall** | **7.5** | **6.0** | **7.6** |

Buffer wins on polish: network badges on avatars, image-first cards, a filter popover with "Select all", and the timezone shown in the toolbar. J-Post wins clearly on telling the user what is going on.

## 2. Per-screen scores

| Screen | Desktop | What holds it back | Phone | What holds it back |
|---|---|---|---|---|
| calendar-week | 7.0 | Cards cut post text to about 4 words. Scheduled cards get no label while other states do. Today's date badge sits off the line of the other day headers. | 7.2 | The title is squeezed between the arrow buttons. Status dots overlap the day names. The New post button covers card avatars. |
| agenda | 8.0 | Wide empty gap between the text and the status column. Scheduled and Publishing pills are both pale blue. | 7.0 | About 120 px per row, so only 2.5 posts are visible. "Needs attention" has no Retry or Fix button on the phone. |
| composer | 7.4 | The editor is short and the lower half of the left column is empty. "X ≈ 2¢" is cryptic. | 7.8 | No page title. The "Customize for…" label is cut off. |
| history | 7.8 | Status pills don't line up with the card's right edge. "Deliveries by account" doesn't look clickable. | 7.4 | Rows without a picture start further left, so the left edge is ragged. The New post button covers a row's "…" button. |
| accounts | 7.2 | No connection health per account. A "Test network" entry is visible (it comes from the fake provider; check that it only shows in development). | 6.5 | Handles break mid-word ("jordan.bsky. social"), and one is cut off. |
| settings | 6.6 | The Danger zone takes about 45% of the default tab. "Manage" links float away from the row. | 6.4 | Label and value are stacked, about 100 px per setting. |
| review | 7.8 | The three preview cards have ragged heights. The name field sits in the action bar without a label and looks like search. | 8.2 | Approve is not visible on the first screen. |

## 3. Problems ranked by impact

**Quick wins**

1. **Settings, Danger zone** (`components/DeleteAccount.tsx:66`). A large red block with the confirmation-text and password fields always visible is the main content of the default tab. It makes a routine settings visit feel dangerous.
   - Fix: make it one row ("Delete account", plus a destructive secondary button). The button opens a dialog with the typed confirmation and password. Move the row to the bottom of the Security tab.

2. **Phone Agenda, "Needs attention"** (`pages/Agenda.tsx` around line 388). The phone shows one cut-off title and a "Review 2 issues" link. The most urgent action in the app is two taps away.
   - Fix: on narrow screens, render each failure with `PostActions` `inline persist`, the same Fix image / Retry buttons the desktop shows.

3. **Calendar week header alignment** (`pages/Calendar.tsx:615-617`). The row uses `items-baseline`, but today's badge uses `self-center`. "Wed" and "4 posts" end up on a different line from the other days. It is the first thing the eye lands on.
   - Fix: use `items-center` on the row, and give every date the same `h-7 min-w-7` box (filled only for today).

4. **Phone week strip dots** (`Calendar.tsx:756`). The dot is placed `absolute top-1.5 right-1.5`, so it overlaps "Mon" and "Sun".
   - Fix: make it a static `size-1.5 mt-0.5` dot under the date number.

5. **Accounts on the phone** (the `Row` component in `pages/Accounts.tsx`). Handles break mid-word, and "jordan.make…" is cut off. The handle is the one identifier the user relies on here.
   - Fix: drop the "· Mastodon" suffix, since the avatar badge already names the network. Give the handle its own line with `truncate` and `title`, and move "7 scheduled" under it below 30rem.

6. **Composer cost hint** (`components/compose/Composer.tsx:354`). "X ≈ 2¢" means nothing without context.
   - Fix: "X API cost ≈ 2¢", or move it next to the X character counter with a tooltip.

7. **Review name field** (`pages/Review.tsx:201`). It has only a placeholder and sits in the action bar.
   - Fix: give it a visible label, "Your name (shown with your decision)", and place it above the Approve and Request changes buttons.

**Larger changes**

8. **Week calendar cards** (`Calendar.tsx:393-406`). There is about 11 characters per line and a 2-line limit, so most posts can't be recognized from the grid. Scheduled, the most common state, gets only a 6 px dot. The phone shows a "Scheduled" pill, so the two layouts disagree.
   - Fix: clamp to 3 lines when the stack has room. Show the state the same way on both: either a quiet chip for every state, or the dot plus the left edge for every state.

9. **Phone New post button covers content** (`styles.css:215`, the `fab-clear` utility). Bottom padding only protects the last item. While scrolling, the button sits over avatars, "3 accounts" and the "…" button.
   - Fix: shrink it to a 44 px button while scrolling down, using a scroll event rather than a timer. Or move New post into the phone header.

10. **Phone row height** (`components/PublicationItem.tsx:67`). `[@media(pointer:coarse)]:min-h-11` on the title forces 44 px even for one line of text, which adds to the roughly 120 px rows.
    - Fix: make the whole row the tap target and drop `min-h-11` on the title. That brings rows to about 84 px.

11. **Desktop composer layout.** The editor box is about 150 px tall, with empty space below it.
    - Fix: let the editor grow to fill the column (`flex-1`, `min-h-[280px]`) and keep the footer pinned to the bottom.

12. **Status colors.** Scheduled and Publishing are both pale blue. Accounts show no health state when they are fine.
    - Fix: give Publishing its own hue (violet, for example) or a spinner icon. Add a quiet "Connected" or a token-expiry line per account.

## 4. Keep these in a redesign

- **The "Needs attention" panel.** It names the exact error and leads with the right fix ("Fix image" before Retry, when the network refused the content). Neither reference has anything close.
- **Status in words, color and a left edge,** never color alone, plus History tabs with counts (All 18, Failed 2) and Retry right on the failed row.
- **Per-network character counters** in the composer ("X 150 left, Bluesky 170…"), and "Times in UTC" shown everywhere. Buffer only shows the timezone in its toolbar.
- **The calendar overflow lane** ("+1 at 11:30 · 1 failed") and its popover with the full text, state and handles.
- **The phone calendar** as a list of days with posts and a day strip, instead of a squeezed grid.
- **The review flow:** "1 of 3 viewed" gates Approve, and the bottom bar stays in place on the phone.
- **The sticky phone composer bar** (date, Save draft, Schedule).
- **Clean measured checks** (0 contrast, overflow, tap-target and essential-truncation failures) and a sensible fallback for the account with no picture.
