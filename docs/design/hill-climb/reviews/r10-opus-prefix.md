Scored on shots with the row-overlap bug (fixed in 90e291c); not counted.

I reviewed both contact sheets, the individual J-Post screens and every reference image, then checked the worst problems against `checks.json` and the source. The most serious finding is a layout bug that I traced to one CSS rule: on desktop, a History or Agenda row whose post has no picture draws the status pill, the profile pictures and the "N accounts" button on top of one another.

## Scores

| Category | J-Post | Postiz (dark marketing shots) | Buffer (light marketing shots) |
|---|---|---|---|
| Visual hierarchy | 7.4 | 6.0 | 8.0 |
| Typography | 7.3 | 5.8 | 7.8 |
| Color and contrast | 8.0 | 6.2 | 8.0 |
| Spacing and layout | 6.8 | 6.0 | 8.2 |
| Consistency | 6.6 | 6.5 | 8.0 |
| Iconography | 7.4 | 6.8 | 8.0 |
| State clarity | 8.0 | 5.5 | 6.5 |
| Mobile | 7.5 | not shown | not shown |
| **Overall** | **7.3** | **6.1** | **7.8** |

- **Postiz:** dense and purple-on-dark, with a lot of low-contrast grey text. Its calendar shows post previews but no clear failed or needs-attention state.
- **Buffer:** the most polished of the three. Its images show only queued and scheduled states, so failure handling cannot be judged.
- **J-Post:** it would score about 7.8 without the overlap bug and the dead space.

## J-Post per-screen scores

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 7.4 | 7.3 | **Desktop:** cards about 127px wide cut titles after 2 lines (11 cut-off titles in checks), and a state pill takes a whole line. **Phone:** the "Mar 10 – 16" title is squeezed between the ‹ › buttons, and the day-strip dots cover the weekday labels. |
| agenda | 6.2 | 7.0 | **Desktop:** in rows without a picture, the pill is clipped ("Publishi", "Schedul") and "3 accounts" sits on top of "Scheduled". **Phone:** the Needs attention card cuts both the post and the failure reason to one line. |
| composer | 7.0 | 7.1 | **Desktop:** the editor is only about 130px tall and about 320px of empty space sits under the card. The footer has three rows of controls and a "Review" button whose purpose is unclear. |
| history | 6.0 | 7.6 | **Desktop:** the same overlap bug ("2 accounts" on top of "Publishe…"). Rows with and without a picture also use two different layouts. **Phone:** clean. |
| accounts | 7.8 | 7.4 | The row title switches between display name and handle. "7 scheduled" in blue looks like a link. **Phone:** "jordan.makes.studio" is cut off. |
| settings | 7.2 | 7.3 | The "Manage" links float mid-row instead of at the right edge. The Danger zone fills about 40% of the default Account tab, with its two fields always open. |
| review | 7.7 | 7.6 | The name field sits inside the approval bar. The Instagram preview is about half the width of the others, so the cards are uneven. "Awaiting review" here is called "Needs approval" on the calendar. |

## Problems ranked by impact

### Quick wins

1. **History and Agenda (desktop): rows without a picture overlap.**
   - **Problem:** The status pill, profile pictures and "N accounts" draw on top of each other. The status is the most important fact in the row, and here it cannot be read.
   - **Cause:** `styles.css:282` (`[data-slot="entry-grid"]:not(:has(> [data-part="thumb"] > *))`) has higher specificity than the wide layout inside `@container (min-width: 30rem)` at line 336. Wide rows without a picture therefore keep the 3-column narrow layout. Because `foot` is `display: contents` in the wide layout, the accounts, state and toggle parts are placed into grid areas that do not exist.
   - **Fix:** Wrap lines 282–288 in `@container (width < 30rem) { … }`. The wide layout already leaves an empty `thumb` column when there is no picture.
   - **Source:** `apps/web/src/styles.css`.

2. **Agenda (phone): the Needs attention card cuts off the failure reason.**
   - **Problem:** It shows "aspect ratio …", which hides the actual limits (4:5 to 1.91:1), and that is the information the user needs to fix the image.
   - **Fix:** On line 393, replace `truncate` with `line-clamp-3`. On line 392, change the title to `line-clamp-2`.
   - **Source:** `pages/Agenda.tsx:392-393`.

3. **Calendar (phone): the day-strip dots sit on top of "Mon", "Tue" and the other weekday labels.**
   - **Fix:** Move the dot under the date number: `absolute bottom-0 left-1/2 -translate-x-1/2 size-1.5`.
   - **Source:** `pages/Calendar.tsx:756`.
   - **Same screen, header:** "Mar 10 – 16" touches both arrow buttons. Add `gap-2` to the header, or drop the title to 22px below 400px width.

4. **Calendar and Review: one state has two names.**
   - **Problem:** The same Q2 post shows "Needs approval" on the calendar and "Awaiting review" on the review page. A user who sends a review link cannot tell these are the same thing.
   - **Fix:** Pick one label and use it in both places. The labels live in `format.ts` (`STATE_LABELS`) and `ReviewBadge.tsx`.

5. **Settings: the "Manage" links float at about x=925.**
   - **Problem:** They sit in the middle of a `1fr` column instead of at the right edge.
   - **Fix:** Add `justify-self-end` to the link, or give the row a third `auto` column.
   - **Source:** `pages/Settings.tsx:205`.
   - **Same screen, Danger zone:** collapse it to a single "Delete account…" button that reveals the DELETE and password fields. Keep the "16 posts still on the networks" warning.

6. **Every screen (sidebar): "Next departure" cuts the post to about 25 characters.**
   - **Problem:** checks.json flags this on every screen. "Behind the scenes: our …" tells the user nothing.
   - **Fix:** Show the time and the account's picture, with `line-clamp-2` on the post text.
   - **Source:** `components/Sidebar.tsx:169`.

7. **Typography: two nearly identical text sizes.**
   - **Problem:** Both `15px/21px` and `15px/22px` appear on the same screens (accounts, settings, history), and the calendar's hour and overflow labels use 11px text in 19 places.
   - **Fix:** Merge to one 15px pair (`15px/22px`). Raise the calendar's hour and overflow labels to 12px/16px.

### Larger changes

8. **Calendar week (desktop): card density.**
   - **Problem:** About 60% of the grid is empty hours, yet the cards cut titles after two lines ("Reminder: office hours are tomorr…"). A "Published" or "Publishing" pill also repeats what the dot and left edge already say, at the cost of a full line.
   - **Fix:**
     - Drop the pill for Published as well, as you already do for Scheduled. Keep a pill only for Failed and Needs approval.
     - Use `line-clamp-3` on card titles.
     - Shrink hours with no posts to about 32px and keep 54px for hours that have posts.
   - **Source:** `pages/Calendar.tsx:393` and following.

9. **Composer (desktop): proportions.**
   - **Problem:** The writing area is the smallest part of the screen.
   - **Fix:**
     - Give the editor `min-height: 280px`.
     - Move "Times in UTC · X ≈ 2¢" into the schedule row next to the date button. Explain "≈ 2¢" with a tooltip ("X API cost per post").
     - Rename "Review" to "Get approval".
     - Stretch the card to the viewport height so Save draft and Schedule sit at the bottom of the screen.
   - **Source:** `components/compose/Composer.tsx`.

10. **Review: layout.**
    - **Fix:**
      - Give every preview the same media width (the Instagram image is 154px against 288px for the others).
      - Move "Your name" into the "Your feedback" section.
      - Keep the approval bar as "3 of 3 viewed · Approve all · Request changes", and make it sticky at the bottom on phone.
    - **Source:** `pages/Review.tsx` and `components/previews/PreviewMedia.tsx`.

11. **Accounts: row naming and layout.**
    - **Problem:** The row title is the handle for some accounts and the display name for others.
    - **Fix:**
      - Always use the handle as the title, with "display name · network" underneath.
      - Draw "N scheduled" in the muted text color, unless it is a real link to a filtered agenda.
      - Make the Groups card full width or lay groups out in two columns, to remove the empty right half.
      - On phone, let the handle wrap instead of cutting it off (checks: 111px shown of 149px).
    - **Source:** `pages/Accounts.tsx:81`.

12. **Agenda (phone): vertical density.**
    - **Problem:** Each post takes about 150px (time and handle line, text, then the profile pictures and status line), so only about 2.5 posts fit on screen.
    - **Fix:** Put the profile pictures and status on the time line, the way the phone calendar card already does, and keep the toggle at the end. That saves about 40px per row.

## Keep in a redesign

- **Needs attention card.** It gives the failure reason in plain words and a fix button for that specific failure ("Fix image", not just "Retry"). Neither reference shows anything like it.
- **Outcome summaries.** "Published 3/3", "18 deliveries from 10 posts", "2 need attention" and the counts in the week summary state results more clearly than either reference.
- **Times in UTC shown everywhere.** Also the Schedule button that names the slot ("Schedule · Thu 09:00").
- **The composer's limits.** The "Tightest limit · X" preview, the characters left per network, and the collapsed previews for the other accounts.
- **Profile pictures with a network badge.** This is consistent across every screen, and the fallback for the account without a picture works.
- **Contrast and touch targets.** The warm palette has zero contrast failures across all checked text, and every phone tap target is at least 44px. That is better than Postiz's dark grey text.
- **The review page flow.** "3 of 3 viewed", approving all versions at once, and the client's comment shown in context.
- **The Danger zone warning** that 16 published posts stay on the networks after deletion.
- **Smaller details:** the drafts rail, the now line on the calendar, "+1 at 11:30" overflow links instead of hidden posts, and correct CJK and emoji rendering.
