# Round 16: one name per state, one column grid per list, nothing drawn past an edge

Round 15: Sol 8.3 and 8.4 (Buffer 8.6, 8.5); Opus 7.7 and 8.0 (Buffer 7.4, 7.7). Opus is +0.3 on average, Sol −0.2. Goal: J-Post at least 0.5 above Buffer with each reviewer, and every screen above 8.0 from both. The owner's rule: fix exactly what Opus flags, in the shared part that draws it (DESIGN.md, first principle). Sources: reviews/r15-opus-run1.md, r15-opus-run2.md, and where Sol agrees, r15-sol-run1.md and r15-sol-run2.md.

Lowest screens: calendar desktop (Opus 7.3, 7.6; Sol 7.6, 7.7), history desktop (Opus 7.6, 7.5), composer phone (Opus 7.4, 7.9; Sol 7.7, 7.9), review phone (7.6, 7.7), agenda (7.6–7.9), settings phone (Opus 7.5 in run 2).

## A. Calendar, the review state's name, the review page (one builder)
Root causes: the review state's words are spread across four files; the week grid draws stacks it also counts as hidden; the review page renders every copy at full size.
1. One name for the review state, kept in `format.ts` only: "Awaiting approval" (and "Changes requested"), on calendar cards, agenda rows, the review page and the calendar facts ("1 awaiting approval"). No short form; a narrow card wraps the state to two lines rather than shortening it. (Opus 1 and 2, Sol 2 item 4)
2. The week grid never draws a stack that `later()` counts as hidden, and every hidden post is announced by one pattern: a link directly under the last visible card in its day column ("+1 · 17:00 Mastodon", failures first). The footer row under the grid goes. (Opus 1 #8, Opus 2 #2 and #3)
3. Published cards look past: transparent fill, the moss left edge 3px, muted text; Scheduled keeps its sea tint. (Opus 1 #3)
4. Calendar facts line on a phone: a "·" separator wraps with the item after it (the `dot-list` utility), so no fact sits alone. (Opus 2 #6)
5. Phone calendar day groups: a day is a heading plus divided rows, not a card holding bordered cards; each row keeps its state edge. (Opus 2 #12)
6. Review page: when copies share the same words, one preview with a network switcher ("3 networks"); different copies keep their own previews, collapsed after the first on a phone. A "Go to decision" 44px outlined button under the page header. Preview images capped at 200px tall on desktop. (Opus 1 #11, Opus 2 #11, Sol 2 #6)

## B. List rows share one column grid (one builder)
Root cause: each `entry-grid` row is its own grid with `auto` tracks, so columns move row to row; a one-account row names its account in a different place from a many-account row.
1. The list (Agenda, History, the calendar "+N more" list) gives every row the same tracks: thumbnail 56px (0 when no row in the list has media), words `minmax(0,1fr)`, accounts fixed, state fixed, menu 32px. Use `subgrid` from the list, or one shared template both rows and list use. In `styles.css` (`entry-grid`) and `PostEntry`, not per page. (Opus 1 #9, Opus 2 #8)
2. The accounts track always names where the post goes: one account shows its mark and handle (static), several show the existing toggle ("jordan.makes +2 ⌄"). `meta` keeps date and repeat only. In `PublicationItem.tsx`. (Opus 1 #2, Opus 2 #4)
3. History "Deliveries by account": an account's count says its failures ("2 · 2 failed" in rust) and links to the Failed tab filtered to that account. (Opus 2 #5)
4. Within one post, copies that failed with the same reason are grouped: affected accounts together, the reason once, one "Fix image", then "Retry failed accounts". Different reasons stay separate. (Sol both runs #2)

## C. Sidebar, Settings rows, the composer (one builder)
Root causes: the sidebar card repeats the agenda; `SettingRow` forces every phone action to full width; the phone composer stacks controls above the words; copy breaks the plain-label rule.
1. Sidebar "Next scheduled post": one line with time and network marks, one clamped line of words, about 64px, the whole card a link to the post. (Opus both)
2. Sidebar nav counts are plain text, never a pill; the Agenda count's accessible name and title say "2 need attention". (Opus 1 #5)
3. `SettingRow` on a phone: the action sits on the label's row at its natural width (44px tall) when it fits, and wraps below only when it does not; help text stays under the label. This reverses round 15's full-width rule. (Opus 2 #7, Sol both)
4. Phone composer: "Ask a client to approve…" moves into the post actions menu; the sticky action bar gets a full-width card background, a top border and safe-area bottom padding, and the scroll area pads so no row hides under it. Selected recipient chips on a phone use 20px network marks, not photos. (Opus 1 #10, Sol 2 #3)
5. Copy: "Customize for…" becomes "Customize per account"; the "+" chip after recipients says "Add" when there is room; the counter says "Tightest limit: X · 150 left" with each network's limit in its title. (Opus 1 #6)
6. Accounts: "7 scheduled" uses the shared underlined `link` class. The network line is consistent (always the network name, then the display name when there is one). (Opus 1 #7, Opus 2 accounts)
7. Composer "Previews" is a `t-head` heading like "Shared copy"; a network whose rules the current media breaks opens its preview and shows the reason on its collapsed row. (Opus 2 #10)

Not this round: desktop Accounts and Settings width (Opus 1 #12); decide after B lands, since rows change.

## D. One composer: Canvas only (after A–C merge; owner, 2026-11-12)
"I don't want to have Write and Canvas, I just want Canvas. Features exclusive to Write go into Canvas; we shouldn't have two options." Root cause: `pages/Compose.tsx` keeps two desktop layouts behind `ModeSwitch` and `j-post.compose-mode`.
1. Desktop always shows the stage with the composer docked over its bottom edge. Remove `ModeSwitch`, the `mode` signal and `MODE_KEY`; a stored "write" is ignored. Phones are unchanged: they never had the switch, and the stage needs a pointer and room; the phone's media strip stays.
2. What only Write had, moved into Canvas:
   - The page title ("New post", "Edit draft", "Edit post") with its wave and draft state, top left over the stage, beside the drafts button (DESIGN: every page starts with its title).
   - The previews' behaviour from `PreviewColumn`: a network whose rules the current media or text breaks shows its reason and opens; the others can collapse to one line; "Edit this version" switches the copy. The row of preview cards above the dock gets these, so one preview component serves both phone and desktop.
   - Page scroll for long posts: the dock grows to its max height and scrolls inside; nothing is cut off at the window's bottom.
3. Remove what only served the switch: Write's two-column layout in Compose.tsx, `strip` on desktop (the stage shows those items), `canvasMode()` in e2e/support.ts and its callers, the compose-mode key in storage. Update the hill-climb capture so the desktop composer screenshot is the canvas page with seeded media on the stage.
4. DESIGN.md: one line under Layout recording the decision and its reason.
