# Round 20 plan (final design round)

Round 19 averages: Sol J-Post 8.3, Buffer 8.55 (−0.25); Opus J-Post 7.7, Buffer 7.7 (0). Reviews: reviews/r19-{sol,opus}-run{1,2}.md.
After this round: one Opus and one Sol review, one Fable consultation on them, the final fixes, then UI work pauses for feature gaps and performance.

Owner decisions (2026-11-13):
- Agenda/History rows: state, accounts and time sit together under the post text, left-aligned; only the menu and the expand chevron stay at the right.
- Accounts on desktop: two columns (connected accounts left; Groups and "Add an account" right). Settings: section tabs become a left rail on desktop.
- Secondary text (times, handles, help) moves from the blue-tinted grey to a neutral slate, so links and actions stand out in blue.
- Phone review page: a sticky bottom bar with "Approve post" and "Request changes"; each scrolls to the one decision form and focuses the name field; neither submits.

Every fix goes in the shared part that draws it (DESIGN.md principle). Update DESIGN.md where a decision changes a written rule, with a dated comment line quoting the decision. Sections touch separate files.

## A. Rows (styles.css row anatomy, PublicationItem.tsx, Account.tsx chips/AccountSet, DESIGN.md row rule)
1. Owner decision: the row footer is one cluster under the words: state, 12px gap, AccountSet, then the time where the row shows one; left-aligned at every width. Only the menu and expand chevron sit at the right. Words cap at about 72ch. Remove the wide/narrow track switch if the cluster makes it unnecessary; rows with and without a thumbnail keep the same left edge and similar height.
2. On a phone the state never sits alone on a line (r19, three reviews): when state + set do not fit one line, the set shrinks first (logos + "+N", the handle moves to its own line inside the set block, never cut), so the state shares a line with the logos.
3. History mixed-result posts: one parent summary ("2 published · 1 failed"), failed copies first and open, successful copies behind one "2 published copies" control; the words and media appear once.
4. Recipient chips in the composer use network logo + handle at every width (no photos), matching DESIGN's compact-summary rule (Account.tsx chip used by AccountPicker).
5. DESIGN.md: rewrite the row-anatomy bullet to describe the cluster; dated comment with the owner decision.

## B. Page layouts, Settings, colour, sidebar (PageBody/PageHeader, styles.css tokens, Accounts.tsx, Settings.tsx, SettingsCard.tsx, Sidebar.tsx)
1. Owner decision: Accounts at ≥1200px is two columns: connected accounts left (minmax(520px,1fr)), Groups and "Add an account" in a ~360px right column. Below that, one column as today. Group cards: name on a full-width line, "Manage group" in the card footer.
2. Owner decision: Settings at desktop widths shows its sections as a left rail (same ?section= URLs), the section body beside it. Phone keeps today's selector.
3. Owner decision: --muted-foreground (and anything meant as metadata) becomes a neutral slate (start near #62666A); verify 4.5:1 on background, card and muted surfaces in checks.json; links, active controls and the Scheduled tint stay sea blue. Update the palette note in DESIGN.md/web-redesign.md.
4. SettingRow on phones: label and value stacked on the left (4px), the 44px action on the right at the same height; only rows with longer help (email verification) take an extra line.
5. "Not verified": dot + word in plain text (ochre dot, not rust, not a pill), then its action.
6. Accounts row links ("7 scheduled", failures) are visibly links: underlined with 3px offset; failure link reads "View 2 failed posts".
7. Sidebar head and foot: the workspace label fits one line ("Personal" or move the collapse button); the email is one line, truncated, full address in title (not essential text).

## C. Calendar (Calendar.tsx, Facts.tsx)
1. Desktop cards at least 140px wide show the first handle on its own line under the logos (drop logosOnly there).
2. Side-by-side cards need at least 120px each; otherwise one card at full column width and the rest in the existing "+N more" link (failures named first).
3. The grid never cuts a card at the bottom edge: open the visible range so the latest post plus its card height fits, or add an "N later" fold at the bottom of the column that names failures.
4. Summary: "1 failed" and "1 awaiting approval" strong (failed keeps its dot+word), the rest folded into "14 posts this week"; "Times in UTC" beside the hour gutter on desktop; on a phone two intentional lines (counts, then states).
5. Day headings: weekday and date on one line with 8px between, the post count under them, equal header heights.

## D. Composer (Compose.tsx, MediaStrip.tsx/canvas items, Stage.tsx, MediaRow.tsx, Composer.tsx)
1. The media library sits 24px under the editor card, items on one baseline at one readable height (about 120–144px tall thumbnails, notes about 200px wide), 16px gaps; fewer items visible is fine, the zoom shows the rest.
2. Zoom control: t-control (not t-micro), a bordered group labelled "Canvas zoom" (visible or aria plus tooltip), next to the canvas it zooms.
3. Editor and Previews tops align exactly.
4. Attachment tile: "Alt text" and "View image" in a small utility row under the thumbnail (44px phone targets); remove stays top-right.
5. "Ask a client to approve…" becomes a ghost button in the footer beside Save draft.
6. Phone: a "Preview N versions" link near the top (beside the When row) that jumps to the previews.

## E. Review and Agenda attention (Review.tsx, Agenda.tsx)
1. Owner decision: phone review page sticky bottom bar (56px, safe-area aware): "Approve post" (primary) and "Request changes" (outline); each scrolls to the decision form and focuses the name field; neither submits. Content gets bottom padding so nothing hides under the bar. The existing "Comments and decision ↓" link can go if the bar replaces it.
2. Network tabs: every tab has logo + name ("X" too, on both widths); remove the duplicate network logo in the preview card corner; helper copy "Preview on each network".
3. Agenda Needs attention (both widths): group heading in words ("2 Instagram posts need an image fix"), the full reason as plain text (no tinted box), each post one compact excerpt + its fix button; Retry moves into each row's menu. On a phone the attention block plus at least one upcoming post fits the first 844px screen.

## Checks for every builder
bun run typecheck; bun run lint; capture with HILL_LABEL=round-20-<letter> at its own E2E_PORT_SHIFT; open the 1440 and 390 screenshots of EVERY screen touched (open states too) and say what each shows; run the specs for the touched screens and every spec naming a label you changed; rerun failures alone before calling them real.
