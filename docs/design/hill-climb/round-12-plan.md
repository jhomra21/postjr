# Round 12: what still holds the scores down

Round 11: GPT Sol 8.3 (runs 8.3, 8.2), Opus 7.7 (7.7, 7.6); Buffer 8.6 / 7.6. Goal: every screen 8.3 or more from both. Reviews: reviews/r11-*.md. Every change follows DESIGN.md at the repo root; fix the shared part, not one screen.

Per screen (Sol / Opus, desktop then phone): calendar week 7.7, 8.1 / 7.3, 7.3; composer 8.3, 8.1 / 7.2, 7.3; accounts 8.4, 8.1 / 7.5, 7.3; history 8.5, 8.1 / 7.8, 7.6; settings 8.3, 8.2 / 8.0, 7.9; agenda 8.6, 8.2 / 8.2, 8.0; review 8.7, 8.3 / 8.2, 8.2.

## Work list

1. **Calendar week cards** (all four reviews, first or second):
   - Network marks on every card at every width (up to two plus "+N"), on their own line or after the time; shorten the state to its dot when a column is under 170px.
   - The excerpt gets its own role at 14/20 500, not `t-meta`; hours with posts get about 64px so a one-hour card shows three lines.
   - Publishing cards: a card fill that does not look disabled (`EDGE.publishing` is `bg-primary/15`).
   - Overflow lanes ("+1 at 09:00") look clickable; the "+N more" popover starts with its date ("Wednesday, Mar 12 · 2 posts").
   - Phone: "Earlier this week" says "· 1 failed" when it hides one.
2. **Composer:**
   - Editor starts at 160–220px and grows; media 12px under the text (round 11 stretched it to the viewport).
   - Recipients: chips that wrap, "+N" only past 6, no network text line.
   - Collapsed preview rows get a trailing chevron and the network name ("Threads · jordan.makes").
   - Phone: the page title first; Drafts becomes a control on the title row.
3. **Phone New post in the top bar** beside Search; remove the floating button and `fab-clear`.
4. **History and every PostEntry row:** words start at the same left edge with or without a thumbnail (move the thumbnail right, before the accounts, or reserve its column).
5. **Accounts:** one name format (display name, then "Network · handle"); connection health for healthy accounts ("Last post 2 d ago", or an ochre "Reconnect by …"); groups as compact summaries with a "Manage group" step.
6. **Failures:** identical failures share one reason line and one solid primary; in the phone summary, name the affected account and show one primary ("Fix image") plus "View all N issues".
7. **Review on a phone:** images capped near 320px tall with "View full image"; a version selector above the preview.
8. **Settings:** a "Danger zone" heading with 32px above the Delete account row.
9. **Sidebar "Next departure":** two lines for the post, not one cut line.
10. **The 16 overlaps the new check found** (checks-12): phone Accounts' "N scheduled" 44px tap area covers the handle line; phone Calendar and Agenda post links run under their "…" button by 4–9px; the desktop calendar's now label sits on the 10:00 hour label (hide the hour label it covers). Fix each in the shared part.

## Checks (built before round 12, see DESIGN.md › How we check UI)

C1 an Oxlint rule against raw text sizes; C2 an overlap count in the screenshot checks; C3 account handles marked essential; C4 the screenshot run fails on any contrast, overflow, small tap target, essential truncation or overlap, or more than 7 type pairs.
