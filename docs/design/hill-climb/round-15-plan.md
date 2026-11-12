# Round 15: fix what Opus flags, at the root

Round 14 so far: Sol 8.3 and 8.3 (Buffer 8.6, 8.5); Opus run 2 7.7 (Buffer 7.3), every page at or below 8.0. Goal: J-Post at least 0.5 above Buffer with each reviewer; every page above 8.0 from both. The owner's instruction: fix exactly what Opus flags, in the shared part that causes it. Source: reviews/r14-opus-run2.md (run 1 is added when it lands).

## A. Calendar geometry and the state system (one builder)
Root cause: week cards are drawn time-proportional and the grid squeezes hours to fit the frame; review states borrow failure's treatment rules.
1. The week grid body scrolls inside its frame with the day header sticky; an hour is never under 48px; on load it scrolls to the earlier of now and the week's first post; no card is drawn past the frame edge. (Opus 1)
2. A week card is anchored at its start time with a fixed size (header line plus 2 lines of t-post, about 72px; 3 lines when the next post is far enough away). Posts within about 30 minutes of each other sit side by side in sub-columns instead of collapsing to "+1"; "+N" only past what the column can hold, and it says what it hides ("+1 · 17:00 Mastodon"). (Opus 2)
3. Review states (Awaiting approval, Changes requested) keep their word on narrow cards like Failed; no state but Failed uses rust or a hue near it; the week summary line counts review states. Fix in Badge/PostChip and the variants in format.ts. (Opus 3; DESIGN.md updated)
4. The now line is 2px with a 6px dot, and its time label reaches into the line. (Opus 9)

## B. Composer, Settings rows, Accounts (one builder)
Root cause: the composer's parts are laid out as separate blocks rather than one card; the counter shows every network always; SettingRow has one layout for every width.
1. "To" is the first row inside the composer card, same 16px inset; the post actions "…" moves into the card header; the action bar (Save draft, time, Schedule) is sticky at the bottom of the composer column on desktop. (Opus 4)
2. The counter row shows a network only when it is within 20% of its limit or over it; otherwise one line, "X limit · 150 left", for the nearest limit. One shared counter, used everywhere the counts appear. (Opus 7)
3. Preview headers use the same 14px network mark as the rest of the app; no lowercase "x" glyph that reads as close. (Opus 6)
4. SettingRow on a phone: label and value on one line, the action on its own line below at full row width. In SettingsCard.tsx, so every settings row gets it. (Opus 10)
5. Accounts subline says "5 accounts" when all are connected, "5 accounts · 1 needs reconnecting" otherwise. Activity reads "Last post …" everywhere; "Checked …" only for an account that never posted. (Opus 11)

## C. Rows and the sidebar (one builder)
Root cause: the row shows its account set in two places and labels the toggle in builder words.
1. A multi-account row names its set once: the toggle shows the network marks and "jordan.makes +2 ⌄" (lead handle plus count); the meta line no longer says "N accounts"; the aria-label still says it shows each account's state. A partial result ("1 failed · 2 of 3 published") stays in the meta line. (Opus 5)
2. PostEntry shows "Show full post" only when its clamped text actually overflows, expanding in place; one shared expander, also used by the calendar's "+N more" list. (Opus, History)
3. Sidebar "Next scheduled post": the time plus network marks, and the words clamped to 2 lines (not one cut line). (Opus 8)
