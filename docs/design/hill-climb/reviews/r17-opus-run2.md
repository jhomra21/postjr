I've reviewed both contact sheets, every J-Post screen and state at both widths, all 13 reference images, checks.json, and the source for account sets, the calendar overflow and the sidebar. I changed no files.

J-Post's biggest weakness is the calendar. It still draws post recipients with the old overlapping style. On a phone that means stacked profile photos with network badges about 10px wide. This breaks DESIGN.md's own rule, and the measured checks can't catch it. The composer's layout on desktop is the second biggest weakness.

## 1. Category scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.6 | 6.4 | 7.8 |
| Typography | 8.0 | 6.0 | 7.5 |
| Color and contrast | 8.3 | 6.2 (dark only; grey text on near-black) | 7.8 |
| Spacing and layout | 7.3 | 6.0 | 8.0 |
| Consistency | 7.0 | 6.5 | 8.0 |
| Iconography | 7.1 | 7.0 | 8.0 |
| Clarity of state | 8.4 | 5.3 (calendar previews carry almost no state) | 6.6 (queue and approval only) |
| Mobile | 8.0 | not shown | not shown |
| **Overall** | **7.7** | **6.3** | **7.7** |

Buffer's score covers only polished marketing crops of the composer, calendar, collaboration and analytics. Its failure and attention states never appear. Postiz is scored from dark marketing images and README GIFs. Both have nothing for mobile.

## 2. Per-screen scores

| Screen | Desktop | What holds it back | Phone | What holds it back |
|---|---|---|---|---|
| calendar-week | 7.3 | The cards' network logos overlap. The "+1 · 11:30 Threa…" overflow is cut off. The "+N more" popover covers the Failed card in the next column. | 7.5 | Each post shows a stack of overlapping profile photos, so you can't tell the networks apart. |
| agenda | 8.2 | At 840px wide, the state sits at the left of each row and the accounts at the right, about 600px apart. Drafts shows "4" here but "6" in the composer. | 8.0 | Good. Long posts are clamped to 3 lines, which makes some rows tall. |
| composer | 6.8 | The editor starts at y=385, below about 300px of loose canvas. The schedule bar sits at y=836, just above the fold. Canvas, editor and previews compete for attention. | 7.8 | Clear single column. The "Drafts" control and the title use different control styles. |
| history | 8.1 | Same wide-row problem as Agenda. | 8.3 | The best screen: a failure shows its reason in full and "Fix image" leads. |
| accounts | 7.6 | The "7 scheduled" links sit about 450px from their account, with an empty band in between. The "Add an account" list pushes Groups down. | 8.0 | Fine. Rows are long. |
| settings | 8.3 | In the Email row, the 150px label column wraps the help text to 3 lines. | 8.2 | Fine. |
| review | 7.4 | Everything hugs the left with a 180px gap between columns. The network switcher hangs below the preview card and reads "X X". The bottom 40% is empty. | 8.0 | One clear form. The switcher is still detached from the preview. |

## 3. Problems, ranked by impact

### Quick wins

1. **The calendar ignores the account-summary rule.** This affects calendar-week (desktop cards, phone list), the "+N more" popover and the sidebar's "Next scheduled post" card.
   - **What's wrong:** these use `AccountStack`, which overlaps avatars by 6px (`-ml-1.5`). On a phone that means photos of one face with small badges. DESIGN.md requires `AccountSet`: separate 20px logos, 4px apart, then the first handle and "+N". Every other row already does this.
   - **Why it matters:** the calendar is the one place you can't tell where a post goes, and that's the first question people ask about a post.
   - **Fix:** in [Calendar.tsx:437](C:\Users\jhonr\Documents\j-post\apps\web\src\pages\Calendar.tsx:437), lines 442, 467 and 704, swap `AccountStack` for `AccountSet` (logos only on narrow cards). Do the same in the sidebar's next-departure card ([Sidebar.tsx:171](C:\Users\jhonr\Documents\j-post\apps\web\src\components\Sidebar.tsx:171)). Then delete `AccountStack` from [Account.tsx:129](C:\Users\jhonr\Documents\j-post\apps\web\src\components\Account.tsx:129) once nothing uses it.

2. **The "+N more" popover shows the recipients twice.** In the open calendar-more state, the popover shows overlapping photos and then a text line, "jordan.makes, jordan.bsky.social, jordanmakes" ([Calendar.tsx:704-705](C:\Users\jhonr\Documents\j-post\apps\web\src\pages\Calendar.tsx:704)). That breaks the one-control rule. Fix: use one `AccountSet` and drop line 705.

3. **The calendar's overflow fold is cut off.** The fold reads "+1 · 11:30 Threa…" because the network name is spelled out ([Calendar.tsx:680](C:\Users\jhonr\Documents\j-post\apps\web\src\pages\Calendar.tsx:680), 690). Drop the network word, since the logo already says it. Show "+1 · 11:30" followed by the 20px logo. Failures still go first ("+1 · 1 failed").

4. **The popover covers a failure.** On desktop, the Wednesday popover opens over Tuesday's rust Failed card, so the one card that needs action disappears. Fix: open it to the side of the overflow chip that faces away from the column with a failure. Or anchor it under the chip within the Wednesday column (max-width = column × 2, flipped toward the emptier side).

5. **Drafts counts disagree.** Agenda shows "Drafts 4" while the composer's Drafts control shows "6" at the same moment. If the scopes differ, label them ("6 drafts · 2 untitled"). If not, it's a bug. Either way, users stop trusting the counts.

6. **The sidebar truncates "Connected accounts · 5".** It's cut by 3px on every desktop screen, and this is the only cut-off text checks.json flags app-wide. Fix: write it as "Accounts · 5", or let it wrap ([Sidebar.tsx:124](C:\Users\jhonr\Documents\j-post\apps\web\src\components\Sidebar.tsx:124)).

7. **The review switcher reads "X X".** The X logo is followed by the label "X", so it reads as a doubled mark. Fix: hide the word "X" visually next to its logo, or use "X (Twitter)" consistently ([Review.tsx:386](C:\Users\jhonr\Documents\j-post\apps\web\src\pages\Review.tsx:386)).

### Larger changes

8. **The composer's desktop layout wastes the top of the screen.**
   - **What's wrong:** the editor (the main task) is docked at y≈385, with scattered canvas media above it. The 55% zoom makes the notes card unreadable (about 6px text). Schedule sits at y=836. The previews column competes at the same weight.
   - **Fix:** pin the editor's top to about y=96, directly under the title. Let the canvas fill the space behind and beside it. Default zoom to fit the media at about 100%, or start media collapsed into a tray of 96px thumbnails. Keep previews in the right column, but with only the selected network expanded.

9. **Links and buttons don't follow one rule.** Underlined text links act as primary actions in several places: "Ask a client to approve…", "7 scheduled", "View full image" and "1 failed". Meanwhile similar actions elsewhere are outlined buttons ("Manage group", "Change password"). Fix: use links only for navigation (counts that filter a list) and buttons for actions. "Ask a client to approve…" becomes a secondary button in the editor toolbar.

10. **Wide rows split a post's state from its accounts.** On desktop Agenda and History, rows are 840px wide, so the state badge sits far left and `AccountSet` far right, about 600px apart. Fix this in `PostEntry`, not per page. Above 720px, put accounts directly after the state on the footer line (`gap-3`), or cap the row content at 680px.

11. **The review page hugs the left.** Fix: center the two columns at a max-width of about 1080px, with a 48px gap. Attach the network switcher as tabs on top of the preview card. Ana's comment thread then lines up with the post it's about.

12. **The Accounts list has an empty middle.** The list is 900px wide with the counts at the far edge. Fix: cap the card at 760px, or move "7 scheduled" into the meta line ("X · Jordan Makes · Last post 2 h ago · 7 scheduled"). Collapse "Add an account" into the "Add account" button's menu so Groups sits higher.

## 4. What J-Post does better than the references (keep it)

- **State is never color alone.** Every state is a dot plus a word, and rust is used only for Failed. Neither reference shows failure states this clearly. Buffer's calendar shows almost no state.
- **Failures lead with the fix.** The reason is shown in full ("aspect ratio must be between 4:5 and 1.91:1"), "Fix image" comes first, and a second identical failure gets an outlined button. Agenda groups both into "Needs attention · 2" with one shared reason line.
- **Summaries carry their counts.** The week summary reads "14 posts · 3 published · 1 failed · 1 publishing · 1 awaiting approval · Times in UTC", with "1 failed" linked. The phone fold reads "Earlier this week · 2 days · 3 posts · 1 failed".
- **The client review is one form.** The comment is required only for Request changes, and "Applies to X, Bluesky and Instagram" is spelled out. Buffer's approval view shows less.
- **Copy is plain.** Examples: "Estimated X cost: 2¢ per post", "X limit · 150 left", "2 failed this week" on the Instagram account row.
- **The phone is a real product, not a shrunk desktop.** It has 0 small tap targets, 0 contrast failures, 0 overflow, a 44px New post button in the top bar with nothing floating, and handles that are never cut off. Neither reference shows a phone screen.
- **The type scale is tight.** It uses 4 to 6 font size and line height pairs per screen. Fraunces titles over Work Sans have a clearer identity than Postiz's generic dark UI.
