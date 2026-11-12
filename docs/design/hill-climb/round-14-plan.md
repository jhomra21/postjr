# Round 14: what still holds the scores down

Round 13: GPT Sol 8.35 (runs 8.4, 8.3), Buffer 8.65; Opus 7.95 (8.0, 7.9), Buffer 7.4. Goal (owner): J-Post at least 0.5 above Buffer with each reviewer, and every screen, desktop and phone, above 8.0 from both. Opus now meets the first half (+0.55); Sol does not (-0.3). Reviews: reviews/r13-*.md. Every change follows DESIGN.md; fix the shared part, not one screen.

Screens at 8.0 or below in at least one run: calendar week (desktop 7.6–7.9, phone 7.4–8.0), composer (desktop 7.3, phone 7.4–7.9), review phone (7.4–8.0), settings (7.4–8.0), accounts (7.6–7.9), history phone (7.9–8.0), agenda phone (7.7–8.0).

## A. Shared parts (rows, pills, type, shell)
1. `t-task` becomes 15/22 like `t-body` (one fewer type pair everywhere).
2. Pills say the state only: "Published", never "Published 2/2". A partial result is said in the meta line, failures first ("1 failed · 2 of 3 published").
3. Every row footer has one order on phones: state first at the left, the accounts (or the accounts toggle) pushed right.
4. The accounts toggle reads as "show each account's state", not a picker; if a copy failed the fold says so.
5. History's filter is underline tabs (as Settings), counts as plain text; "N failed" is a 44px control that filters to failures.
6. Needs attention: card background with a 3px rust left edge, rust title; the tint only on a group's reason line.
7. Phone Agenda: Drafts is a control on the title row, not a fold between days.
8. Sidebar: the top shows the workspace only (the name is already in the user block); "Next departure" becomes a compact "Next scheduled post" (time and one line).

## B. Composer, Review, Settings, Accounts
1. The preview header shows no limit line unless that version is over its limit; the network label never reads "X x".
2. "Edit draft" subtitle is "Saved 09:13", not "Draft".
3. Phone recipients: compact chips (tap opens the picker, removal lives in the picker), "+ Add account" labelled; six-chip rule kept.
4. Desktop composer: editor about 60%, previews 40%; attachments 96px with any warning on the tile; preview image cap 160px.
5. Review phone: one version selector row labelled "Versions · 1 of 3 viewed"; no Previous/Next; "Show all versions" secondary; a "Go to decision" link under the title. Identical versions merge into one card ("X and Bluesky · same text and image").
6. Settings: a sign-in provider that is neither linked nor offered is not listed.
7. Accounts: phone rows in three planned lines (handle; network · name; activity · N scheduled); a broken account's pill says "Disconnected", the button "Reconnect account"; the test-only network is not listed under Not connected.

## C. Calendar
1. Week card header: time and state on line 1, network marks on line 2; text clamps to 2, 3 or 4 lines by the room the slot has.
2. The grid starts at the hour of the week's first post (not an hour of empty rows above it).
3. "Today" and "Now" become one control.
4. Phone stats line fits on one line ("Times in UTC" moves).
5. The "+N more" popover lets a clamped post expand to its full text.
