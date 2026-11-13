# Round 17 plan

Round 16 averages: Sol J-Post 8.3, Buffer 8.45 (−0.15); Opus J-Post 7.85, Buffer 7.6 (+0.25). Goal: ≥ Buffer + 0.5 with each reviewer and every screen > 8.0 from both. Reviews: reviews/r16-{sol,opus}-run{1,2}.md.

Owner decisions (2026-11-12, after round 16):
- Widen calendar columns by narrowing the sidebar everywhere, 256px to 220px.
- Compact multi-account summaries in rows use separate 20px network logos, not overlapping photos.
- Composer keeps the canvas: quieter tiles, the title not in a card, a wider editor.
- Review page: two columns from 1024px; preview left, comments and the decision form in a sticky panel right; no "Go to decision" there.

Every fix goes in the shared part that draws it (DESIGN.md principle). Each section is one builder; sections touch separate files.

## A. Sidebar and calendar (Sidebar.tsx, Calendar.tsx, Facts, badge.tsx)
1. Sidebar width 220px at every desktop width (the shell's sidebar track and anything sized from it).
2. Sidebar "Next scheduled post": the post text gets two lines (line-clamp-2, not truncate); the time and network marks keep their own line; drop the J-Post logo icon so the words get the width. (All four reviews.)
3. Calendar week: a state pill never wraps inside itself (whitespace-nowrap in the shared Badge). On a card narrower than 170px the state goes on its own line above the network marks; Awaiting approval keeps its word (DESIGN rule).
4. Overflow under a column ("+1 · 11:30 Threads"): one line, full column width, at least 24px tall, inside the column, with the card hover style so it reads as a control; failures first as DESIGN says.
5. The week grid never cuts off a card: the visible hours reach the latest post of the week (the 16:45 Sunday card was clipped at 18:00 in the 1440x900 capture). Keep the 07:00 start fitting; scroll inside the grid if needed rather than clipping.
6. Facts line (calendar summary, phone and desktop): wraps only between whole items (each fact whitespace-nowrap with its separator joined to the item after it), in the shared Facts component.

## B. Rows: one account set, one form (Account.tsx, PublicationItem.tsx, History.tsx, styles.css row tracks, DESIGN.md)
1. A row's recipients are one control: 20px network logos side by side with a 4px gap (no overlap, no photos), then the first handle and "+N" for the rest, as one toggle. No "+1" on the logos and a second "+2" in text: one count for one set. A one-account row uses the same form (logo then handle), so every row's accounts column starts and ends alike and the state column lines up. Photos stay in account-management rows (Accounts page, Settings).
2. Update DESIGN.md's account-stack rule to say compact summaries in rows draw network logos at 20px with a gap, photos only where an account is the subject (24px and up with a 12px badge). Dated 2026-11-12 comment line: owner chose logos in compact row summaries.
3. Agenda/History wide row tracks: give the words more width. Accounts track flexible (about minmax(144px,176px)), state track sized to its longest word, and switch to the stacked anatomy when the words track would fall below about 360px. Words clamp at 3 lines on wide rows.
4. History "Deliveries by account": the failure count never starts a line with "·". Put "2 failed" under the handle (aligned with the handle's left edge), rust ink, still a link to that account's failures.
5. History expanded mixed-result posts: one parent summary ("1 failed · 2 of 3 published"), the failed account first; do not repeat the state at three levels.

## C. Composer and copy (Compose.tsx, Composer.tsx, Counter.tsx, AccountPicker.tsx, Stage.tsx)
1. Counter copy: "X limit · 150 left" (DESIGN copy rule); fix the comment too.
2. "Saved …" label uses the app clock (the same now DraftsRail gets), not new Date().
3. Phone recipients: "To" on its own label line, chips use the full editor width and size to their content so four accounts take two lines; keep full handles (wrap inside a chip only if a handle is longer than the line), the +N collapse past 6 stays.
4. Picker trigger copy: "Choose accounts" when none chosen, "Add recipient" after. "Connect" stays for authorization.
5. Phone account picker: a persistent 44px "Done · N selected" footer outside the scrolling list; tap outside still closes.
6. When X is selected, the estimated X cost shows in the Delivery details summary line ("Estimated X cost: 2¢ per post", the real computed amount) without opening it.
7. Desktop canvas: the title, wave and saved line sit on the page background without a card; canvas tiles are quieter than post media (no heavy card shadow, smaller default scale or lighter frame, owner: "quieter tiles"); the docked editor is wider, about 640–680px at 1440, previews column stays. Fit keeps every item visible and readable at 1440x900 (report the zoom).

## D. Review and Settings (Review.tsx, SettingsCard.tsx)
1. Review at 1024px and up: two columns. Left the preview (about 560px); right a sticky panel (about 380px) with the comment thread then the decision form (name, comment, the two buttons), every field the panel width. No "Go to decision" at these widths; on a phone it becomes a text link with a 44px hit area.
2. Network switch for a shared version: a segmented control with logo and name, the selected one clearly marked (solid primary or a 2px bottom border); one line on a phone (names visually hidden, kept for screen readers), labelled "Preview appearance" so it does not read as a separate approval.
3. Approve button names its scope: "Approve post" with "Applies to X, Bluesky and Instagram" just above the actions for one shared version; keep "Approve all N versions" where versions differ.
4. Settings compact rows (Name, Email, sign-in methods): label column 160px with a 24px gap; wider layout stays for rows with explanations. Profile name has its row action like the sign-in rows if one is missing.

## Checks for every builder
bun run typecheck; bun run lint; capture with HILL_LABEL=round-17-<letter> at its own E2E_PORT_SHIFT; open the 1440 and 390 screenshots of every screen touched; run the specs for the touched screens and rerun failures alone before calling them real.
