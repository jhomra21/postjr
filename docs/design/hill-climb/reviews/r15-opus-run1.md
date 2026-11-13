# J-Post round 15 design review

J-Post is ahead of both references on showing post state and on phone layouts. What still holds it back is a set of shared-component problems: the bottom of the week grid cuts cards in half, one review state has four names, and list rows lose their column alignment. The automated checks found nothing (no contrast, overflow, tap-target, overlap or must-not-cut truncation failures, and 4–6 type pairs per screen). Every problem below was found by looking at the screenshots and reading the source.

## Scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.8 | 6.0 | 7.5 |
| Typography | 8.0 | 6.0 | 7.6 |
| Color and contrast | 8.0 | 5.5 | 7.5 |
| Spacing and layout | 7.2 | 6.0 | 7.8 |
| Consistency | 7.0 | 6.0 | 7.8 |
| Iconography | 7.6 | 6.5 | 7.4 |
| Clarity of state | 8.0 | 4.5 | 6.5 |
| Mobile | 7.8 | not shown | not shown |
| **Overall** | **7.7** | **5.8** | **7.4** |

**Postiz.** Dark theme only. Purple and pink buttons compete for attention. Calendar cards cut the post text to a few characters ("Launch Tea…") or show only an avatar. No image shows whether a post is scheduled, published or failed.

**Buffer.** Calm light UI with good spacing. The composer has a clear channel picker and a date popover. The calendar shows post previews and avatars, and approval appears only in the collaborate image. Failure states are never shown. Its consistency score covers polished marketing captures of only a few screens.

## Per-screen scores

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 7.3 | 8.2 | Desktop: cards at the bottom of the grid are cut in half, published and scheduled differ only by a 6px dot, and the review card reads "Approval". Phone: the summary wraps "1 in review" onto its own line. |
| agenda | 7.6 | 7.9 | The accounts cell changes shape from row to row, and the text width changes with it (220–518px). |
| composer | 7.5 | 7.4 | Desktop: an unlabeled "+" chip, ellipses on things that are not steps, and only X's limit is shown. Phone: the To list and the toolbars push the text field well down the screen, and the sticky action bar cuts "Delivery details" in half. |
| history | 7.6 | 7.8 | The same row alignment problem as agenda. One-account rows put the handle on the left, many-account rows put it on the right. |
| accounts | 8.0 | 8.0 | Desktop: the list stops at about 640px and leaves a third of the screen empty. "7 scheduled" is blue text with no underline, so it reads as a label rather than a link. |
| settings | 8.1 | 8.2 | Clean. The only weakness is the same empty right side on desktop. |
| review | 7.8 | 7.6 | The state is named "Awaiting review" here and something else everywhere else. The decision form sits below three full previews: about 490px down on desktop and roughly 2.5 screens down on the phone. |

## Problems ranked by impact

### Quick wins

**1. One review state has four names.**
- **Where:** calendar, agenda, review and the calendar summary.
- **What is wrong:** desktop calendar cards say "Approval", phone and agenda rows say "Needs approval", the review page says "Awaiting review", and the calendar summary says "1 in review". A user cannot tell whether these are four states or one. "Approval" alone even reads as "approved". DESIGN.md calls this state "Awaiting approval" and says review states always keep their word.
- **Fix:** use one label, "Awaiting approval", for both the held state and the waiting review state. Remove `short: "Approval"`, and change the summary to "1 awaiting approval".
- **Source:** [format.ts:185](C:/Users/jhonr/Documents/j-post/apps/web/src/format.ts:185), [format.ts:190](C:/Users/jhonr/Documents/j-post/apps/web/src/format.ts:190), [ReviewBadge.tsx:40](C:/Users/jhonr/Documents/j-post/apps/web/src/components/ReviewBadge.tsx:40), [Calendar.tsx:306](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx:306).

**2. The accounts cell has two forms.**
- **Where:** agenda and history rows on desktop.
- **What is wrong:** a row with one account puts the handle in the meta line under the text and a lone avatar on the right. A row with several accounts shows "jordan.makes +2 ▾" on the right. The answer to "where is this going?" moves between two places from row to row.
- **Fix:** always put the handle in the accounts track. One account gets a static "avatar + handle". Several accounts keep the toggle. Then drop the handle from `meta`.
- **Source:** [PublicationItem.tsx:112](C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx:112) and the `meta` callers in Agenda.tsx and History.tsx.

**3. Published cards look almost the same as scheduled cards on the desktop calendar.**
- **What is wrong:** the only difference is a green 6px dot against a pale blue one, plus a `border-l-moss` edge that is close to invisible on cream. At 1440 the cards are about 140px wide, so DESIGN's rule allowing dot-only states applies at the most common desktop width.
- **Fix:** make the past look past. Draw published cards on `bg-transparent` with a dashed `border-rule` and keep muted text. Set the moss left edge to 3px.
- **Source:** [Calendar.tsx:47](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx:47).

**4. The sidebar's "Next scheduled post" card is too big.**
- **What is wrong:** it takes about 160px and shows a 4-line excerpt. It repeats the agenda's next row, and on short laptop screens it pulls attention away from the navigation.
- **Fix:** use `line-clamp-1` and keep the time and the account stack on one line.
- **Source:** [Sidebar.tsx:182](C:/Users/jhonr/Documents/j-post/apps/web/src/components/Sidebar.tsx:182).

**5. The Agenda count in the navigation looks like a state pill.**
- **What is wrong:** when the Agenda tab is active, its count "2" is rust text on a pink pill. DESIGN.md says counts are text, not pills. The count also gives no hint that it means failures.
- **Fix:** show plain rust text with no pill background, and give it the accessible name and title "2 need attention".
- **Source:** the Sidebar.tsx navigation item.

**6. Composer copy breaks the plain-label rules.**
- **What is wrong:** "Customize for…" opens a plain menu, so it should not end in an ellipsis. On desktop, the "+" chip after the recipients has no label. The counter shows only "X limit · 150 left", although Bluesky (300) and Threads (500) are also selected. Only the tightest limit is named, and the user cannot see that.
- **Fix:** change the menu label to "Customize per account". Label the chip "+ Add" when there is room. Change the counter to "Tightest limit: X · 150 left", with the per-network limits in its tooltip.
- **Source:** [CopyTabs.tsx:45](C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/CopyTabs.tsx:45), [AccountPicker.tsx:145](C:/Users/jhonr/Documents/j-post/apps/web/src/components/AccountPicker.tsx:145), [Counter.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/Counter.tsx).

**7. "7 scheduled" on Accounts does not look clickable.**
- **What is wrong:** it is blue text without an underline.
- **Fix:** use the shared `link` class (underlined), or turn it into plain text if it is not meant to be a link.
- **Source:** Accounts.tsx.

### Larger changes

**8. The bottom of the week grid cuts cards in half.**
- **Where:** calendar-week desktop, Wed 17:00 and Sun 16:45.
- **What is wrong:** each card shows only its time and half an icon. The foot row then says "+1 at 17:00" about that same post. The post looks both visible and hidden, and anything in the clipped part (including a "Failed" word) cannot be seen.
- **Why it happens:** `later()` counts a stack as hidden once `s.top + BLOCK_HEIGHT > viewBottom()`, but the stack is still drawn under the fold.
- **Fix:** either set the visible hour range to the week's posts (here 07:00 to 18:00, with the row height lowered from 64px to 56px so it fits in 900px), or stop drawing any stack that `later()` counts. Do one or the other, never both at once.
- **Source:** [Calendar.tsx:600](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx:600) and [Calendar.tsx:747](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx:747).

**9. List row columns do not line up across rows.**
- **Where:** agenda and history on desktop.
- **What is wrong:** every `PostEntry` is its own grid with `auto` tracks for the thumbnail and the accounts. checks.json confirms the text width changes from row to row: 369, 220, 243 and 518px. Thumbnails, account stacks and right text edges all sit at different x positions, which makes the list slow to scan. DESIGN.md says words start at the same left edge.
- **Fix:** use fixed tracks: `grid-template-columns: auto minmax(0,1fr) 56px 208px 112px 32px`. Keep the empty thumbnail track at 0 only when no row in the list has media, or use `subgrid` on the list.
- **Source:** [styles.css:384](C:/Users/jhonr/Documents/j-post/apps/web/src/styles.css:384).

**10. The phone composer buries the text field.**
- **What is wrong:** above the words the user is writing, the screen stacks four recipient chip lines, then the "Shared copy" row, then "Ask a client to approve…" on its own line. The sticky Save and Schedule bar also crosses the "Delivery details" row halfway, with no edge to separate it.
- **Fix:** on phones, move "Ask a client to approve…" into the existing "•••" menu. Give the sticky bar a full-width `bg-card`, a `border-t border-border` and `padding-bottom: env(safe-area-inset-bottom)`. Add matching bottom padding to the scroll area so no row ends up behind the bar.
- **Source:** ReviewPanel.tsx line 161 and Composer.tsx.

**11. The review decision is far from the top.**
- **Where:** review, desktop and phone.
- **What is wrong:** the client has to scroll past three full previews to reach the decision. On the phone that is about 2.5 screens.
- **Fix:** on phones, show the first preview open and the other two as the same accordion rows the composer uses (Bluesky · …, Instagram · …). On desktop, cap the preview images at 200px tall so the form starts above the fold.
- **Source:** Review.tsx, reusing PreviewColumn's accordion.

**12. The desktop content column is narrow.**
- **Where:** accounts and settings.
- **What is wrong:** the content stops at about 640px, leaving roughly 560px of empty sand on the right. The page looks unfinished next to the full-width calendar.
- **Fix:** add a right-hand panel on Accounts, as Agenda and History have, such as "Posting this week by account". Alternatively, raise `PageBody`'s max width to about 880px for these pages.

## What J-Post already does better (keep it)

- **Clear failures.** Failures use rust and nothing else does. "Needs attention" leads the agenda with the full reason ("aspect ratio must be between 4:5 and 1.91:1"). "Fix image" comes before Retry, and only the first failure gets a solid button. Neither reference shows a failure at all.
- **States are always a dot plus a word,** with Publishing as the one solid pill. Postiz shows no states; Buffer barely shows any.
- **Where each post goes is visible everywhere,** including the 140px calendar cards (network logos) and the phone rows. Postiz's cards often show only a face.
- **Folds say what they hide,** for example "Earlier this week · 2 days · 3 posts · 1 failed" and "+1 · 11:15 Threads".
- **The phone calendar's day-grouped list** keeps the state, time, accounts and two lines of text in every card. It is the strongest screen in the set, and neither reference shows a phone screen.
- **The composer's previews** are faithful per network, with Instagram's text placed under the image, and the networks you are not looking at collapse to one line each. The Schedule button says the time it will publish.
- **The review page** has one decision form, comment rules in plain words, and "Approve all 3 versions" instead of a bare "Approve".
- **Small type scale and clean measured checks:** 4–6 type pairs per screen, with zero contrast, overflow or tap-target failures.
