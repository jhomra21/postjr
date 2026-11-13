# Round 18 design review: J-Post compared with Postiz and Buffer

J-Post scores 8.3 overall, ahead of Buffer (7.6) and Postiz (6.6). Its lead comes from showing post state clearly and from its phone layouts. What holds it back now is desktop layout: large empty areas on the narrow pages, a few repeated or ambiguous labels, and calendar cards that cut text short.

Two notes on the evidence:
- **Measured checks are clean.** `checks.json` shows 0 contrast failures, 0 overflow, 0 overlap, 0 small tap targets and 0 cut-off essential text across all 19 screens, with 4 to 6 type pairs per screen. The 53 cut-off texts are all intended line clamps, plus the sidebar email.
- **Postiz scores are less certain.** The Postiz calendar, composer, week-view and teams images dropped out of my context before I wrote notes on them. Those scores rest on that one viewing plus the analytics, marketplace and agents images.

## 1. Category scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 8.2 | 6.8 | 7.8 |
| Typography | 8.6 | 6.9 | 7.6 |
| Color and contrast | 8.5 | 6.2 (dark, purple glow, low-contrast meta) | 7.9 |
| Spacing and layout | 7.6 | 7.0 | 7.9 |
| Consistency | 8.6 | 6.8 | 7.7 |
| Iconography | 8.0 | 7.0 | 8.0 |
| Clarity of state and information | 9.0 | 5.0 (no visible states) | 5.8 (color tag bars, no state words) |
| Mobile | 8.4 | not visible | not visible |
| **Overall** | **8.3** | **6.6** | **7.6** |

## 2. Per-screen scores

| Screen | Desktop | What holds it back | Phone | What holds it back |
|---|---|---|---|---|
| calendar-week | 7.6 | Week cards cut off after 3 to 4 lines. The "+1 · 11:30 ⌄" overflow looks like a select box. The cards are the only place that uses 14/20 type. | 8.2 | The 2-line summary is dense, and the dots in the day strip are tiny. |
| agenda | 8.4 | It could use more of the width at 1440. The menu is clean. | 8.5 | Long sections need a lot of scrolling. Rows are solid. |
| composer | 8.1 | The docked editor and canvas compete for attention. Settings and controls run long below the text. | 8.3 | The page is long. The send controls sit far below the text. |
| history | 8.3 | Row text clamps at 3 lines with no "more" hint. | 8.4 | Same as agenda. |
| accounts | 7.7 | Content is about 760px wide, leaving 40% of the screen empty. "Last post 2 h ago · 7 scheduled" is a dense line of meta text. | 8.4 | It reads well. Handles get their own lines. |
| settings | 7.2 | Cards are about 510px wide inside a 960px column, so half the page is blank. | 8.3 | Fine. |
| review | 7.9 | The meta line repeats the state pill. The logo is not aligned with the content column. A portrait image floats in a wide, empty card. | 8.6 | "Go to decision" plus a folding preview make it the strongest phone screen. |

## 3. Problems, ranked by impact

### Quick wins

1. **The week calendar's overflow control looks like a dropdown** (calendar-week-1440, `Calendar.tsx:703–709`). "+1 · 11:30 [logo] ⌄" is drawn as a bordered pill with a chevron, so it reads as a select box, not "show the hidden posts". DESIGN.md says a fold "looks clickable" and says what it hides. Fix: drop the chevron and the box-shadow ring. Draw it as a `text-primary` link with an underline on hover: "+1 more · 11:30" plus the logo. Keep "· 1 failed" in `text-rust-ink`.

2. **The review page says the state twice** (review-1440 and review-390, `Review.tsx:329`). "Scheduled for Thu Mar 13, 13:00 UTC, pending approval" sits right beside the Awaiting approval pill. Fix: when the state is `waiting`, write "Requested for Thu Mar 13, 13:00 UTC" and let the pill carry the state.

3. **Settings and Accounts leave about half the desktop width empty** (settings-1440 and accounts-1440). `Settings.tsx:280` caps the content at `md:max-w-[720px]`, and the cards inside are about 510px. `Accounts.tsx:462` passes `narrow` plus `md:max-w-[816px]`, which overrides the shared `page-narrow` (960px) for this page only. That is the kind of page-level override DESIGN.md rules out. Fix: remove both page-level max-widths so both pages use the 960 reading column from `page-narrow` (`styles.css:217`). Or, if 720 is the right width, change it in `page-narrow` itself so History matches.

4. **The review header is not aligned with the content** (review-1440). The J-Post logo starts about 50px left of the 980px column (`Review.tsx:334`, `lg:mx-auto lg:max-w-[980px]`). Fix: put the header in the same `mx-auto max-w-[980px]` wrapper.

5. **The sidebar email is cut off** at 120 of 137px (all desktop screens, `Sidebar.tsx`). It is the only identity shown for the signed-in person. Fix: show the display name on line one and the email in `t-meta` on line two, with `break-all` instead of `truncate`. Or widen the text slot by removing the trailing chevron gap.

6. **The "Not verified" pill uses a state style for something that is not a post state** (settings, `Settings.tsx:118`, ochre `Badge`). DESIGN.md reserves pills for states. Fix: write plain `t-meta` text "Not verified ·" followed by the "Send a verification link" action.

### Larger changes

7. **Week calendar cards cut off post text** (calendar-week-1440). Nine cards clamp text that needs 100 to 560px to show in 60 to 80px. The hour grid is about 42px per hour (`Calendar.tsx:58–63`, fitted to 07:00–18:00), so cards close together stack and clamp hard. Fix: set a minimum row height of 56px per hour (the value the code comment itself names) and let the grid scroll. Or clamp to 2 lines and show the full text in the popover, as the "+1 more" popover already does.

8. **The calendar's 14/20 type role appears only on the calendar** (`t-post`). That makes 6 type pairs on the calendar and 5 everywhere else. It is within the 7-pair budget, but week cards end up a different size from every row. Fix: once item 7 gives cards more room, try `t-task` (15/22) on cards that are 170px wide or wider, and keep `t-post` only below that.

9. **The desktop composer has two centers of attention.** The docked editor and the canvas behind it both draw the eye, and the schedule and send controls sit below the fold under the settings. Fix: make the editor dock the only raised surface (`shadow-lg`, canvas dimmed 40%). Put a sticky footer at the bottom of the dock holding "Choose a time" and Schedule. `components/compose/Composer.tsx` and `canvas/Stage.tsx` are where this lives.

10. **The review image floats in a wide card** (review-1440). A portrait image sits in a card about 980px wide with empty space on both sides. Fix: when there is one network, cap the preview at the 560px column that `COLUMNS[1]` already defines (`Review.tsx:46`) and center the decision form under it.

11. **The phone calendar summary wraps to two lines** (calendar-week-390). "14 posts · 3 published · 1 failed · 1 publishing · 1 awaiting approval · Times in UTC" packs six facts into dense meta text. Fix: on the phone, keep the failed and needs-attention counts and move "Times in UTC" into the day strip header. That is `Calendar.tsx:302–311`.

12. **Accounts rows pack several facts into one meta line.** "X · Jordan Makes · Last post 2 h ago · 7 scheduled" carries four facts in one gray line. Fix: show "7 scheduled" as a right-aligned link column on desktop, and keep "Last post…" as meta text. `components/Account.tsx`.

## 4. What J-Post already does better than the references (keep these)

- **States are a dot plus a word, and failures use rust only.** The "· 1 failed" counts appear in folds, day headers and summaries. Buffer shows state only as unlabeled colored bars, and Postiz shows none.
- **Every post shows where it goes,** with separate 20px network logos plus a handle, at every width.
- **The phone calendar becomes a grouped list** with a day strip and a fold that names what it hides ("Earlier this week · 1 failed"). Neither reference shows phone screens.
- **The client review form is a single form:** name, comment, which posts it applies to, then Approve and Request changes. Buffer's approval is two colored pills with a separate comment popover.
- **The composer never fills in a send time.** Buffer's popover preselects a slot.
- **The type scale is disciplined** (4 to 6 pairs per screen), and the Ferry palette passes contrast everywhere. Postiz's dark theme with a purple glow loses contrast on meta text.
- **The calendar's "+1 more" popover** already shows the state and the accounts for each hidden post.
