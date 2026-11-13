I scored J-Post 7.8 overall, level with Buffer and ahead of Postiz. J-Post is well ahead of both on showing post state and failures. Its main weaknesses are the desktop calendar, the public review page, and account lists that are shown two ways in the same row.

All 19 captures pass the measured checks: no contrast failures, overflow, overlap, small tap targets or essential text cut off, and at most 6 type pairs per screen. The problems below are ones the checks don't measure. I changed no files.

## 1. Product scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.8 | 6.4 | 8.0 |
| Typography | 8.0 | 6.0 | 7.8 |
| Color and contrast | 8.4 | 5.8 (dark only; grey-on-purple text is low contrast) | 8.0 |
| Spacing and layout | 7.3 | 6.0 | 8.2 |
| Consistency | 7.2 | 6.5 | 8.0 |
| Iconography | 7.6 | 7.0 | 8.0 |
| Clarity of state | 8.4 | 5.5 (only "preview" labels; no failures shown) | 6.3 (queue and approval only; no failure state shown) |
| Mobile | 8.0 | not visible | not visible |
| **Overall** | **7.8** | **6.2** | **7.8** (no mobile score) |

## 2. Per-screen scores

| Screen | Desktop | What holds it back | Phone | What holds it back |
|---|---|---|---|---|
| calendar-week | 7.0 | 131px cards cut most posts at 3–4 lines; "Awaiting approval" pill wraps to two lines; "+1 · 11:30 Threads" links float under cards; the grid stops at 18:00, so the 16:45 card is clipped | 8.0 | The Publishing card has about 30px of empty space at the bottom; the summary line runs to two lines |
| agenda | 8.0 | The account stack says "+1" and the text under it says "jordan.makes +2" for the same set; text, accounts and state sit about 600px apart | 8.1 | Single-account rows show a handle and multi-account rows show "+1", so rows don't line up |
| composer | 7.3 | A floating "Edit draft" card, an unreadable launch-notes.md card at 53% zoom, and a large empty canvas; "Tightest limit" copy breaks DESIGN.md | 7.6 | Four recipient chips stack one per line; "Saved Fri Nov 13" doesn't match the Mar 2031 clock used everywhere else |
| history | 7.7 | Same double "+N"; in the side panel, "· 2 failed" sits alone on its own line | 8.0 | Good; dense rows only |
| accounts | 8.2 | "2 failed this week" has no fix action on the row; right 220px empty | 8.3 | Fine |
| settings | 8.4 | Label column is about 265px, leaving a big gap before values; little else | 8.2 | Section dropdown hides the other sections one level deeper |
| review | 7.0 | Single left column with about 40% empty on the right; four different widths (preview 560, comments 990, name 290, comment 640); the selected network tab is hard to see | 7.4 | Network tabs wrap awkwardly ("X" on line 1, Bluesky and Instagram on line 2); "Go to decision" button at the top |

## 3. Problems ranked by impact

### Quick wins

**1. One set of accounts, two different "+N" counts (agenda and history, desktop).**
- **What's wrong:** The avatar stack says "+1 ⌄" and the line under it says "jordan.makes +2". Both describe the same three accounts. A reader sees two numbers for one set and can't tell which is right. This breaks DESIGN.md's rule that a set appears in one control.
- **Fix:** Keep one form. At desktop row widths, use the stack plus the first handle and the total ("jordan.makes +2") as a single toggle, and drop the "+1" on the stack. Or keep the stack and drop the text. Do this in the shared row component so agenda, history and phone all match.
- **Source:** [PublicationItem.tsx:109](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx:109)

**2. "Awaiting approval" pill wraps inside narrow calendar cards (calendar desktop, Thu 13:00).**
- **What's wrong:** The pill becomes a two-line block that is wider than the dot, so it reads as a broken element. It is also the one state that needs action this week.
- **Fix:** Add `whitespace-nowrap` to the review pill. On cards narrower than 170px, put the state on its own line above the network marks.
- **Source:** the `review` variant in [badge.tsx:19](/C:/Users/jhonr/Documents/j-post/apps/web/src/ui/badge.tsx:19), and the card header in `Calendar.tsx`

**3. Overflow links float outside the cards (calendar desktop, Wed and Fri).**
- **What's wrong:** "+1 · 11:30" and "Threads" are underlined on two lines, with a chevron about 120px away. They look like stray text, not a control.
- **Fix:** Render the overflow as one line (`+1 · 11:30 Threads ⌄`) that is the full column width, 24px tall, inside the same column box. Use the card's hover style so it looks clickable.
- **Source:** [Calendar.tsx:687-689](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx:687)

**4. The composer counter uses the shorthand DESIGN.md bans (composer, both widths).**
- **What's wrong:** It says "Tightest limit: X · 150 left". DESIGN.md asks for "X limit · 150 left".
- **Fix:** Change the template to `` `${NETWORK_LABELS[count.network]} limit ·` ``. The comment at line 33 needs the same change.
- **Source:** [Counter.tsx:47](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/Counter.tsx:47)

**5. "· 2 failed" sits alone on its own line (history desktop, "Deliveries by account" panel).**
- **What's wrong:** The failure count is the most important item in the panel, but it is detached from jordan.makes.studio and starts with a stray "·".
- **Fix:** Put it on the account's line as "2 · 2 failed" in rust ink, aligned right, or under the handle the way the Accounts page shows it.
- **Source:** [History.tsx:123-130](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/History.tsx:123)

**6. The review page's network tabs are hard to read and contradict their own label (review, both widths).**
- **What's wrong:** "3 networks · same text and image" is followed by three tabs. The selected "X" tab differs from the others only by a pale blue fill, and on phone the tabs wrap. If the text is the same, the tabs only switch the preview frame, and that isn't obvious.
- **Fix:** Use a segmented control with the network logo plus name. Mark the selected tab with `bg-primary text-primary-foreground` or a 2px bottom border. On phone, keep it on one line by using logos with names hidden visually but kept for screen readers.
- **Source:** [Review.tsx:373](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx:373)

**7. The sidebar's "Next scheduled post" card cuts the post text off (every desktop screen).**
- **What's wrong:** It shows "Behind the scenes: our r…". This is the only cut-off text that appears on every desktop screen in checks.json. It also uses the J-Post logo as its icon, which says nothing about the post.
- **Fix:** Allow two lines (`line-clamp-2`) and drop the logo icon so the text gets the width.
- **Source:** [Sidebar.tsx:174](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Sidebar.tsx:174)

**8. The composer's "Saved" label disagrees with the rest of the app (composer phone).**
- **What's wrong:** The composer says "Saved Fri Nov 13", while the drafts list says "Saved Mar 12, 08:26" under a Mar 2031 frozen clock. The header computes its label from `new Date()`, not the clock the drafts list uses, so the phone capture shows a date from a different year.
- **Fix:** Pass the same `now` the drafts rail uses. Also check whether autosave stamps the post with the real wall-clock time during e2e runs.
- **Source:** [Compose.tsx:61](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Compose.tsx:61)

### Larger changes

**9. Week calendar cards are too narrow to read (calendar desktop).**
- **What's wrong:** The columns are about 140px wide at 1440px, and 8 of 9 cards cut their text (checks.json). A 07:00–18:00 window clips Sunday 16:45 and hides the evening. Buffer's week cards with thumbnails read faster.
- **Fix:**
  - Collapse the sidebar to icons on the calendar route, or narrow it from 256px to 220px; that frees about 36px per column.
  - Lower the hour height so 07:00–21:00 fits.
  - Limit post text to 2 lines with network marks inline, so the time, marks and state go on one line.

**10. The review page has no layout structure (review desktop).**
- **What's wrong:** Everything sits in a left column with four different widths, and about 500px on the right is empty. The decision form is far below the preview, which is why the "Go to decision" button exists.
- **Fix:** Use two columns at 1024px and up: the preview on the left (560px), and comments with the decision form on the right as a sticky panel (380px). Then drop "Go to decision" and make every field the column's width.
- **Source:** `Review.tsx` around line 333

**11. The composer canvas competes with writing (composer desktop).**
- **What's wrong:** The page opens on four media tiles at 53% zoom, one of them an unreadable markdown card. "Edit draft" floats in its own card, and about 60% of the screen is empty dotted canvas. The editor, where the work happens, sits low and centred.
- **Fix:** Start the editor at the top-left under the title, with no title card. Show media as a strip in the editor, not as loose canvas tiles. Start zoom at "Fit". Keep previews on the right as they are.

**12. Phone recipients and row footers are inconsistent (composer, agenda and calendar on phone).**
- **What's wrong:** Recipient chips stack one per line (4 lines for 4 accounts). Agenda footers switch between "avatar + handle" and "stack +1" by count, so the state pills don't line up from row to row.
- **Fix:** Let the chips wrap two per line: drop the chip's `w-full` or column flex at narrow widths, with a chip max-width of about 170px. Always use the same footer form (stack, then the first handle, then "+N") so the layout stays stable.

## 4. What to keep in a redesign

- **Failures lead.** The agenda's "Needs attention" banner groups identical failures under one reason, makes "Fix image" solid only once, and gives the reason in full. Neither reference shows a failure state at all.
- **Every state is a dot plus a word, with rust used only for failures.** Publishing is solid, Scheduled is a quiet tint, and Awaiting approval has a neutral ring. Postiz shows almost no state.
- **The calendar summary line counts by state,** with the failure count as a link ("14 posts · 3 published · 1 failed …"). The phone fold also names its failures ("Earlier this week · 2 days · 3 posts · 1 failed").
- **Network marks on every post at every width,** and logos rather than faces in small account stacks.
- **The phone versions are complete and usable:** a 44px New post button in the top bar, no floating button, a sticky Save draft and Schedule footer, and a week strip with failure dots. Neither reference shows a phone screen.
- **Plain copy:** "Instagram rejected the image: aspect ratio must be between 4:5 and 1:91:1", "Required to request changes, optional to approve", and "2 failed this week" linking to the filtered History page.
- **The review decision form** is one form (name, comment, two buttons) with the comment thread above it, which is clearer than Buffer's approval screen.
- **The Ferry look** (Fraunces titles, sand ground, one sea-blue hue) is distinctive and calmer than Postiz's dark purple, with zero contrast failures.
