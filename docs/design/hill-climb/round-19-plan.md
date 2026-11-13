# Round 19 plan

Round 18 averages: Sol J-Post 8.35, Buffer 8.55 (−0.2); Opus J-Post 7.95, Buffer 7.45 (+0.5, goal met with Opus for the first time; run 2 alone gave 8.3 vs 7.6). Goal: ≥ Buffer + 0.5 with each reviewer and every screen > 8.0 from both. Reviews: reviews/r18-{sol,opus}-run{1,2}.md.

Still under 8.0 from someone: desktop calendar (7.3–7.9, all four), desktop Settings/Accounts (Opus 7.2–7.7: half-empty width), phone Agenda (Sol 7.8), phone History (Sol 7.9, Opus 7.6), composer (Opus r1 7.0/7.6), review desktop (Opus 7.9/8.0).

Every fix goes in the shared part that draws it (DESIGN.md principle). Sections touch separate files.

## A. Calendar (Calendar.tsx, Facts.tsx, Badge small, Sidebar next-departure excerpt)
1. Week grid hours: start one hour before the week's first post and end one hour after its last (clamped to 00–24), hour height at least 52–56px, the grid scrolls inside when that does not fit. Cards clamp less; "+N" folds appear less.
2. The overflow fold is a link, not a box: no border/ring, no chevron; "+1 more · 11:30" plus the logo in text-primary, underline on hover, 24px+ target; "· 1 failed" in rust ink first when a failure hides there.
3. Narrow cards (<170px) Scheduled vs Published: a visible second signal beyond colour: Published shows a 12px check in place of the dot; Scheduled keeps the open dot; dot 8px. Do it in Badge's small form so month cells match. Word stays for screen readers.
4. Summary facts: a failure comes first ("1 failed · 14 posts · …") with the failed dot+word treatment; on a phone "Times in UTC" sits directly under the summary, before the day strip (it was after the list).
5. Clamped/excerpted text never ends in ".…" or "....": trim trailing punctuation before adding the ellipsis in excerpt() (shared), so the sidebar next-post card and others read cleanly.

## B. Page widths and Settings (PageHeader.tsx/PageBody, styles.css page-narrow, Accounts.tsx, Settings.tsx, Sidebar.tsx user block)
1. One reading width: PageHeader takes the same width as the PageBody under it, so header actions ("Add account", List/Board) end at the cards' right edge. Remove page-only max-width overrides (Accounts md:max-w-[816px], Settings md:max-w-[720px]); set the narrow width once in page-narrow (choose one value that fits Accounts, Settings and History; about 760–800px) and make the Settings tab list span the same width as its cards.
2. Settings copy: "Password set" (not "On"); "Not verified" becomes plain t-meta text before its action, not a pill (pills are for states).
3. Name gets an "Edit" row action like the sign-in rows. Better Auth has an update-user endpoint; if it is mounted in this app, use it (inline field + Save/Cancel). If the API cannot rename, say so and skip — do not add a new server route without reporting.
4. Accounts rows: needs-attention facts (failed this week, reconnect) lead the meta line, with the failed dot+word treatment; "Last post…" stays after.
5. Sidebar user block: the email is never cut off (name on line one, email on line two in t-meta, wrapping with break-all if it must).

## C. Review (Review.tsx, PreviewMedia.tsx)
1. Header: the logo row sits in the same centred column as the content.
2. While awaiting approval the badge carries the state: the line reads "Requested for Thu Mar 13, 13:00 UTC" (no ", pending approval").
3. One network/version: the preview card is no wider than its 560px column; a portrait image does not float in a wide card.
4. Phone: under the preview, a 44px "Comments and decision ↓" link before the thread; preview media capped at about 320px high on phones, scaled whole (object-contain, never cropped), "View full image" kept.

## D. Rows on phones (Agenda.tsx attention, styles.css row footer, PublicationItem.tsx)
1. Phone Needs attention: each group shows its full reason and its first failed post expanded; further posts in the group sit behind one 44px disclosure "1 more failed post" (count stays in the heading). Desktop unchanged.
2. Phone row footer is one line when it fits; when the state and the account set cannot share a line, use an intentional two-column footer (state left, account block left-aligned on the right, handle may take its own line inside that block), 8px column gap, 4px row gap. Never a lone right-aligned account line under the state. Handles never cut.

## E. Composer (Stage.tsx, MediaStrip.tsx, MediaRow.tsx, AccountPicker.tsx)
1. Canvas dots: a dedicated low-contrast token (about 25–30% of today's dot strength).
2. The stage's media items read as related: a quiet label "Media library · drag onto the post" over them, placed beside the editor where space allows rather than far below it.
3. Zoom control quieter: ghost buttons in t-micro, no bordered pill as the most visible thing top right.
4. Attachment tile: a labelled "View image" action (44px target) opening a large view with the image's size and alt-text status; dragging keeps its gesture.
5. Phone: "To" and the add control share one header line, chips wrap below at full width.

## Checks for every builder
bun run typecheck; bun run lint; capture with HILL_LABEL=round-19-<letter> at its own E2E_PORT_SHIFT; open the 1440 and 390 screenshots of every screen touched; run the specs for the touched screens and every spec naming a label you changed; rerun failures alone before calling them real.
