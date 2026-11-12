Round 14 scores J-Post at 7.8 overall, ahead of Buffer (7.3) and Postiz (6.0). What holds it back is the calendar: cards are cut off at the bottom of the grid, and the state shows as a bare dot. The measured checks are clean. The only flags are 73 cut-off texts, all intended line clamps; there is no contrast failure, overflow, small tap target or cut-off essential text, and every screen stays within 4–6 type pairs.

## 1. Scores

| Category | J-Post | Postiz (dark, marketing shots) | Buffer (light, marketing crops) |
|---|---|---|---|
| Visual hierarchy | 7.8 | 6.0 | 7.5 |
| Typography | 8.3 | 5.8 | 7.6 |
| Color and contrast | 8.2 | 5.5 (purple on near-black; low-contrast secondary text) | 7.8 |
| Spacing and layout | 7.6 | 5.5 (dense, cramped calendar cells) | 7.8 |
| Consistency | 7.7 | 6.0 | 7.4 (only crops visible) |
| Iconography | 7.4 | 6.5 | 7.8 (avatar with network badge is very clear) |
| Clarity of state | 8.0 | 5.0 (previews by avatar, state barely visible) | 6.5 (queue and approval clear; no failed state shown) |
| Mobile | 7.6 | not visible | not visible |
| **Overall** | **7.8** | **6.0** | **7.3** |

## 2. Per-screen scores

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 7.0 | 7.2 | Desktop: cards about 140px wide show the state as a bare dot (the amber "awaiting review" dot has no word anywhere). The Wed 17:00 and Sun 16:45 cards are cut off by the bottom of the grid, with "+1 at 17:00" squeezed under them. Phone: the list is good, but the day headers and the fold are weak. |
| agenda | 7.9 | 7.6 | The Needs attention block is strong. Rows put the avatars, the "Account states ⌄" button and the state pill at different x positions, and the "…" trigger replaces the avatar stack on hover. |
| composer | 7.4 | 7.3 | The recipient chips wrap with a stray "…" at the end of line 1. The four counters ("X 150 left · Bluesky 170 left…") read as one run-on line. The preview header shows "X" as plain text where a close button usually sits. About 300px of empty space sits under the card. |
| history | 7.8 | 7.6 | Words do not start at the same left edge in rows with and without a thumbnail. The "Deliveries by account" rail repeats the state counts. |
| accounts | 7.7 | 7.9 | Instagram, which has 2 failures, still reads "Checked 5 min ago" with no warning. Content stops at about 1190px and leaves a dead right band. |
| settings | 8.3 | 8.2 | Clean. The Name field has no visible way to save. "Not verified" is the only amber element on the page and pulls the eye away from the tabs. |
| review | 8.0 | 7.8 | The decision form is right. The comment field stretches across all 990px. The network label in each preview header has the same "X" problem as the composer. Phone: three full previews before the form makes a long scroll. |

## 3. Problems, ranked by impact

### Quick wins

1. **Calendar week: cards cut off at the grid's bottom edge (desktop).** The 17:00 and 16:45 cards run past the end of the visible hours, and the "+1 at 17:00" link sits under a half-drawn card. The calendar is the first screen, and a post you can only half see reads as a bug.
   - Fix: let a card's height follow its content from its start time and clamp it to the column. Either size the default hour range to the week's latest post plus one slot, or end the grid at 18:00 and scroll it to the first post.
   - Files: `pages/Calendar.tsx`, where the hour range and card height are set.
2. **Awaiting review is a dot with no word on narrow cards.** The DESIGN.md exception covers only Scheduled and Published. The Thu 13:00 card shows an amber dot alone, and amber appears nowhere else on the calendar, so it cannot be learned.
   - Fix: treat "Needs review" like Failed and always keep its word. At widths under 170px, switch the card to two lines (time on the first, word on the second) instead of dropping it.
   - Files: `components/ReviewBadge.tsx` and the badge choice in `pages/Calendar.tsx`.
3. **The network name in preview headers looks like a close button (composer and review).** A bare "X" in the top-right corner of a card is the universal close icon. The code comment says the logo was removed to avoid reading "X x"; the result is worse.
   - Fix: replace the word with the network logo at 16px, or write the full label ("Post on X"). Keep the handle on the left.
   - Files: `components/previews/Preview.tsx:130`.
4. **Account health ignores failures (Accounts).** Instagram has 2 failed posts this week but reads "Checked 5 min ago" with no state. It is the one place a person goes to ask whether an account is working.
   - Fix: when an account has failed copies within 7 days, its line 2 should say "2 failed this week" in `text-rust-ink`, linking to History filtered to that account. Only then fall back to Last post or Checked.
   - Files: `pages/Accounts.tsx:80` (`health`).
5. **Composer counters read as one run-on line.** "X 150 left, Bluesky 170 left, Threads 370 left, Instagram 2070 left" makes the reader compare four numbers.
   - Fix: show only the tightest limit as a sentence ("X limit · 150 left"), with the others in a tooltip or on the preview headers. DESIGN.md's copy rule already gives this example.
   - Files: the limit line in `components/compose/Composer.tsx`.
6. **Recipient chips leave a stray "…" at the end of line 1, and "+" wraps to line 2.** The two lines look like two separate groups, and "…" looks like truncated text.
   - Fix: keep "+" (add account) as the last chip of the wrapped flow, and remove the "…" or move it beside the "+".
   - Files: `components/AccountPicker.tsx`.

### Larger changes

7. **The account and state columns in the row footer do not line up (Agenda, History).** The avatar stack, "Account states ⌄" and the pill sit at different x positions depending on the length of the text and whether a thumbnail is present. Scanning a column of states is the main task on these screens.
   - Fix: make the `PostEntry` footer at md and up a fixed 3-track grid: `grid-template-columns: 1fr auto 104px`. The state pill goes in the last track, right-aligned. Words start at a fixed 64px inset whether or not a thumbnail exists, with the thumbnail placed in that gutter.
   - Files: `components/PublicationItem.tsx` (the row anatomy) and the row classes in `styles.css`.
8. **The hover "…" replaces the avatar stack (Agenda).** On hover, the recipients disappear exactly when the person is deciding what to do with the row. This conflicts with the DESIGN.md rule that a post always shows where it goes.
   - Fix: give the actions their own trailing 32px slot that is always reserved, and keep the stack visible.
   - Files: `components/PostActions.tsx` together with `PublicationItem.tsx`.
9. **The phone calendar's day folds are weak.** The day headers carry the same weight as the rows, and folded days say only a count.
   - Fix: make day headers `t-head` with a 1px rule above, and have folds name what they hide, failures first ("Wed · 3 posts · 1 failed"), as DESIGN.md already requires.
10. **Dead space on wide screens (Accounts and composer at 1440).** Accounts stops at about 1190px. The composer card ends with about 300px of empty space below it while the previews are folded accordions.
    - Composer fix: open the first preview by default when there is room (viewport height of 800px or more).
    - Accounts fix: cap the page body at 960px and center it, the way Settings does, instead of letting it stop at an arbitrary width.
    - Files: `components/PageHeader.tsx` or `PageBody`, and `components/previews/PreviewColumn.tsx`.
11. **The review comment field stretches to 990px, and on a phone the form sits below three full previews.** A full-width box asks for an essay, and a client on a phone scrolls through about three screens before they can decide.
    - Fix: cap the field at 640px wide. On phones, fold previews 2 and 3 (the first stays open) and add a sticky "Approve / Request changes" link that jumps to the form.
    - Files: `pages/Review.tsx`, `components/ReviewPanel.tsx`.
12. **"Get approval…" competes with Delivery details (composer).** It sits as a secondary button next to the delivery controls and reads like part of scheduling.
    - Fix: move it into the Schedule button's split menu, or into the header row as a text link ("Ask a client to approve…").
    - Files: `components/ReviewPanel.tsx:161`.

The composer screenshot shows a filled time ("Thu Mar 13, 09:00"). `PublishButton.tsx` correctly falls back to "Choose a time" when the field is empty, so this is probably seeded data, not a default. It is worth confirming that the seed did not open a new post with a time already filled in.

## 4. What J-Post already does better (keep these)

- **Failures lead with the fix.** "Fix image" comes first and Retry second. The reason is stated once, in full, in a rust band, and only one solid button appears per failure group. Neither reference shows a failed state at all.
- **Every state is a dot plus a word, everywhere, through the shared Badge/PostChip.** Postiz relies on avatars and color. Buffer shows no failed state.
- **Counts in the page header** ("3 scheduled · 1 publishing · 1 failed", with failed as a link) answer "is anything wrong?" before any scrolling.
- **The "+N more" popover** lists full rows with handles and states. Postiz just clips the cell.
- **Typography discipline.** Fraunces with Work Sans uses at most 6 type pairs on any screen, with zero contrast failures. Both references mix more sizes.
- **Phone parity.** Every screen has a phone layout that starts with its title, uses 44px targets throughout (0 under size), and puts New post in the top bar instead of a floating button.
- **The review page's single decision form**, with the comment thread above it. It is clearer than Buffer's separate Approve/Reject buttons beside a comment popover.
- **Network logos on small account stacks.** Avatars plus a network badge appear only at 24px and up; Buffer's avatar-with-badge works only because it renders at about 64px.
- **Danger zone and per-row sign-in actions in Settings.**
