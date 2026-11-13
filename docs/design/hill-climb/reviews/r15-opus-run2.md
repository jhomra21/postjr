I've finished the review and changed no files. J-Post scores **8.0 overall**, Buffer **7.7** and Postiz **5.9**. The checks find no contrast failures, overflow, overlaps or small phone tap targets, and no screen uses more than 6 type pairs. What holds J-Post back is not polish. It is that list rows do not line up with each other, and that the same review state has four different names.

One limit on the phone scores: some screens dropped out of my view before I finished, so I last looked closely at history, composer and review on the phone early in the session. The lines for those three lean on that earlier pass and on checks.json.

## 1. Scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 8.0 | 6.0 | 7.8 |
| Typography | 8.2 | 5.5 | 7.5 |
| Color and contrast | 8.4 | 5.5 (dark theme; low-contrast grey on purple) | 7.8 |
| Spacing and layout | 7.4 | 6.0 | 8.0 |
| Consistency | 7.2 | 6.0 | 8.0 |
| Iconography | 7.8 | 6.5 | 7.8 |
| Clarity of state | 8.4 | 5.0 (state mostly shown by preview colour) | 7.0 (approval tags shown; failures not shown) |
| Mobile | 8.0 | not visible | not visible |
| **Overall** | **8.0** | **5.9** | **7.7** |

## 2. Per-screen scores

| Screen | Desktop | What holds it back | Phone | What holds it back |
|---|---|---|---|---|
| calendar-week | 7.6 | Two different overflow patterns: "+1 · 11:15 Threads" sits inline under the card, while "+1 at 17:00" sits in a footer under the grid. The 17:00 and 16:45 cards are cut off at the grid's bottom edge. | 8.1 | The facts row wraps and leaves "1 in review" alone on a second line. Rows sit in a card inside a card. |
| agenda | 7.9 | Recipients are drawn two ways: the handle under the words for one account, "jordan.makes +2 ⌄" in the accounts column for several. Avatar stacks start at different x positions. | 7.8 | 11 cut-off texts. The rows are dense. |
| composer | 8.3 | The "Previews" heading is a quiet muted label and does not read as a section. Three of the four previews are collapsed rows. | 7.9 | The page is long. The send time and Schedule button sit far below the words. |
| history | 7.5 | Thumbnails land at x≈686 or x≈835 depending on the row, so the words wrap at different widths. "Deliveries by account" shows jordan.makes.studio "2" without saying both copies failed. | 7.6 | Same row pattern as agenda. Failure reasons are repeated on each row, never grouped. |
| accounts | 8.2 | The network line is uneven: "X" alone, but "Bluesky · Jordan Ellis". | 8.4 | Very little. This is the best phone screen. |
| settings | 8.2 | Name has no action on its row, so the Profile card reads as half-editable. | 7.5 | "Change password" and "Add passkey" become full-width outlined blocks. The email help text drops below its button. |
| review | 8.0 | Three identical previews take 490px before the comments. The name field (288px) and the comment field (640px) have unrelated widths. | 7.7 | Three stacked previews push "Your decision" several screens down. |

## 3. Problems, ranked by impact

### Quick wins

1. **One review state has four names** (calendar, review, agenda).
   - The calendar card says "Approval" (`short` in [ReviewBadge.tsx:40](C:\Users\jhonr\Documents\j-post\apps\web\src\components\ReviewBadge.tsx:40)).
   - The calendar facts row says "in review" ([Calendar.tsx:306](C:\Users\jhonr\Documents\j-post\apps\web\src\pages\Calendar.tsx:306)).
   - `HELD_LABEL` says "Needs approval" and the review page says "Awaiting review" ([format.ts:185-190](C:\Users\jhonr\Documents\j-post\apps\web\src\format.ts:185)).
   - DESIGN.md calls it "Awaiting approval". A person can't tell whether these are one state or several.
   - **Fix:** pick one word pair, for example "Awaiting approval" with the short form "Approval". Use it in all four places and keep the labels only in `format.ts`.

2. **The two calendar overflow patterns disagree** (calendar-week, desktop). The Fri link sits under its card. "+1 at 17:00" and "+1 at 16:45" sit in a footer row below the grid, about 40px from their time slot. That makes a hidden post easy to miss.
   - **Fix:** always draw the overflow link directly under the last visible card in that column. Drop the footer row. Keep the "· 1 failed" suffix the rules require.
   - Source: around [Calendar.tsx:757](C:\Users\jhonr\Documents\j-post\apps\web\src\pages\Calendar.tsx:757).

3. **Cards at the bottom of the week grid are clipped** (calendar-week, desktop). The 17:00 Wed card and the 16:45 Sun card are cut at the grid's bottom edge at 900px height, with only the time and icons showing.
   - **Fix:** on load, scroll the grid so the first and last posts of the week are both in view. Failing that, start at the hour before the first post and add 48px padding after the last card.

4. **Recipients are named in two ways per row** (agenda, history). Single-account rows put the handle in `meta` under the words. Multi-account rows put "handle +N" next to the stack. The eye has to look in two places.
   - **Fix:** always show the lead handle (+N) next to the stack, in `AccountsToggle` or a static version of it. Keep `meta` for the date and repeat only.
   - Source: [PublicationItem.tsx:91-112](C:\Users\jhonr\Documents\j-post\apps\web\src\components\PublicationItem.tsx:91).

5. **A fully failed account looks healthy in History's side panel** (history, desktop). "Deliveries by account" shows jordan.makes.studio "2" without saying both failed.
   - **Fix:** show "2 · 2 failed" in rust text and make it a link to the Failed tab filtered to that account.
   - Source: [History.tsx:101](C:\Users\jhonr\Documents\j-post\apps\web\src\pages\History.tsx:101).

6. **The phone facts row orphans its last fact** (calendar-week, phone). "1 in review" wraps onto a line of its own.
   - **Fix:** in `Facts.tsx`, let the "·" separator wrap with the next item (the same rule DESIGN.md sets for handles), or drop "Times in UTC" to its own `t-meta` line on phones.

7. **Settings buttons balloon on the phone** (settings, phone). Full-width outlined buttons for routine actions look heavier than the Danger zone below them.
   - **Fix:** keep these buttons at their natural width with a 44px height. Put them right-aligned on the label's row, as the desktop does. Keep the help text under the label, not under the button.
   - Source: `components/SettingsCard.tsx`.

### Larger changes

8. **List rows don't share columns** (agenda, history, desktop). Each `entry-grid` is its own grid with `auto` columns ([styles.css:383-386](C:\Users\jhonr\Documents\j-post\apps\web\src\styles.css:383)). The thumbnail, avatar stack and state pill therefore move from row to row: the thumbnail sits at x≈686 or x≈835 in History, and the stacks start anywhere from x≈745 to x≈930. This ragged right edge is the main thing that makes these screens look less settled than Buffer's.
   - **Fix:** give the list a fixed template: `grid-template-columns: auto minmax(0,1fr) 56px 200px 112px 32px`. Use the same template for every row, either through `subgrid` from the list container or because every row shares it. The thumbnail column stays 56px even when empty.

9. **The sidebar "Next scheduled post" card is too big** (every desktop page). It shows 5 lines of post text in a 230px column on every page, competes with the page title, and repeats what the calendar and agenda already show.
   - **Fix:** cut it to one line ("11:30 today" plus network marks) and one clamped line of words, about 64px tall. Make the whole card a link to the post.
   - Source: [Sidebar.tsx:174](C:\Users\jhonr\Documents\j-post\apps\web\src\components\Sidebar.tsx:174).

10. **Composer previews are hidden behind accordions** (composer, desktop). Only X's preview is open. Instagram is the network that rejects images (see the agenda failures), yet its preview is a collapsed row.
    - **Fix:** open the preview for any network with a rule the current media breaks, and show the reason on its collapsed row ("Instagram · image ratio 1:1 OK" or the problem). Make "Previews" a `t-head` heading to match "Shared copy".

11. **The review page buries the decision** (review, phone mostly). Three identical-text previews come first.
    - **Fix:** when the copies share the same words, show one preview with network tabs or a "3 networks" switcher. On the phone, also put a sticky "Your decision" jump link under the title.
    - Source: [Review.tsx](C:\Users\jhonr\Documents\j-post\apps\web\src\pages\Review.tsx).

12. **Rows sit in a card inside a card on the phone** (calendar-week, agenda). Day cards hold rows with their own border and left edge, so the content loses about 32px of width and gets two borders.
    - **Fix:** draw the day as a heading plus divided rows, as Accounts does on the phone, and keep only each row's left state edge.

## 4. Keep these when redesigning

- **State words with dots everywhere,** with Publishing solid and only Failed in rust. Neither reference makes state this readable, and Buffer never shows failures.
- **The grouped failure banner in Agenda,** "2 posts · Instagram rejected the image: aspect ratio…". The first "Fix image" is solid and the second outlined, with Retry second.
- **Header facts with a linked "1 failed",** plus "Times in UTC" on every time-based page.
- **Network marks on every calendar card at 1440.** Postiz's dense cards lose this.
- **The phone week view:** a day strip with failure dots, the "Earlier this week · 2 days · 3 posts · 1 failed" fold, and the 44px New post button in the top bar.
- **The composer footer:** "Save draft", the explicit date picker, "UTC", and "Schedule · Thu 09:00" naming the time on the button. Recipients are chips with their own remove buttons.
- **The Accounts list:** the handle on its own line, "2 failed this week" in rust, and Groups and Not connected as separate sections. It is clearer than Postiz's channel sidebar.
- **The review page's single decision form** with "Approve all 3 versions", and the Instagram preview showing the caption under the image as Instagram does.
- **A type scale held to 4–6 pairs per screen** and zero contrast failures. Postiz's small grey-on-purple text fails here.
