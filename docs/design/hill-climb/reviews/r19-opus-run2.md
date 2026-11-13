I scored J-Post's screens, compared them with Postiz and Buffer, and ranked 12 problems below. The biggest one is in the shared row layout: on a 1440 desktop, Agenda and History rows are just too narrow to switch to the wide layout, so they use the phone layout. On a phone, the same rows sometimes leave the state word alone on its own line.

This was a read-only review. I edited nothing and ran nothing that changes files. One limit on the evidence: I could only keep about 10 images in view at once, so the remarks on Accounts, Settings and the reference images come from earlier viewings rather than a side-by-side check.

## 1. Scores by category

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.6 | 6.0 | 7.8 |
| Typography | 8.0 | 5.8 | 7.6 |
| Color and contrast | 8.3 | 5.5 (dark, grey on near-black) | 8.0 |
| Spacing and layout | 7.0 | 5.8 | 7.9 |
| Consistency | 7.3 | 6.0 | 8.0 |
| Iconography | 7.7 | 6.5 | 7.5 |
| Clarity of state | 8.6 | 5.0 (states are hardly shown) | 6.8 (approval states in "collaborate"; failures not shown) |
| Mobile | 7.6 | Not shown | Not shown |
| **Overall** | **7.8** | **5.8** | **7.7** (desktop only) |

`checks.json` is clean on every screen: no contrast failures, no overflow, no phone tap targets under 44px, no essential text cut off, and at most 6 font size/line height pairs. All 45 cut-off texts are intended line clamps: calendar cards and the "Next scheduled post" card.

## 2. Scores by screen

| Screen | Desktop | What holds it back | Phone | What holds it back |
|---|---|---|---|---|
| calendar-week | 7.9 | Cards show network logos but no handle (`logosOnly`). The summary line has six items at the same weight. The 17:00 and 16:45 cards are cut off by the bottom edge with no cue that more is below. | 8.2 | The summary wraps to two lines, with "Times in UTC" on a third. These rows put the state beside the time, but Agenda rows put it in the footer. |
| agenda | 7.4 | Rows use the phone layout at 1440. "Scheduled" sits at the far left and the accounts at the far right, about 600px apart. | 7.6 | On the 11:30 row, "Scheduled" sits alone on its line and the accounts wrap to the next line. |
| composer | 7.3 | The media library floats about 120px below the editor on an empty dotted canvas. The "− 45% + Fit" control is faint and does not say what it zooms. The editor and Previews tops do not line up. | 7.8 | The send time sits at the top of the page here, but in the footer on desktop. Recipient chips show logos here, but photos with badges on desktop. |
| history | 7.6 | Same phone-layout rows as Agenda. Rows with a thumbnail are about 40px taller and leave a gap between the words and the state. | 7.4 | "Published" sits alone on its line in the 1st and 2nd rows, breaking the anatomy rule in DESIGN.md. |
| accounts | 7.7 | A narrow single column leaves the right side of the screen empty. | 8.0 | Solid. |
| settings | 7.9 | The same narrow column. Otherwise calm and clear. | 8.1 | Solid. |
| review | 8.4 | The X tab is a bare logo while Bluesky and Instagram have names. The X logo appears again in the preview card's corner. | 8.3 | A long scroll before the decision form. That is acceptable, since the post comes first. |

## 3. Problems ranked by impact

### Larger changes

1. **Agenda and History, desktop: rows never switch to the wide layout.**
   - **What's wrong:** The wide layout starts at a container width of `52rem` (832px). Beside the Drafts rail or the "Deliveries by account" panel, a row is about 826px wide, so 1440 gets the phone layout. The state and the accounts end up 600px apart, so you scan two edges for every row. Rows with and without a thumbnail also end up different heights.
   - **Fix:** In [styles.css:391](C:/Users/jhonr/Documents/j-post/apps/web/src/styles.css:391), lower the breakpoint to `48rem` and narrow the state track from 148px to 136px. "Changes requested" at `t-meta` fits in about 130px. Check that a 360px words column still fits.

2. **Phone History and Agenda: the state word sits alone on a line.**
   - **What's wrong:** In `foot`, the accounts toggle ("jordan.bsky.social +1 ⌄", about 230px) plus the badge comes to more than the 318px available. The toggle wraps as one block, leaving "Published" or "Scheduled" alone on its line. That breaks DESIGN.md's rule that nothing but a failure reason or its fix sits alone on a line.
   - **Fix:** In [styles.css:353](C:/Users/jhonr/Documents/j-post/apps/web/src/styles.css:353), give `[data-part="accounts"], [data-part="toggle"]` the rule `flex: 1 1 0; display: flex; justify-content: flex-end;`. The block then shrinks, and the handle moves to its own line inside it, which the handle rule already allows.

3. **Composer, desktop: the media library is cut off from the post.**
   - **What's wrong:** "Media library · drag onto the post" sits about 120px below the editor card. The thumbnails sit at different heights (the mountain image is about 20px higher). It reads as leftover canvas content rather than a tool.
   - **Fix:** Pin the strip right under the editor card with a 24px gap. Give all thumbnails the same 96px height (`object-fit: cover`) on one baseline. Owner: `components/canvas/MediaStrip.tsx`, placed in `pages/Compose.tsx`.

4. **Composer: the send time is in a different place on desktop and phone.**
   - **What's wrong:** On desktop the date picker sits in the footer beside Schedule. On the phone it is the first control ("When"). People who use both learn two places for the one thing that matters most.
   - **Fix:** Keep the time beside Schedule on both. On the phone, put it on the line above the sticky footer.

5. **Calendar cards: no handle.**
   - **What's wrong:** [Calendar.tsx:437](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx:437) passes `logosOnly`. DESIGN.md says a compact summary shows logos, then the first handle, then "+N". You cannot tell jordanmakes from jordan.makes on a card.
   - **Fix:** Drop `logosOnly` when the card is at least 140px wide. Put the handle on its own line under the logos, following the handle rule.

6. **Rows on phone Calendar and phone Agenda use different layouts.**
   - **What's wrong:** Calendar puts the state pill on the time line. Agenda puts it in the footer. They are the same posts and the same kind of row.
   - **Fix:** Draw the phone Calendar's day list with `PostEntry`, or move Agenda's state up beside the time in the shared layout. Either way, use one layout.

### Quick wins

7. **Calendar header summary.** "1 failed · 14 posts this week · 3 published · 1 publishing · 1 awaiting approval · Times in UTC" is six items at the same weight. Keep "1 failed" and "1 awaiting approval" in strong text and fold the rest into "14 posts". Move "Times in UTC" next to the hour gutter label.

8. **Calendar cards cut off at the bottom edge.** The 17:00 and 16:45 cards are cut by the bottom of the screen. Scroll the grid so it opens at `max(06:00, earliestPost − 30min)` and ends at least 1 hour after the latest post. Alternatively, add an "N later today" fold at the bottom of each day column, following DESIGN.md's fold rule.

9. **Sidebar head.** "Personal workspace" wraps to two lines, and so does the email (jordan@ / example.com). Two lines each in a 220px rail look accidental. Shorten the label to "Personal", or drop the collapse button to the next row. The email can be cut off safely, because it is not essential text. Owner: [Sidebar.tsx:260](C:/Users/jhonr/Documents/j-post/apps/web/src/components/Sidebar.tsx:260) and line 223.

10. **Canvas zoom control.** "− 45% + Fit" is in `t-micro` with muted text in the top-right corner, far from the canvas items. Use `t-control`, put it in a bordered group, and add a "Canvas" label or tooltip. Owner: [Stage.tsx:154](C:/Users/jhonr/Documents/j-post/apps/web/src/components/canvas/Stage.tsx:154).

11. **Review tabs.**
    - Label the X tab "X" the way the others are labelled.
    - Remove the duplicate X logo in the preview card corner, since the tab already says it.
    - Change "Same post · preview by network" to "Preview on each network".

12. **Composer copy.** "Ask a client to approve…" is an underlined link sitting between the copy tabs. Make it a ghost button in the footer next to Save draft, because it is an action on the post, not navigation. The ellipsis is correct, since it opens a step.

## 4. What J-Post already does better (keep these)

- **The "Needs attention" block.** Failures are grouped by cause ("2 posts · Instagram rejected the image…"), the full reason is shown, and the fix leads ("Fix image") while Retry comes second. Only the first fix is a solid button. Neither reference shows failures with this clarity.
- **States as a dot plus a word**, with rust used only for failures. Publishing is solid, Scheduled is a quiet tint. You can still tell the states apart in grayscale. Postiz relies on color alone.
- **Folds and counts that name failures first:** "Earlier this week · 2 days · 3 posts · 1 failed", "2 failed" on History, and the red dot on Tuesday in the week strip.
- **The send time is never filled in for you**, and "Times in UTC" appears on every time view.
- **The client review page.** It shows the status pill, who sent it and the requested time. The decision is one form, the comment is required only for Request changes, and "Applies to X, Bluesky and Instagram" is spelled out. Buffer's approval shot is less specific.
- **Plain-language limits and costs:** "X limit · 150 left" and "Estimated X cost: 2¢ per post".
- **A real phone design.** Every screen has a title first, New post sits in the top bar, nothing floats over the content, and every tap target is at least 44px. Neither reference shows a phone screen at all.
- **The calm Ferry palette with full contrast** (0 failures). Postiz's dark grey-on-black text is the opposite.
