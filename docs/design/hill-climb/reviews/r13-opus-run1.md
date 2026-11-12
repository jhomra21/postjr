I've finished the review. J-Post scores 8.0 overall, Buffer 7.2 and Postiz 6.0. The biggest gaps left in J-Post are inconsistencies in how the shared parts are drawn, not missing features.

Some limits on the evidence:
- I re-checked the agenda (desktop and phone), the desktop composer and history, and the phone composer at full resolution before writing.
- The calendar, accounts, settings and review screens are scored from earlier passes over the same files.
- The references are marketing crops, so many categories are only partly visible in them.
- checks.json is clean on contrast, overflow, tap targets, overlap and essential truncation across all 19 captures. All 72 truncations are line clamps.

## 1. Scores by category

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 8.0 | 6.5 | 7.5 |
| Typography | 7.9 | 6.0 (card titles cut to "Launch Tea…") | 7.0 |
| Color and contrast | 8.4 (0 failures across 19 captures) | 6.0 (purple, pink and blue tags compete on dark) | 7.5 |
| Spacing and layout | 7.8 | 6.5 | 7.5 |
| Consistency | 7.5 | 6.5 | 7.5 |
| Iconography | 7.3 | 7.0 | 8.0 (network logos on every card) |
| Clarity of state | 8.6 | 4.0 (no scheduled, published or failed state visible) | 5.0 (colored tags only, no state words) |
| Mobile | 8.0 | not visible | not visible |
| **Overall** | **8.0** | **6.0** | **7.2** |

## 2. Scores by screen

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 7.6 | 7.4 | Cards narrower than 170px fall back to a dot and 2–3 clamped lines (13 truncations). It is hard to scan for what each card says. |
| agenda | 8.3 | 7.7 | On the phone, the row footer order changes between rows, and the Drafts fold sits between Today and Tomorrow. |
| composer | 8.0 | 7.9 | The preview header reads "X x". Character limits appear twice. The "Draft" label under "Edit draft" adds nothing. |
| history | 8.2 | 8.0 | State pills hold counts ("Published 3/3"), so pill widths vary and the right edge is ragged. |
| accounts | 8.1 | 7.9 | Solid overall. The health line is the weakest part of each row. |
| settings | 7.8 | 7.8 | The GitHub and Google rows can show "Not linked" with no action, which is a dead end. |
| review | 8.0 | 7.7 | On the phone, the version buttons, Previous/Next, "N of 3 viewed" and "Show all versions" stack into four control rows before the content. |

## 3. Problems ranked by impact

### Quick wins

1. **Phone row footers are not in a consistent order (agenda, and history on the phone).**
   - **What's wrong:** A single-account row draws the avatar and then the state on the left ("[avatar] Publishing"). A multi-account row puts the state on the left and the stack on the right ("Scheduled … [stack] +1 ⌄"). The eye has to look in a different place for the state on every row, which breaks the PostEntry anatomy rule.
   - **Fix:** Use one footer layout in PostEntry, with the state badge first and left-aligned and the account stack after it with `ml-auto`, whatever the account count.
   - **Where:** The footer slot of `PostEntry`, as used by `pages/Agenda.tsx`.
2. **The composer preview header reads "X x" (composer, desktop).**
   - **What's wrong:** The X logo is followed by a lowercase "x", which looks like a close button on the preview card.
   - **Fix:** For X, draw the logo alone with `aria-label="X"`, or write the label as "X (Twitter)" in `t-meta` before the logo.
   - **Where:** Most likely `components/previews/Preview.tsx`.
3. **State pills carry counts (history, agenda menu).**
   - **What's wrong:** "Published 2/2" and "Published 3/3" go against the rule that pills are for states only, and pill widths vary from 80 to 116px.
   - **Fix:** The pill says "Published". When a post went out only partly, say so in the meta line, for example "2 of 3 published · 1 failed", with the failure first.
   - **Where:** `PostChip`.
4. **Two nearly identical type pairs appear on the same screen (agenda, history).**
   - **What's wrong:** `t-task` is 15/21 and `t-body` is 15/22. checks.json shows both on the agenda (36 and 5 elements) and on history. The 1px leading difference is invisible but doubles the pair count, and calendar-more-open already sits at the cap of 7 pairs.
   - **Fix:** Set `t-task` to 15/22 (keeping weight 500).
   - **Where:** `styles.css:161`.
5. **Settings rows end in "Not linked" with nothing to do.**
   - **What's wrong:** When a provider is not offered, the row says "Not linked" and has no button. The person reads it as a broken feature.
   - **Fix:** Skip the row when `!props.offered[id]`, or say "Not available on this server" in muted text.
   - **Where:** `pages/Settings.tsx:218-224`.
6. **The composer subtitle "Draft" repeats the title "Edit draft".**
   - **What's wrong:** The line wastes the most valuable meta slot on the page.
   - **Fix:** Replace it with "Saved 09:13", using the same `savedLabel` helper as the drafts rail.
   - **Where:** `components/DraftsRail.tsx:57` has the helper.
7. **The account name appears twice in the sidebar (all desktop screens).**
   - **What's wrong:** "Jordan Ellis" is under the logo and again in the user block at the bottom.
   - **Fix:** At the top, show the workspace only ("Personal workspace").
   - **Where:** `components/Sidebar.tsx`.

### Larger changes

8. **Calendar week cards say too little at 1440px (calendar-week).**
   - **What's wrong:** Cards are about 131px wide. They clamp to 2–3 lines and drop the state word. Every one of the 13 truncations on this screen is a card title, and the day's Publishing post is hard to find.
   - **Fix:** Let a day column grow to at least 170px by narrowing the hour gutter and the sidebar, collapsing the sidebar below 1500px. That brings back the state word and the thumbnail on every card instead of trading them away.
   - **Where:** The 170px threshold lives in `ui/badge.tsx:37`, `PostThumb.tsx:6` and `pages/Calendar.tsx:403`.
9. **The Drafts fold interrupts the phone timeline (agenda, phone).**
   - **What's wrong:** "Drafts · 4" sits between Today and Tomorrow, so the chronological list breaks in the middle.
   - **Fix:** Move Drafts to a control on the title row ("Drafts 4"), the same pattern the composer already uses. DESIGN.md asks for this.
   - **Where:** `pages/Agenda.tsx:287`.
10. **Character limits appear twice (composer).**
    - **What's wrong:** The editor footer lists four networks ("X 150 left · Bluesky 170 left · …") and the preview header repeats "X limit · 150 left".
    - **Fix:** Keep the footer, which is per network and complete, and drop the line from the preview header. On the phone, keep the single line that shows the tightest limit.
11. **The phone review page has four rows of controls before the content (review, phone).**
    - **What's wrong:** The version buttons, Previous/Next with "N of 3 viewed", and "Show all versions" push the post below the fold.
    - **Fix:** Put the version buttons on one row as a segmented control. Move "N of 3 viewed" into that row's label, for example "Versions · 1 of 3 viewed". Drop Previous and Next, because the segments already do that job.
    - **Where:** `pages/Review.tsx:321-339`.
12. **The "+1 ⌄" next to account stacks looks like a dropdown (agenda and history, desktop).**
    - **What's wrong:** A 12px chevron after "+1" reads as "choose an account". In fact it expands the per-account states.
    - **Fix:** Use "+1 · states" or make the whole stack the button with a hover outline. If one copy failed, say so in the fold text, for example "+1 · 1 failed".

## 4. What J-Post already does better (keep these)

- **The Needs attention block.** It shows the network's reason in full ("Instagram rejected the image: aspect ratio must be between 4:5 and 1.91:1"), groups identical failures under one header, and has one solid "Fix image" with the rest outlined. Neither reference shows any failure state.
- **Every state is a dot plus a word**, and Publishing is the one solid pill. Postiz and Buffer use only colored tags.
- **Account marks are network-specific everywhere.** Logos on small stacks and network badges on photos show where a post goes. Buffer's logo dots are the only comparable treatment.
- **"Times in UTC" is shown on the page**, and the composer refuses to fill in a send time on its own.
- **Limits are in plain words** ("X 150 left"), one per network.
- **The measured checks are clean:** zero contrast, overflow, tap-target and overlap failures across 19 captures, with 44px targets on the phone and New post in the top bar.
- **History's "Deliveries by account" panel and the filter counts** ("Failed 2") answer "what went wrong where" without opening any posts.
- **A calm palette with one hue.** Sea blue is used only for action and rust only for failure. That restraint is what makes failures stand out.
