I reviewed all 19 J-Post shots and every reference PNG, and read `checks.json`. J-Post leads both references overall (7.9, against 6.1 for Postiz and 7.6 for Buffer). It wins on state clarity and on phone layout. It trails Buffer on desktop spacing and in the composer.

## Product scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.8 | 6.4 | 7.9 |
| Typography | 7.5 | 6.0 | 7.6 |
| Color and contrast | 8.2 | 5.9 (dark grey on dark, purple accents everywhere) | 7.8 |
| Spacing and layout | 7.5 | 5.8 | 8.1 |
| Consistency | 7.9 | 6.5 | 8.0 |
| Iconography | 7.4 | 6.6 (dense icon toolbars) | 7.8 |
| Clarity of state | 8.8 | 4.8 (calendar cards show "Preview", no state words) | 6.4 (queue and calendar, almost no failure handling shown) |
| Mobile | 8.0 | Not visible | Not visible |
| **Overall** | **7.9** | **6.1** | **7.6** |

`checks.json` finds no contrast failures, no overflow, no overlaps, no phone tap targets under 44px and nothing essential cut off. The problems below are judgment calls the measured checks don't catch.

## Per-screen scores

| Screen | Desktop | What holds it back | Phone | What holds it back |
|---|---|---|---|---|
| calendar-week | 7.6 | Cards are about 105px wide and almost all are cut to 3 lines (13 truncations). The 06:00–07:30 rows are empty. "Today" and "Now" are two buttons for nearly the same thing. | 8.0 | The stats wrap, leaving "1 publishing · Times in UTC" alone on a second line. |
| agenda | 8.3 | The full pink "Needs attention" panel is the loudest thing on screen. The Drafts rail cuts text mid-sentence. | 8.0 | 11 rows are clamped. The page gets long before Tomorrow appears. |
| composer | 7.3 | The preview column (200px image) outweighs the editor (44px thumbnail). The X limit appears twice. A dead area sits under the editor card. "Edit draft / Draft" says the same thing twice. | 7.8 | Fine at the first screen. The previews sit far below the controls. |
| history | 8.0 | The filter tabs are drawn as pills. "Published 2/2" sits next to a plain "Published". Thumbnails land mid-row, so line lengths vary. | 7.9 | Same fraction inconsistency. |
| accounts | 7.7 | A dev-only "Test network" row is visible. Row metadata differs from row to row. | 7.6 | "Test network" is cut off (96px of text in 79px). |
| settings | 7.4 | GitHub and Google rows say "Not linked" and offer no action. | 7.5 | 5 type pairs, two of them nearly identical (15/21 and 15/22). |
| review | 8.1 | The X and Bluesky previews are identical, so the client reads the same post three times. | 7.4 | The decision form is several screens down, below three stacked previews. |

## Problems, ranked by impact

### Quick wins

1. **Settings: sign-in rows with no action (desktop and phone).** GitHub and Google say "Not linked" with nothing to click. That breaks the DESIGN rule that each method has its own action, and it reads as broken. The cause is in `pages/Settings.tsx:218-223`: the button only renders when `props.offered[id]` is set, but the row always renders. **Fix:** skip the row when a provider is neither linked nor offered.

2. **Accounts: "Test network" shows in Not connected (both widths, cut off on phone).** A fake provider in a real list makes the product look unfinished, and its label is the one truncation on that screen. **Fix:** hide the `fake` network (`format.ts:111`) from the Not connected list unless a dev flag is set.

3. **History: filter tabs drawn as pills.** "All deliveries 18" uses a tinted pill, which DESIGN reserves for states, so the filters read as statuses next to real Published/Failed pills. **Fix:** use the underline tab from Settings: `t-control`, 2px `border-primary` under the active tab, and the count as plain `t-meta`.

4. **History: "Published 2/2" next to "Published" (both widths).** A reader can't tell whether "2/2" means something different. **Fix:**
   - When every delivery succeeded, show "Published" alone.
   - Only for a partial result, show "Published · 2 of 3" with the failed count in rust.
   - Put this in `Badge`/`PostChip`, not on the page.

5. **Type scale: near-duplicate pairs.** `t-task` is 15/21 and `t-body` is 15/22 (`styles.css:161-170`), so most screens render both. Settings phone hits 5 pairs and calendar-more-open hits the 7-pair limit. **Fix:** set `t-task` to 15/22, keeping weight 500. That removes one pair from every screen.

6. **Composer: X limit shown twice (desktop).** "X limit · 150 left" heads the preview, and "X 150 left" is in the counter row. **Fix:** remove the line in the preview header, because the counter row already covers every network. Also remove the "Draft" subtitle under "Edit draft".

7. **Calendar toolbar: "Today" and "Now" side by side (desktop).** Two buttons for nearly one intent make people stop and compare. **Fix:** keep "Today". When the current week is already showing, it scrolls to the now line. Remove "Now".

8. **Calendar phone: the stats line wraps.** "1 publishing · Times in UTC" ends up alone on line two, between the title and the day strip. **Fix:** below 48rem, move "Times in UTC" into the day-strip caption or the Filter sheet, so the counts fit on one line.

### Larger changes

9. **Composer: the preview outweighs the editor (desktop).** The 200px preview image and the 285px column draw the eye. Meanwhile the editor card ends about 220px above the fold, and its attachment is a 44px thumbnail whose crop you can't judge. **Fix:**
   - Give the editor about 60% of the width and the previews about 40%.
   - Show attachments at 96px with the aspect-ratio warning on the tile.
   - Cap the preview image at 160px tall (see `previews/PreviewMedia.tsx`).
   - Let the editor card stretch to the preview column's height so no gap is left under it.

10. **Calendar week: unreadable cards at 1440 (desktop).** Seven ~105px columns cut nearly every post to "Good morning from the studio. Coffee first, then…". The calendar scored lowest in earlier rounds for this reason. **Fix:**
    - Start the grid one hour before the first post of the week (07:00 here, not 06:00). This frees about 45px per day.
    - Allow 4 clamped lines when a card's slot has room. `Calendar.tsx` already computes `room` in `stackBlocks`; use it to choose a 2/3/4-line clamp.
    - Option: let the sidebar collapse to icons by default under 1600px, which gives each day column about 25px more.

11. **Review: the client reads the same post three times (both widths, worst on phone).** The X and Bluesky versions are identical, and on the phone the decision form ends up several screens down. **Fix:**
    - Group identical versions into one card headed "X and Bluesky · same text and image", and show only versions that differ.
    - On a phone, put a one-line summary under the title ("3 versions · goes out Thu Mar 13, 13:00") and a "Decide" link that jumps to the form.

12. **Agenda: the "Needs attention" panel is too loud (desktop).** A full rust-tint fill spans the page, with a rust header and rust divider. It shouts louder than the two failed rows inside it need, and the fill makes the solid "Fix image" button compete with the panel itself. **Fix:**
    - Use the card background with a 3px rust left edge, keeping the rust title and count.
    - Keep the tint only on the group reason line.
    - Do this in the shared attention block, so History's failed rows can use the same treatment.

## Keep these in a redesign

- **The state system.** Every state is a dot plus a word. Publishing is solid, Scheduled is a quiet tint, and Failed is rust with the reason in full. Neither reference has anything this clear, and Postiz shows no state at all.
- **Fix-first failures.** "Fix image" is solid on the first failure and outlined on the repeat, with Retry second and the rejection reason quoted. Failures are also grouped by cause in Needs attention.
- **Destination everywhere.** Network logos on calendar cards, photo stacks with badges from 24px up, and a "+N" that names its posts ("+1 at 11:15", "+1 at 17:00").
- **"Earlier this week · 2 days · 1 failed".** This fold says what it hides, failures first.
- **The composer's honesty.** Per-network limits in words ("X 150 left"), Schedule shows the time it will use, and the account picker has groups with "3 of 3 selected".
- **A phone layout that is designed, not shrunk.** New post sits in the top bar, a day strip has failure dots, rows follow one anatomy, and no tap target is under 44px. Neither reference shows phone screens at all.
- **The review form.** It's one decision: name, a comment that is "Required to request changes, optional to approve", and "Approve all 3 versions".
- **The Ferry look.** Fraunces titles with the wavy rule, the sand ground, sea blue as the one accent, and rust used only for failures. It looks calmer and more distinct than Postiz's purple-on-dark or Buffer's generic white.
