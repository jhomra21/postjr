# J-Post round 9 design review

J-Post scores 7.3 overall. Buffer scores 7.8 and Postiz 6.2. J-Post is ahead of both on showing what is scheduled, what was published and what failed. It is behind Buffer on polish: phone list rows, a sparse Settings page, and a Review screen whose main button looks disabled.

The automated checks find nothing to fix: no contrast failures, no overflow, no phone tap targets under 44×44, and no cut-off essential text. Every problem below is a layout or hierarchy problem that the checks cannot measure.

A note on evidence: images drop out of my view after about 10, so I judged the desktop calendar and agenda mostly from the contact sheet and one earlier look. I saw every other J-Post screen and every reference image in full.

## 1. Scores by category

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.4 | 6.4 | 8.0 |
| Typography | 7.2 | 6.0 | 7.8 |
| Color and contrast | 7.6 | 6.2 | 8.0 |
| Spacing and layout | 6.9 | 6.0 | 8.2 |
| Consistency | 7.3 | 6.3 | 8.0 |
| Iconography | 7.1 | 6.8 | 7.8 |
| Clarity of state | 8.3 | 5.4 (only scheduled previews and "preview" chips shown; no failed state) | 6.8 (queue and approval shown; no failed or partial state) |
| Mobile | 6.6 | not shown | not shown |
| **Overall** | **7.3** | **6.2** | **7.8** |

Notes on the references:
- **Postiz** is dark-only, with a purple accent and dense calendar cells holding post previews. The type is small and grey on near-black, and the cards are crowded.
- **Buffer** is light, with generous whitespace, a clear channel-avatar row in the composer, and a calm calendar and queue. It shows no error states.

## 2. Scores by screen

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 7.4 | 7.0 | Desktop: post text is clamped at about 127 px wide, so 7 of 10 posts are cut after 3 lines and cards read as a wall of text. Phone: the round New post button covers the last visible post's text and its "…" menu. |
| agenda | 7.6 | 6.8 | Phone: a "▾" chevron sits alone on its own line, and the account avatars and status sit on the line below it, so they look like part of the next item. The New post button covers that status line. |
| composer | 7.3 | 7.0 | Desktop: two account rows (the "To" chips and the "All accounts / X / Bluesky…" tabs), and the text box leaves about 260 px of empty beige. Phone: no page title, and the character counter shows only X. |
| history | 7.5 | 6.2 | Phone: the worst row layout in the app. The status ("Published 2/2") floats under a lone chevron, detached from its post. Desktop: the status column floats mid-row with an empty strip to its right. |
| accounts | 8.0 | 7.4 | Desktop is clean. Phone: every account takes two rows, so "Connected · 7 scheduled" sits on its own indented line and five accounts fill the whole screen. |
| settings | 6.2 | 6.8 | Desktop: one 640 px card on a 1440 px page, and "Delete account" is a peer tab next to Account. Phone is better because of the section dropdown. |
| review | 7.0 | 7.6 | Desktop: "Approve all 3 versions" looks disabled, the only hint is a small link, and the X and Bluesky cards leave about 100 px of empty space under the image. Phone: the sticky footer covers the first comment. |

## 3. Problems ranked by impact

### Quick wins

**1. Phone list rows separate the status from its post (history-390, agenda-390).**
- **What is wrong:** in `PostRow` (`components/PublicationItem.tsx`, lines 67–88), the cluster of avatars, status and actions gets `max-sm:basis-full`. It wraps to its own row, but the toggle (the "N accounts ▾" chevron) is drawn inside the text column above it. The order on screen is: text, meta, lone chevron, then avatars and status. On a phone, users read "Published 3/3" as the label of the post below it.
- **Fix:** below `@min-[30rem]`, draw the cluster inside the text column directly under `meta` as one 20 px line (avatars at 16 px, then the badge, then actions pushed right with `ml-auto`). Render `props.toggle` after the cluster. In practice, move `<Show when={props.toggle}>` out of the text column and place it after the cluster `div` with `basis-full`.

**2. The round New post button covers content and actions (calendar, agenda and history on phone).**
- **What is wrong:** in `components/PageHeader.tsx` line 58, the button (`fixed right-4 bottom-…`, size-14) hides only on scroll down. On the first screen it covers a post's "…" menu (calendar), the status line (agenda) and Retry (history).
- **Fix:** add bottom padding to the scrolling content on phone, equal to the button's 56 px plus its 16 px gap plus the safe area: `max-md:pb-[calc(56px+2rem+env(safe-area-inset-bottom))]` on the page `main`. Also move the button to `right-4 bottom-4` only after the first scroll, or keep it but make sure the last row clears it.

**3. The Review approve button looks disabled with no clear reason (review-1440).**
- **What is wrong:** in `pages/Review.tsx` lines 218 and 232, the button is disabled until the reviewer gives a name. It renders as pale blue (about 45% opacity). The only explanation is a 13 px link above it, while the name field is 250 px further down. A client sees a broken approve button.
- **Fix:** keep the button enabled. When there is no name, clicking it focuses the name field and scrolls to it (`askName` already exists). Or place "Your name" inline to the left of the buttons in the decision bar (240 px wide input), so the requirement sits next to the action.

**4. "Delete account" is a peer tab in Settings (settings-1440).**
- **What is wrong:** `SECTIONS` in `pages/Settings.tsx` line 192 makes the destructive action a top-level destination with the same weight as Account. It is also one click from the default tab.
- **Fix:** remove it from `SECTIONS`. Render the `DeleteAccount` card (`components/DeleteAccount.tsx`, already a `danger` SettingsCard) at the bottom of the Account section, after a 48 px gap.

**5. Settings on desktop is mostly empty (settings-1440).**
- **What is wrong:** one card of about 640×125 px sits in a 1440×900 page. It reads as unfinished, and the tabs hide how small each section is.
- **Fix:** on `md+`, drop the tabs and stack the sections (Account, Security, Publishing, Developer access, then the danger card) in one 720 px column with 32 px between cards. Use a sticky 180 px in-page table of contents on the left. That is the layout Buffer and Linear use. Keep the dropdown on phone.

**6. The composer has two account rows (composer-1440).**
- **What is wrong:** the "To jordanmakes ×, jordan.bsky.social ×, +2" chips and the "All accounts | X | Bluesky | Threads | Instagram" copy tabs (`components/compose/CopyTabs.tsx`) list the same four accounts twice, 56 px apart. Users cannot tell which row selects destinations and which edits per-network text.
- **Fix:** rename the tab row "Edit text for: Shared · X · Bluesky…". Show the per-network tabs only after the user has written custom text for a network, or always under an "Customize per network" toggle. Remove the duplicate network icons from the tabs.

**7. The empty composer text box (composer-1440).**
- **What is wrong:** the editor has a fixed height of about 380 px for two lines of copy. The attachment floats at the bottom, far from the text, and pushes Schedule below 830 px.
- **Fix:** let the box grow with its content, with `min-h-[160px]`. Place media directly under the text with a 12 px gap. The Schedule bar then sits around y=560 at 1440×900.

**8. The phone composer shows only X's character counter (composer-390).**
- **What is wrong:** "X 150 left ▾" hides the Bluesky, Threads and Instagram counts that desktop shows. It is fine while X is the tightest limit, but it hides which network is the binding one.
- **Fix:** label it with the tightest limit, as desktop previews already do: "Tightest: X · 150 left ▾".

### Larger changes

**9. Desktop calendar cards are text walls (calendar-week-1440).**
- **What is wrong:** the week grid clamps 3 lines at 127 px (`pages/Calendar.tsx` line 388). The checks report 9 calendar posts truncated. At that width, 3 lines is about 60 characters, which neither identifies the post nor leaves room for the status.
- **Fix:** clamp to 2 lines in week view. Put the time, status dot and network icons on one 16 px header line, and show the first image as a 28×28 thumbnail. Buffer's calendar does this. Lower post density instead of raising the font size.

**9. History status column floats on desktop (history-1440).**
- **What is wrong:** the fixed tracks `grid-cols-[72px_152px_36px]` center the status at about x=950 in a 840 px card. A 160 px dead strip sits to the right, and the "Published" pills do not line up with the text.
- **Fix:** right-align the cluster with `@min-[30rem]:ml-auto`. Narrow the badge track to `auto`. Line up the badge's top with the first text line (`items-start`, `mt-0.5`).

**10. Too many type sizes (all screens).**
- **What is wrong:** history has 11 distinct font size / line height pairs, agenda 10, settings 9. That includes fractional line heights such as `13px/18.5714px` and `13px/19.5px`, which come from `leading-*` ratios mixed with fixed `t-*` tokens. Meta text varies between 12, 13 and 15 px from screen to screen.
- **Fix:** enforce the scale in `styles.css` (lines 118–166): 28/32 display, 16/22 title, 15/22 body, 13/18 meta, 11/14 label. Replace raw `leading-[...]` and `text-[13px]` in pages with the `t-*` classes. The goal is at most 6 pairs on every screen.

**11. Review cards waste space and crop images badly (review-1440).**
- **What is wrong:** the three cards are forced to equal height. The X and Bluesky cards have about 60 px of gap above a landscape crop that shows only dark sky, then about 60 px of empty space below it. Instagram uses a portrait crop above the text, which is a different layout.
- **Fix:** let the cards size to their content with `items-start`. Crop the landscape images at 16:9 with `object-position: center`. Keep the per-network ordering (Instagram media first), but match the image widths to the card padding.

**12. Phone account rows take two lines each (accounts-390).**
- **What is wrong:** "Connected · 7 scheduled" wraps onto its own indented line, so 5 accounts need 560 px and only 5 fit on screen.
- **Fix:** on phone, put "✓ 7 scheduled" on the right of the name line, 13 px, and drop the word "Connected" when the account is healthy. Show text only for problem states ("Reconnect", in red).

## 4. Keep these in any redesign

- **Failures are actionable where they appear.** Instagram's exact rejection reason ("aspect ratio must be between 4:5 and 1.91:1") sits inline with a primary "Fix image" button and Retry, on agenda, history and phone. Neither reference shows a failed state at all.
- **Agenda's "Needs attention · 2" block** is pinned on top, with a "View both issues" link and an attention count in the sidebar. It is the clearest "what do I do now" area across all three products.
- **Partial-delivery badges** such as "Published 2/2" and "Published 3/3", plus History's "18 deliveries" and per-account counts. This is honest about multi-network posts, which Buffer and Postiz flatten.
- **Live publishing state** in the calendar (the blue "Publishing" row at 09:55) and "Times in UTC" next to every time list.
- **Composer previews titled "Tightest limit · X"** and per-network character counts. This is better than Buffer's single counter.
- **The public review page.** No sign-in, per-network versions, a "3 of 3 viewed" progress line, and "Next version" stepping on phone.
- **Phone states that work:** the week strip with status dots, the collapsed "Earlier this week · 2 days" row, the Settings section dropdown, full-height account picker checkboxes, and zero tap targets under 44 px.
- **Warm light palette** with a serif display font (Fraunces) and readable 15 px body text. It has more character than Postiz's dark purple and passes every contrast check.
- **The "Next departure" sidebar card.** It is a glanceable, always-visible answer to "what goes out next."

## Source files to change

All paths are under `C:\Users\jhonr\Documents\j-post\apps\web\src`:
- `components\PublicationItem.tsx`: problems 1 and 9 (history)
- `components\PageHeader.tsx`: problem 2
- `pages\Review.tsx`: problems 3 and 11
- `pages\Settings.tsx`: problems 4 and 5
- `components\compose\CopyTabs.tsx` and `components\compose\Composer.tsx`: problems 6, 7 and 8
- `pages\Calendar.tsx`: problem 9 (calendar)
- `styles.css`: problem 10

I did not find the source for problem 12 (phone account rows); `components\Account.tsx` is a likely place to look.

I made no changes; this was a read-only review.
