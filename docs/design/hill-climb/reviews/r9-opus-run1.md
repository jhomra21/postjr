I scored J-Post 7.4 overall, between Postiz (6.2) and Buffer (7.9). J-Post is strongest at showing what happened to each post: what is scheduled, published, failed or needs approval. It loses to Buffer on finish: crowded calendar cards, a fuzzy primary action on the review page, and two development artifacts that are still visible.

This was read-only. I viewed both contact sheets, every J-Post screen at both sizes plus the open states, and all the reference images. I also read checks.json and grepped the web source to locate each fix.

## 1. Scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.4 | 6.4 | 7.9 |
| Typography | 7.6 | 6.2 | 7.8 |
| Color and contrast | 7.5 | 5.9 | 8.0 |
| Spacing and layout | 7.1 | 6.0 | 8.2 |
| Consistency | 7.0 | 6.4 | 8.0 |
| Iconography | 7.0 | 6.8 | 7.8 |
| Clarity of state and information | 8.3 | 5.5 | 7.0 |
| Mobile | 7.6 | not visible | not visible |
| **Overall** | **7.4** | **6.2** | **7.9** |

How to read the reference scores:
- **Buffer's images are cropped, polished marketing shots.** That flatters its spacing and consistency scores.
- **Buffer's state score** rests only on the Approve/Reject card, the comment popover and the "last updated" sync tooltip. No failed post appears anywhere.
- **Postiz's images are dark-theme captures.** The calendar shows posts as avatar-plus-preview tiles with no visible published, failed or approval state. Its secondary text is low-contrast grey on near-black.
- **Neither reference shows a phone layout.**

## 2. Per-screen scores

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 7.0 | 7.4 | Desktop cards are about 100px wide. The avatar stack and network badge eat into the first line of text, so most posts show two cut-off lines (checks.json lists 10 truncations). The ambiguous "+1 more" pill has the same look as the status pill. Only 06:00 to 18:00 fits on screen. |
| agenda | 7.8 | 7.6 | Clear "Needs attention" panel. The row menu offers only Open and Duplicate, and the pale "Scheduled" pill is the weakest-looking element on the page. |
| composer | 7.3 | 7.5 | The page title says "Edit post" with "Draft" as the subtitle. The large empty text area dominates, and "Save draft" is a bare text button next to the primary button. |
| history | 7.5 | 7.4 | The header says "10 posts · 18 deliveries" but the tabs count only deliveries, so the numbers seem not to add up. A long post shows 3 lines and cuts the rest. |
| accounts | 7.2 | 7.3 | "Test network" appears to users. "Connected" status is grey text. On phone the handle line is truncated ("jordan@hachyderm.io · Mastodon"). |
| settings | 6.4 | 6.6 | One small card on a large empty page. "Delete account" sits in the main tab row. The "Not verified" pill repeats the sentence next to it. |
| review | 7.2 | 7.6 | On desktop, Approve is disabled and the reason is a 12px link. The name field that unlocks it sits about 170px below. Preview cards have uneven heights and crop the image into a dark band. On phone, the header shows the X handle where desktop shows the display name. |

## 3. Problems ranked by impact

### Quick wins

**1. Review, desktop: the approval path is hidden.**
- **Problem:** "Approve all 3 versions" is disabled and washed out (pale blue on beige). The only explanation is the small "Add your name to approve" link, and the "Your name" field is far below under Comments. A client lands on a disabled button and has to hunt for why. This is the one screen built for people outside the product.
- **Fix:** Put "Your name" (max-width 280px) inline to the left of the Approve button in the decision bar. Drop the separate link. Keep the disabled button at full opacity with `cursor:not-allowed` and the tooltip "Add your name first".
- **Where:** `pages/Review.tsx` (decision bar around lines 230–245).

**2. Accounts, every screen with the sidebar: development artifacts are visible.**
- **Problem:** "Test network" appears in the user-facing "Not connected" list. The sidebar "Next departure" card shows "Behind the scenes: our …" truncated on every desktop screen; checks.json flags it as cut-off text on 9 screens. The leak looks unfinished, and the truncated card repeats noise on every page.
- **Fix:**
  - Filter the `fake` network out of the provider list unless the app runs in development or tests.
  - In the Next departure card, show the time on line 1 and two network icons on line 2 instead of post text. Alternatively, use `line-clamp-2` at 13/18.
- **Where:** `format.ts:88` (`fake: "Test network"`) and wherever `AddAccount.tsx`/`Accounts.tsx` list unconnected providers; `components/Sidebar.tsx:169`.

**3. History: post and delivery counts read as a mismatch.**
- **Problem:** The header says "10 posts · 18 deliveries" but the tabs say All 18 / Published 16 / Failed 2. Users read "10 posts" and see 18.
- **Fix:** Drop "10 posts" from the header, or label the tab row "Deliveries" visibly (not just as `aria-label`). Better: "18 deliveries from 10 posts" as one phrase.
- **Where:** `pages/History.tsx:92`, `:120`.

**4. Calendar week: the "+1 more" pill is ambiguous.**
- **Problem:** On cards such as Wed 08:55 and Thu 07:30, "+1 more" uses the same pill shape and size as the status pill directly above it. It is unclear whether it means one more post in the slot or one more account. The `+1` in the avatar stack already shows extra accounts, so a second "+1" adds confusion.
- **Fix:** Render the overflow as a text link below the card ("+1 more at 08:55", 12/16, primary color, no fill). Keep pills for status only.
- **Where:** `pages/Calendar.tsx`, the card around line 355.

**5. Status pills: "Scheduled" is too faint next to the others.**
- **Problem:** Published (moss), Failed (rust) and Needs approval (ochre outline) read well. Scheduled is pale `sea-soft` #e3eef6 with blue text and is the least visible, even though it is the most common state. It passes contrast, but it sits weakest in the visual order.
- **Fix:** Give Scheduled a 1px `primary/40` border, or a 6px leading dot in `--color-primary`, like "Needs approval" has. That makes all four states share one shape: dot plus label.
- **Where:** `ui/badge.tsx` variants; tokens in `styles.css:68`.

**6. Settings: the destructive action is a peer of normal tabs.**
- **Problem:** "Delete account" sits in the main tab row in red. The page shows one card with large empty space below.
- **Fix:** Move Delete account into a "Danger zone" card at the bottom of the Account panel, separated by 32px. Remove the "Not verified" pill, or remove the sentence beside it, not both.
- **Where:** `pages/Settings.tsx:117`, `:186–192`.

**7. Accounts: "Connected" status is weak.**
- **Problem:** "✓ Connected" is grey meta text. The visual weight goes to the blue "N scheduled" link instead. An account that needs reconnecting would not stand out from healthy ones.
- **Fix:** Use a moss dot plus "Connected" in `moss-ink`. Reserve rust plus "Reconnect" for broken tokens, so the column scans by color.
- **Where:** `components/Account.tsx` / `AccountsBoard.tsx`.

### Larger changes

**8. Calendar week, desktop: cards are too cramped to read.**
- **Problem:** Each card stacks time, avatars with a network badge, two lines of text and a pill into about 100×75px. The avatar stack overlaps the line where the text starts, so "Good morning from the studio…" wraps after three words. checks.json measures text at 13/18 with scrollHeight 108 against clientHeight 54, so half of each post is hidden.
- **Fix:**
  - Put time and avatars on one 16px top row. Text starts on row 2 at full card width.
  - Drop the pill on Scheduled cards, which are the default state; their left status border already carries it. Keep pills only for Failed, Publishing and Needs approval. That frees a third text line (`line-clamp-3`), which the code already supports through `props.lines === 3`.
- **Where:** `pages/Calendar.tsx:355–388`.

**9. Calendar week: the visible hour range hides the evening.**
- **Problem:** Only 06:00 to 18:00 fits at 900px tall. The Sun 16:45 post sits at the bottom edge, and anything after 18:00 needs a scroll inside the grid.
- **Fix:** Set the hour height from the busiest window of the week: start one hour before the earliest post and end one hour after the latest, capped at 56px per hour. Alternatively, shrink empty hours to 32px.

**10. Review, desktop: preview cards have uneven heights and a poor crop.**
- **Problem:** The X and Bluesky cards crop a portrait image into an 80px dark landscape strip with empty space below. The Instagram card is taller with the image first. The row looks broken, and the client cannot judge the image.
- **Fix:**
  - Use `align-items:stretch` on the three cards.
  - For X and Bluesky, show the image at the network's real crop (16:9, the full card width), centered on the subject rather than the top.
- **Where:** `components/previews/PreviewMedia.tsx`, `Preview.tsx`.

**11. Composer: the header and actions are weak.**
- **Problem:** The title "Edit post" with "Draft" as the subtitle is generic. The empty text area takes most of the first screen. "Save draft" is a bare text button and is easy to miss next to the primary "Schedule · Thu 09:00".
- **Fix:**
  - Title the page with the state: "Draft · not scheduled".
  - Give the text area a min-height of 160px that grows with content, instead of a fixed large box.
  - Make Save draft an outline button at the same 40px height as Schedule.
- **Where:** `components/compose/Composer.tsx`, `PublishButton.tsx`.

**12. Type scale: too many near-identical sizes.**
- **Problem:** checks.json shows 8 to 11 font-size/line-height pairs per screen, including 13/18, 13/18.57, 13/19.5, 15/21 vs 15/22, and 11/11. These near-duplicates make rows look slightly misaligned from one screen to the next (History vs Agenda).
- **Fix:** Collapse to 6 steps: 11/14, 12/16, 13/18, 15/22, 16/22 (Work Sans) and 28/32 (Fraunces). Remove 13/18.57 and 13/19.5, which come from the `leading-[1.4286]` and `leading-normal` defaults. Merge 15/21 into 15/22.
- **Where:** the `t-*` utilities in `styles.css`.

## 4. Keep these in a redesign

- **The failure workflow.**
  - The Agenda "Needs attention" panel has inline Fix image and Retry, and the sidebar Agenda badge counts the same items.
  - History rows for failed posts carry the fix in the row.
  - Neither reference shows anything comparable for failures.
- **The calendar summary line.** "14 posts this week · 3 published · 1 failed · 1 publishing · Times in UTC" gives you the week's health at a glance. Postiz has no equivalent.
- **The left status border on calendar cards** (moss, rust, blue, ochre). It scans faster than Postiz's uniform tiles.
- **Explicit time zones everywhere** ("Times in UTC", "Mar 13, 13:00 planned"). Buffer and Postiz leave the zone implied.
- **The review page as a real client tool.** It has per-network previews, a viewed count ("1 of 3 viewed"), "Next version" on phone, comments, and approve with a name instead of a login. Buffer's approval card is nicer to look at but shows less.
- **The warm, distinct identity.** Fraunces display headings, the paper background (#f4ecdd) and the sea-blue primary give J-Post a recognizable look. Postiz's dark purple and Buffer's generic SaaS white both lack one. Contrast passes across all 22 screen captures, with zero failures.
- **The phone build.** It has zero overflow and zero tap targets under 44px across every phone capture. The composer's "tightest limit" counter for X with the other networks collapsed is also worth keeping.
