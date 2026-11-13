I scored J-Post at 7.6 overall, close to Buffer (7.7) and ahead of Postiz (6.3). J-Post shows what is scheduled, published and failed more clearly than either reference. It falls behind Buffer on layout: rows split their content to the two far edges and leave a lot of empty space, and the phone screens show their rough edges.

## 1. Category scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.6 | 6.0 | 8.0 |
| Typography | 8.0 | 6.2 | 7.6 |
| Color and contrast | 8.2 | 6.0 (dark only, purple everywhere) | 8.0 |
| Spacing and layout | 6.9 | 5.8 | 8.0 |
| Consistency | 7.3 | 6.0 | 8.2 |
| Iconography | 7.6 | 7.0 | 7.6 |
| Clarity of state and information | 8.6 | 5.2 | 6.8 (approval chips in collaborate.png; little elsewhere) |
| Mobile | 7.4 | not visible | not visible |
| **Overall** | **7.6** | **6.3** | **7.7** |

checks.json found 0 contrast failures, 0 overflow, 0 small tap targets, 0 essential truncation and 4–6 type pairs on every screen. Every measured check passes, so the problems below all come from looking at the screenshots.

## 2. Per-screen scores

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 7.6 | 7.8 | Desktop: ~145px cards clamp the post text after about 3 words a line (9 truncations), and the "+N more" overflow looks the same as the cards around it. Phone: the Publishing row has an empty gap above its footer. |
| agenda | 7.2 | 7.0 | Desktop: the state pill sits at the far left and the accounts at the far right, ~800px apart. Phone: on the 11:30 row the Scheduled pill sits alone on its line and the accounts wrap below it. |
| composer | 7.4 | 7.7 | Desktop: the zoom control ("− 45% + Fit") is 11px and faint, the canvas opens at 45% so the post is small, and desktop chips use photos while phone chips use network logos. Phone: the cost line is squeezed against the bottom of the card. |
| history | 7.3 | 7.8 | Desktop: same left/right split as agenda, and the "Deliveries by account" panel repeats the filter. Phone: holds up well; the Fix image button falls below the first screen. |
| accounts | 7.0 | 7.7 | Desktop: the list is ~745px wide and leaves the right ~45% of the screen empty. Phone: the Instagram row's "2 failed this week" line adds extra height, so that row is taller than the others. |
| settings | 7.6 | 7.0 | Desktop: "Not verified" is ochre text with no dot. Phone: every field is label, then value plus button on another line, so Profile alone takes about 300px. |
| review | 7.8 | 6.6 | Phone: the decision form is below the fold, behind a small "Comments and decision ↓" link. The network tabs show logos on desktop but plain text on phone. |

## 3. Problems ranked by impact

### Quick wins

1. **Agenda phone footer breaks the row rule.** On the 11:30 row the Scheduled pill sits alone on a line and the accounts drop below it. DESIGN.md says nothing sits alone on a line, so the eye has to zigzag to find the state.
   - Fix: make the footer one line with `flex-wrap: nowrap`. Collapse the accounts with `AccountSet logosOnly` before wrapping (logos plus "+N", hide the handle below ~300px of footer width).
   - Where: `PostEntry` in `apps/web/src/components/PublicationItem.tsx:66`.

2. **Review phone hides the decision.** A client opens the link and sees only the preview. Approve and Request changes are reached through a small link.
   - Fix: add a sticky bottom bar below `lg`, 56px tall, with "Approve post" (primary) and "Request changes" (outline). Each button scrolls to `#conversation` and focuses the name field. Keep the one-form rule: the bar only scrolls to the form, it does not submit.
   - Where: `apps/web/src/pages/Review.tsx:420`.

3. **"Not verified" is a state shown by color only** (ochre text, no dot), which breaks the "dot plus word" rule.
   - Fix: render it with `Badge` using a quiet warning variant (ochre dot, never rust).
   - Where: `apps/web/src/pages/Settings.tsx:117`.

4. **The composer zoom control uses `t-micro`.** DESIGN.md reserves `t-micro` for coordinates, and these buttons are 11px and hard to hit or read. This also accounts for most of the 10 elements at 11/14 on composer screens.
   - Fix: change the class to `t-control` on the −, +, percentage and Fit controls.
   - Where: `apps/web/src/components/canvas/Stage.tsx:154-157`.

5. **The sidebar footer email breaks as "jordan@ / example.com"**, which reads like two values.
   - Fix: keep it on one line with `truncate` and put the full address in `title`. That matches how line 228 already renders it.
   - Where: `apps/web/src/components/Sidebar.tsx:223`.
   - The same area has a smaller issue: "Personal workspace" wraps to two lines beside the logo (`Sidebar.tsx:260`). Let it run under the logo, or drop it when there is only one workspace.

6. **Review tabs are inconsistent.** Desktop tabs carry network logos and phone tabs are text only. The phone preview header shows "X · Shared copy" with a collapse chevron, while desktop shows the display name.
   - Fix: use the same tab component with logos at both widths, and the same author header.
   - Where: `Review.tsx`, around line 394.

7. **Settings on a phone stacks every field.** Each field takes three lines (label, value, button).
   - Fix: below 480px, put the label and value on one line and the button on the right at the same height. Only the email row needs a second line, for "Not verified" and its link.
   - Where: `Settings.tsx`.

### Larger changes

8. **Wide rows split state and recipients across the screen.** This affects agenda and history on desktop. Pill and accounts are ~800px apart, so reading a row takes two eye trips, and in a list of 18 the pairing gets lost. Buffer keeps a post's metadata together.
   - Fix: put the footer cluster together: state pill, then 12px gap, then `AccountSet`, then the time, all left-aligned under the text. Only the menu and the expand chevron stay right-aligned.
   - Also cap the row's text at about 72ch.
   - Where: `PostEntry`.

9. **Desktop pages leave half the screen empty.** On accounts and settings (and partly history), content stops at ~745px. The page looks unfinished and pushes "Add an account" below the fold.
   - Fix on accounts: a two-column grid at ≥1200px, with the connected list on the left (minmax 520px, 1fr) and Groups plus "Add an account" in a 360px right column.
   - Fix on settings: show the tab list as a left rail.
   - Where: `PageBody`, so every page that uses it benefits.

10. **Week-calendar cards are too narrow to read.** Cards are ~145px wide, the text clamps after about 3 words a line, and Scheduled and Published fall back to the dot-only state (DESIGN.md allows this below 170px).
    - Fix: drop weekend columns to 0.6fr when they are empty, which gets weekday cards to ≥170px at 1440. Show the full word state on them.
    - Also make the "+N more" overflow a 28px bordered button with its failure count first, so it looks different from a card.
    - Where: `apps/web/src/pages/Calendar.tsx`, the week grid and line 534.

11. **The composer canvas opens at 45%.** The post being written is small, and the media library floats in the middle of empty canvas.
    - Fix: on first open, fit to the post card at a 100% maximum, not to all items. Dock the media library to the canvas's right edge, 320px wide.
    - Where: `Stage.tsx`, the `fitAll` and initial camera.

12. **Account chips differ between composer, list rows and the picker.** The composer recipient chips use photo plus badge on desktop and logos on phone. DESIGN.md allows photos only where the account is the subject.
    - Fix: use network logo plus handle at every width in the composer.
    - Where: `components/Account.tsx`, the chip used by `AccountPicker.tsx`.

## 4. What J-Post does better than the references (keep these)

- **States are a dot plus a word, and rust means only failure.** Neither reference makes "failed" this obvious. Postiz shows almost no state; Buffer shows state only in its approval view.
- **Failures lead with the fix.** The rejection reason is shown in full, "Fix image" comes before Retry, and only the first of several identical failures gets a solid button.
- **Failures surface first everywhere:** "1 failed" in the calendar summary, the rust dot in the day strip, "Earlier this week · … · 1 failed", "2 failed" beside the history filter, and "2 failed this week" on the account row.
- **Every post shows where it goes:** network logos plus the first handle and "+N" at every width, with no overlap.
- **Composer safety:** no default send time, Schedule stays disabled until a time is chosen, and the cost estimate is in plain words.
- **The review page:** a per-network preview, "Applies to X, Bluesky and Instagram", and one decision form with comments above it.
- **A disciplined type scale:** 4–6 size pairs per screen, and the Ferry palette with zero contrast failures, which reads calmer than Postiz's dark purple and has more identity than Buffer's generic white.
- **Phone patterns:** New post in the top bar with nothing floating over the content, every page starting with its title, and the week calendar on a phone turned into a readable day list.

This was a read-only review: I changed no files and ran no checks, and I relied on the existing checks.json. Reference scores cover only what their marketing images show. Neither reference shows phone screens, and the Postiz shots are dark theme only.
