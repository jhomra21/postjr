# Round 18 plan

Round 17 averages: Sol J-Post 8.3, Buffer 8.55 (−0.25); Opus J-Post 7.8, Buffer 7.65 (+0.15). Goal: ≥ Buffer + 0.5 with each reviewer and every screen > 8.0 from both. Sol has scored J-Post 8.3 to 8.4 for six rounds: small fixes no longer move it. The screens holding the average down are the desktop composer (6.8–7.8), the calendar (7.2–7.9) and the review page (7.4–8.3). Reviews: reviews/r17-{sol,opus}-run{1,2}.md.

Every fix goes in the shared part that draws it (DESIGN.md principle). Sections touch separate files.

## A. One account summary everywhere (Account.tsx, Calendar.tsx, Sidebar.tsx)
All four reviews: the calendar still draws AccountStack (overlapping photos with ~10px badges), against DESIGN.md's rule and unlike Agenda/History.
1. Calendar week cards (desktop), phone day rows, the "+N more" popover and the sidebar's next-post card use AccountSet. On cards narrower than 170px: logos only, at most 2 then "+N". Delete AccountStack once nothing uses it.
2. The popover shows the recipients once (drop the extra comma-separated handle line).
3. AccountSet keeps the first full handle on phones too (remove the max-md:hidden); the footer wraps as a group, never breaking the handle.
4. The fold under a column reads "+1 · 09:00" with the network logo, not the network word (it was cut off: "+1 · 09:00 Masto…"); failures first ("+1 · 1 failed"). Never truncated.
5. The day-overflow popover on desktop must not cover a Failed card: open it toward the side without failures, or within its own column.
6. Phone calendar: a Published post's words stay in the foreground colour (the badge and edge already say done).
7. Sidebar disclosure: "Accounts · 5" so the count is never cut; the email gets a title attribute.

## B. Desktop composer: the editor at the top (Compose.tsx, Stage.tsx, Composer.tsx)
Opus 6.8/7.3, Sol 7.7/7.8: the editor sits ~385px down under loose canvas, three separate areas.
1. The docked editor's top sits under the title row (about 96px from the top), left-aligned with the title, 600–680px wide; the previews column's top aligns with the editor's top, 24px gutter. The send bar stays attached to the editor's bottom; the dock scrolls inside when long. Nothing about phones changes.
2. Stage Fit leaves out the dock and the previews; canvas items sit in the space beside/below the dock. No Write/Canvas switch, no new mode.
3. Phone: content can scroll clear of the fixed send bar (bottom padding equal to the bar plus safe area), so the last preview is never under it.
4. Report the Fit zoom at 1440x900 and confirm every canvas item is visible and not under the dock or column.

## C. Review page (Review.tsx, PreviewMedia.tsx)
1. Desktop single version: centred grid of 560px preview, 32–48px gap, 380px decision column (about 1000px total); no dead gutter. Multiple differing versions keep the wider layout.
2. Review media is never cropped by the layout: scale the whole image (object-contain) when height is capped; keep "View full image".
3. Heading while awaiting approval: "Scheduled for Thu Mar 13, 13:00 UTC, pending approval".
4. Network switch: attached to the top of the preview card as tabs; phone keeps text labels (wrap if needed, 44px targets); the X tab does not read "X X" (logo with visually hidden name, or name only). Short helper: "Same post · preview by network".
5. Decision form: the comment hint and counter on one line under the label ("Required to request changes · 0/2000"); "Applies to X, Bluesky and Instagram" stays one line just above the buttons.

## D. Settings, Accounts, Agenda (SettingsCard.tsx, PageBody/settings layout, Accounts.tsx, Agenda.tsx, DraftsRail/drafts count)
1. SettingRow on phones: label above; value left and action right on the next line; same for every row with an action (Password and Passkeys match). 44px actions, 8px gap.
2. Settings section body max 720px at desktop widths.
3. Drafts count: Agenda showed "Drafts 4" while the composer showed "Drafts 6" at the same time. Find why; if it is a bug fix it at the source; if the scopes really differ, make both say the same thing or label the difference.
4. Phone Agenda "Needs attention": show every failure row compactly (one shared reason line per group), one solid Fix, the rest outlined, as on desktop; no "View all N issues" for two items.
5. Accounts desktop: the account rows' "7 scheduled" count moves into the meta line or the card caps at about 760px, so no empty middle band.
6. The no-picture account initial: stronger tint (about 28%) and semibold foreground initial (Account.tsx avatar fallback) — coordinate: this one line is in Account.tsx, owned by A; D leaves it and A does it.

(A also does D6.)

## Checks for every builder
bun run typecheck; bun run lint; capture with HILL_LABEL=round-18-<letter> at its own E2E_PORT_SHIFT; open the 1440 and 390 screenshots of every screen touched; run the specs for the touched screens (rg in e2e/specs, including any spec naming a changed label) and rerun failures alone before calling them real.
