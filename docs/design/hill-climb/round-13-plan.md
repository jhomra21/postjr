# Round 13: what still holds the scores down

Round 12: GPT Sol 8.4 (runs 8.3, 8.4), Opus 7.8 (7.6, 7.9); Buffer 8.6 / 7.6. Goal (owner, 2026-11-12): J-Post overall at least 0.5 above Buffer with each reviewer, and every screen, desktop and phone, above 8.0 from both reviewers. The climb continues until both hold. Reviews: reviews/r12-*.md. Every change follows DESIGN.md at the repo root (four rules were added after round 12); fix the shared part, not one screen.

Per screen (Sol runs 1 and 2 / Opus runs 1 and 2, desktop then phone): calendar week 7.5, 8.0 and 7.8, 8.2 / 7.1, 7.5 and 7.0, 8.2; composer 8.0, 7.9 and 8.4, 8.2 / 7.5, 7.8 and 7.9, 7.6; accounts 8.3, 8.1 and 8.5, 8.1 / 7.5, 7.0 and 7.6, 7.7; history 8.5, 8.4 and 8.4, 7.9 / 7.8, 7.4 and 7.8, 7.9; settings 8.6, 8.4 and 8.8, 8.6 / 7.4, 7.6 and 8.0, 8.0; agenda 8.7, 8.5 and 8.7, 8.3 / 8.0, 7.9 and 8.0, 8.1; review 8.8, 8.3 and 8.5, 8.3 / 7.9, 7.7 and 7.7, 7.8.

## Work list

### A. Calendar and the shared account and state parts
1. Week-card titles wrap at word boundaries (`overflow-wrap: break-word`, `hyphens: auto`, `lang` on the page), not `overflow-wrap: anywhere`. Same for the phone list.
2. Cards under 170px wide drop the thumbnail so the words get the full width.
3. `Badge`/`PostChip`: under 170px, Failed keeps its word; only Scheduled and Published fall back to the dot.
4. `AccountStack` under 20px draws network logos, not photos; photos at 24px and up with a badge of at least 12px.
5. The repeat mark moves into the card's header line after the time, so every title starts at the same left edge.
6. Bottom overflow says when and what it hides ("+1 at 18:00", "+2 later · 1 failed") and is underlined, like collision overflow.
7. The visible hour range fits the week's posts, so no post hides below the fold at 1440×900.

### B. Rows, History and Accounts
1. A row shows its recipients once: the account stack and the chevron are one toggle button; no separate "N accounts ⌄" line, and the toggle never sits alone on a line.
2. The row header always names the destination the same way: the handle for one account, the count for several.
3. History uses Agenda's rule for identical failures: one solid primary per shared reason, quiet buttons for the rest, through one shared helper.
4. Accounts: line 1 is always the handle; line 2 is "Network · Display name · Last post …", with "· N scheduled" at its end on phones. No `wrap-anywhere` on handles.
5. The fake "Test network" never shows to users outside tests.
6. The Groups card no longer leaves a dead half-width area.

### C. Composer, Review and Settings
1. The preview header says "X limit · 150 left", never "Tightest limit".
2. Phone "To" uses the desktop's wrapping chips (up to 6, then "+N").
3. The phone footer is one row ("Save draft", "Schedule · Thu 09:00" or "Choose a time"); the time field moves into the form under "To".
4. The editor's minimum height belongs to the editor block, not the text box, so media sits 12px under the words.
5. A loaded draft is titled "Edit draft"; confirm its time comes from the draft, never a default.
6. Account picker options use the handle-first two-line anatomy.
7. Review: one decision form (name, comment required for Request changes, the two buttons) under the comment thread; one way to move between versions on a phone (network buttons plus Previous/Next and "N of M viewed"; "Show all versions" goes secondary); meta line "Sent by Jordan Ellis · Goes out Thu Mar 13, 13:00 UTC"; preview media fills its card.
8. Settings: no repeated email under the title; each sign-in row has its own action ("Change password", "Add passkey", "Link GitHub", "Link Google"); the 16/24 pair on the phone uses a type role.
