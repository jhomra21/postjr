# J-Post final design fixes (after round 20)

Plan by Fable 5.2 (one consultation, 2026-11-13). Owner approved all three open decisions on 2026-11-13: review bar labels "Approve…" / "Request changes…"; phone row footer state + time then accounts; compact week cards drop the handle under 112px.

Four builder sections, one file set each. All fixes go in the shared part that draws the problem. The numbers below come from reading the source and the 1440/390 screenshots; nothing has been built or run.

## Decisions

### Desktop calendar: compact adaptive cards, no new lanes

The folds come from the 112px minimum card. At 56px per hour, any two posts closer than two hours collide, and a 17:00 card does not fit above the frame's bottom edge. Three of the five "+1 more" links are collisions (Wed 08:00/09:55, Thu 07:30/09:00, Fri 10:30/11:15). The other two (Wed 17:00, Sun 16:45) are bottom-edge folds.

- **Take from both reviewers:** a 72px minimum card, and never more than two title lines (max 112px). Sol's "100–112px" alone would change nothing, because 112px is already the collision threshold.
- **Reject Opus's side-by-side lanes at 1440.** Columns there are about 158px, so two lanes would be about 73px each. Round 20 set `SIDE_MIN_WIDTH = 120` because cards that narrow were unreadable. `SIDE_MAX` and `SIDE_MIN_WIDTH` stay; lanes still appear on columns of 252px or more.
- **Take Opus's "never hide what matters" in two cheap forms:** the fold link names publishing and awaiting-approval posts as it already names failures (Sol's fix), and the one card a stack draws is its most urgent post.

Expected result on the fixture week: five "+1 more" links become one (Fri 11:15), and the Publishing post is a visible card.

### Phone review bar: keep the owner's two buttons, fix the promise

- **Reject Sol's single "Review and respond" button.** It undoes the owner's two-button decision.
- **Reject Opus's direct submit.** It breaks "neither submits" and would skip the "versions not opened" confirmation.
- **Take Opus's ellipsis labels and Sol's "preserve the intent".** The buttons read "Approve…" and "Request changes…", which DESIGN.md's copy rule already requires for a button that opens a step asking for more. Each focuses the field its decision needs next. The bar hides while the real form is on screen, so it never sits beside the real buttons.

The label change differs from the owner's quoted labels, so it is flagged at the end.

### Phone rows: Opus's order, in the shared anatomy

Sol wants one footer line by dropping the handle. Opus wants state and time on one line, then logos and handle. I chose Opus's: the handle is what tells two accounts apart, and the result is two lines whatever the handle's length.

### Composer footer: one row, not Sol's two

"Ask a client to approve…" moves up into the Delivery details row, which has about 250px free. The footer then fits one row: Save draft at the left, time and Schedule at the right.

## Section A: Calendar

Files: `apps/web/src/pages/Calendar.tsx`, `e2e/specs/calendar.spec.ts`.

1. **Card sizes.** A week card has three sizes, chosen from the room before the next stack (or the grid's end), minus a 4px gap and minus `LANE` when the stack has a fold link:
   - under 92px: time and state, logos only (`AccountSet logosOnly`), one title line. 72px tall.
   - 92px to under 112px: the same with two title lines. 92px tall.
   - 112px or more: today's card (`AccountSet stacked` with the handle line, two title lines). 112px tall.
   
   Remove the 3-line and 4-line clamps and reduce `titleLines` to this choice. A card in a review state adds `WRAPPED_STATE` (24px) to each size, as today.
2. **Collision threshold.** In `stackBlocks`, a post joins the previous stack only when its top is less than that stack's minimum height plus 4px below it (72px, or 96px for a review state). Replace the fixed `BLOCK_HEIGHT` and `STACK_HEIGHT` test. `foldBelow` and `blockY` use the same minimum instead of `BLOCK_HEIGHT`.
3. **Fit the week.** `hourRange` ends at the last post plus that post's minimum card height, not `STACK_HEIGHT`. Lower `ROW_MIN` from 56 to 52. By my arithmetic the fixture week then draws 06:00–19:00 at 53px per hour with no scrolling; confirm this in the screenshot.
4. **Fold link names consequential states.** In `MoreOnDay`, after "+N more" list each non-zero count in this order: "· 1 failed" (rust, as now), "· 1 publishing" (`text-foreground font-medium`), "· 1 awaiting approval" (same). Show the time and logo only when none apply. Mirror this in the `aria-label`.
5. **Draw the most urgent card.** When a stack folds, order its blocks failed, then publishing (`claimed`, `publishing`, `processing`), then in review, then the rest by time. The card stays at the stack's top and shows its own time. Use `Math.abs` in the `SIDE_MS` comparison so the side-by-side rule still holds.
6. **Phone summary: three lines to two.** In `facts()` on a phone, line 1 is `<Facts facts={[posts]} zone />` ("14 posts · Times in UTC") and line 2 is the states. Delete the `<p data-testid="zone">` in `DayList`.
7. **Phone card dead space.** On the phone card's title link, drop `[@media(pointer:coarse)]:min-h-11` and add `after:absolute after:inset-0` so the whole card is the tap target, as `PostEntry` does. `PostActions` already sits above it at `z-10`.

**Done means:**
- `calendar-week-1440`: at most one "+N more" link; the 09:55 Publishing post is a card; no card taller than 112px (136px in review); the 17:00 and 16:45 posts are cards; no card overlaps another.
- `calendar-week-390`: the day strip starts about 30px higher; the 09:55 card has no blank line; `checks.json` still reports 0 small tap targets.

## Section B: Shared rows

Files: `apps/web/src/styles.css` (row anatomy only), `apps/web/src/components/SettingsCard.tsx`, `apps/web/src/pages/Agenda.tsx`.

1. **Phone row footer is two lines.** In `styles.css`, inside `@container (width < 36rem)`, for a `foot` that has a non-empty `meta` and a non-empty `cluster`: set `cluster` to `display: contents`, order `state` 1, `meta` 2, and `accounts`/`toggle` 3 with `flex-basis: 100%`. This gives "Published  Mar 12, 08:00", then logos and handle on one line. Rows without `meta` (Agenda's upcoming rows) and rows 36rem or wider do not change. Update the anatomy comment above the block.
2. **One phone layout for setting rows.** In `SettingRow`, remove the `inline()` phone variant (label beside value). Every phone row is label, then value under it at 4px, with the action at the right when there is one. Update the doc comment.
3. **"Failed" is a Badge in Needs attention.** In `AttentionMeta`, replace the grey "· Failed" / "· Unconfirmed" text with `<Badge variant={STATE_BADGES[state]}>{STATE_LABELS[state]}</Badge>`, then the time in `t-meta`. Keep `data-essential`.

**Done means:**
- `history-390`: every row's footer is state and date on one line, then the accounts on the next; no date alone on a line; the third row starts higher than in round 20.
- `settings-390`: Email reads label, address, "Not verified" and its button, top to bottom, at the same left edge as Name.
- `agenda-1440` and `agenda-390`: each attention row shows a rust "Failed" badge.
- `history-1440` and `agenda-1440` row layout is unchanged otherwise.

## Section C: Composer

Files: `apps/web/src/components/compose/Composer.tsx`, `compose/MediaRow.tsx`, `canvas/CanvasNote.tsx`, `pages/Compose.tsx`, `compose/canvas-items.ts` or `canvas/Stage.tsx`, `e2e/specs/compose-layout.spec.ts`.

1. **One-row desktop footer.** Move the "Ask a client to approve…" ghost button (keep `data-testid="review-open"`) out of `schedule-footer` to the right end of the Delivery details row (`ml-auto`), desktop only. The footer is then Save draft and the save state at the left, the time, zone and Schedule at the right.
2. **Phone: time after the words.** Move the `whenField({})` row from the top of the phone layout to directly above the "Preview N versions" disclosure. The "Preview N versions" link keeps its place at the top on its own 44px line. Fix the send bar comment, which says "the time is the field under To".
3. **Alt text is a link with a dot.** In `MediaRow`, draw "Alt text" like "View image" (`text-primary`, no tinted chip), preceded by a 6px dot: `bg-primary` when written, `bg-ochre` when missing, `bg-destructive` with the label "Alt failed" when it failed. Keep the 44px phone targets and the `aria-label`.
4. **Notes readable at any zoom.** In `CanvasNote`, set `zoom: 1 / Math.min(1, props.zoom())` on the header and the textarea, so their text renders at 13/18 on screen when the canvas is zoomed out. The card's box keeps scaling.
5. **Library label.** In `Compose.tsx`, the label becomes "Media library" in `t-head` followed by "drag onto the post" in `t-meta`, still counter-scaled.
6. **Library no larger than the post's image.** New library photos open 160 world px tall (96px on screen at the 60% first view, the size of the attachment tile) instead of 240. Find the size passed to `placedMedia` and the comment at `Stage.tsx:11`, and update the hill-climb fixture's canvas items to match. Stored drafts keep their sizes.

**Done means:**
- `composer-1440`: the footer is one row; the note's text is readable at 60%; library photos are 96px tall on screen; "Alt text" and "View image" look alike apart from the dot.
- `composer-390`: the order is title, "Preview 4 versions", To, words, media, counter, Delivery details, When, Preview disclosure, send bar.

## Section D: Review

Files: `apps/web/src/pages/Review.tsx`, `e2e/specs/review.spec.ts`.

1. **Labels.** The bar's buttons read "Approve…" and "Request changes…".
2. **Each button keeps its intent.** `toDecision(intent)` scrolls `#decision` into view, then focuses:
   - `#review-name` when the name is empty;
   - otherwise the form's Approve button for "Approve…" (give it `id="review-approve"`);
   - otherwise `#review-comment` for "Request changes…".
   
   Neither submits.
3. **The bar hides while the form is on screen.** Use an `IntersectionObserver` on the decision form, disconnected in `onCleanup`. Keep the content's bottom padding.

**Done means:**
- `review-390`: the bar shows "Approve…" and "Request changes…".
- `review-390-full` or a new capture scrolled to the form shows the form's two buttons and no bar.
- `review.spec.ts` asserts the focus target for each button and that no decision is sent.

## Checks for every builder

- Run `bun run typecheck`, `bun run lint` and `bun run e2e`.
- Capture with `HILL_LABEL=final-<letter>` at its own `E2E_PORT_SHIFT`.
- Open the 1440 and 390 screenshots of every screen touched and look for overlaps.
- Confirm `checks.json` still reports 0 contrast failures, 0 overflow, 0 small targets and at most 7 type pairs per screen.

## DESIGN.md edits (parent applies after the builders, so sections stay file-separate)

- **Row anatomy bullet:** add "On a row narrower than 36rem the footer is two lines: the state and the time, then the accounts with the handle."
- **Compact account summary bullet:** add "A week card with less than 112px before the next post shows the logos alone and one line of the post."
- **Fold bullet:** extend the examples with "+1 more · 1 publishing".
- Each gets a dated comment line.

## Left out, and why

- **History tab counts (posts versus deliveries, "Cancelled 0").** The header already says "18 deliveries from 10 posts", and desktop History scores 8.2 and 8.5.
- **Sidebar "Next scheduled post" while something is publishing.** Opus only; it needs a data question answered (whether `getUpcoming` returns publishing copies) for a small gain.
- **Agenda phone time above each row** (Opus 8.0, Sol 8.1). Moving `lead` into the footer changes the row anatomy for every Agenda row. This is the one screen that may stay at 8.0.
- **Solid versus outline "Fix image" for repeats** (Sol). The second button is already outline; Opus lists this as a strength.
- **Accounts: phone scheduled links and connection help** (Sol). Accounts scores 8.1 to 8.7, and progressive disclosure in `AddAccount` is a feature-sized change.
- **Settings desktop empty area at the right** (Opus 8.0). The left-rail layout is this round's owner decision.
- **Review desktop preview-appearance controls** (Sol 8.8). Already the top-scoring screen.
- **Staggered side-by-side lanes for wide screens.** No screenshot shows the case.

## Needs an owner decision before building

1. **Review bar labels.** "Approve…" / "Request changes…" replace the decided "Approve post" / "Request changes". Behaviour stays as decided. If the answer is no, build D2 and D3 only.
2. **Phone row footer order.** State and time first, accounts on the second line. This reorders the "state, accounts, then time" wording decided this round, on phones only. If the answer is no, the fallback is Sol's version: logos and "+N" without the handle, all on one line.
3. **Compact week cards drop the handle** when less than 112px is free; logos stay. If the answer is no, the minimum card is 90px and Thu 07:30/09:00 folds again.
