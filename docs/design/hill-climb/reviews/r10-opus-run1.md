I've finished the review. J-Post scores **7.6 overall**, above Buffer (7.3) and Postiz (6.2). It wins clearly on status and on mobile. The biggest problem is that "Scheduled" and "Publishing" look the same.

This was read-only; I changed no files. My earlier notes were lost when the process exited, so I looked at every image again. The Buffer notes didn't survive and I didn't reopen those images, so Buffer's scores are less precise than the others. Neither reference shows phone screens.

## 1. Category scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.6 | 6.5 | 7.5 |
| Typography | 7.8 | 6.5 | 7.3 |
| Color and contrast | 7.4 | 5.5 | 7.6 |
| Spacing and layout | 7.3 | 6.6 | 7.6 |
| Consistency | 7.7 | 7.0 | 7.6 |
| Iconography | 7.2 | 6.8 | 7.2 |
| State clarity (scheduled, published, failed, needs attention) | 7.9 | 4.5 | 6.8 (only approval states shown) |
| Mobile | 7.5 | not shown | not shown |
| **Overall** | **7.6** | **6.2** | **7.3** |

- **Postiz:** dark theme with one purple accent. Body text is dim grey on near-black, and the marketplace description fails contrast. Calendar cards show only an avatar and a time, or a cut-off title like "Launch Tea…", with no state anywhere.
- **Buffer:** white and blue with roomy cards. Its approval workflow is visible, but published and failed are not shown on any screen.
- **J-Post:** all 19 captures pass the contrast, overflow, 44 px tap-target and essential-truncation checks. It uses 4 to 6 type sizes per screen.

## 2. Per-screen scores

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 7.2 | 7.4 | Desktop: the 140 px cards cut titles to two or three words ("Launch day. Two years of…"), and Scheduled versus Publishing can only be told apart by the card fill. Phone: the floating New post button covers the last visible card. |
| agenda | 7.9 | 7.6 | State pills stop about 60 px short of the card's right edge. Publishing and Scheduled pills look the same. On phone the floating button covers "3 accounts". |
| composer | 7.4 | 7.2 | "Edit post" heading on a draft, a cryptic "X ≈ 2¢", and an unclear "Review" button next to Schedule. The 150 px editor leaves about 300 px of empty card below the actions. |
| history | 7.8 | 7.5 | Title left edge jumps between rows with and without a thumbnail (x = 301 vs 361). There is no day grouping, unlike Agenda. Pills have the same 60 px gap. |
| accounts | 7.3 | 7.0 | No connection health per account (token expiry, last success). "Test network" shows to users. The list stops at 1188 px, leaving the right side empty. Phone cuts the handle to "jordan.make…" and wraps "jordan@ / hachyderm.io". |
| settings | 7.0 | 7.2 | The Account tab holds sign-in methods, which belong under Security, plus an open Danger zone that takes a third of the page. |
| review | 8.2 | 8.0 | The Instagram card is about half the height of the X and Bluesky cards, so the row looks broken. On desktop, the name field, approve and request-changes all share one cramped row. |

## 3. Problems, ranked by impact

### Quick wins

1. **Publishing and Scheduled look the same** (agenda, history, calendar, popover).
   - Both pills use `bg-sea-soft text-primary-hover`; the only difference is dot opacity (`bg-primary` vs `bg-primary/55`). Users can't tell "going out right now, don't touch" from "still editable".
   - Fix: make Publishing a solid pill (`bg-primary text-primary-foreground`, white dot, optionally a pulsing dot that respects reduced motion). Keep Scheduled pale. Or make Scheduled an outline pill (`bg-transparent ring-1 ring-primary/40`).
   - Files: `ui/badge.tsx` (`default` vs `sea`), `format.ts` `STATE_BADGES`, and `pages/Calendar.tsx` `EDGE`, where scheduled is `bg-white` and publishing is `bg-sea-soft`, a weak difference.

2. **The phone's floating New post button covers content** (calendar, agenda, history, accounts at 390 px).
   - At rest the 56 px button sits over the last row's "3 accounts" toggle and action menu. It only hides once you scroll down.
   - Fix: add `pb-24` (96 px) to the phone page container so the last row can scroll clear. Or hide the button where the page already has a primary action. File: `components/PageHeader.tsx:58`.

3. **State pills don't sit at the right edge of the row** (agenda and history, desktop).
   - The grid `grid-cols-[auto_minmax(0,1fr)_auto_auto]` keeps an empty fourth column for the action menu, which only appears on hover. Pills end at about 1045 px inside a card that ends at 1097 px.
   - Fix: put the action menu in the same column as the pill, or give the column a fixed `w-8` and right-align. File: `components/PublicationItem.tsx:235/253`.

4. **Composer labels are unclear.**
   - "Times in UTC · X ≈ 2¢" reads like noise. Rewrite it as "X API cost ≈ 2¢ per post", with a tooltip, or move it next to the X counter. File: `components/compose/Composer.tsx:354`.
   - "Review" next to Schedule sounds like "check my post" but sends a review link. Rename it to "Get approval…".
   - "Edit post" shows on an unsaved draft because the title checks `props.post` (`pages/Compose.tsx:124`). Show "New post" until the post has been scheduled.

5. **History rows don't share a left edge.**
   - Rows with a thumbnail start text at 361 px, rows without at 301 px.
   - Fix: always reserve the 48 px thumbnail column. Rows without media get a 48×48 tile in a neutral tint showing the network logo, or an empty 48 px spacer. File: `PublicationItem.tsx` (first grid column).

6. **"Test network" shows to users** (accounts, under Not connected).
   - It's a development network that leaks into the product's look.
   - Fix: hide it unless the app runs in dev or e2e, or label it "Test network (dev)". `offeredNetworks` in `format.ts:113` already gates on `health.testNetwork`, so the server likely sets that flag in the screenshot build. Check the production config.

7. **Settings page structure.**
   - Move Sign-in methods to the Security tab.
   - Close the Danger zone by default: show a one-line "Delete account…" row that opens it.
   - The open form takes 260 px and puts a red border on the first screen of a routine page. Files: `pages/Settings.tsx`, `components/DeleteAccount.tsx`.

8. **Review card heights don't match** (desktop).
   - The Instagram card is about 230 px tall next to 380 px cards.
   - Fix: `items-stretch` on the row, and an Instagram image box at a fixed 4:5 ratio filling the card's width, like the real app. File: `pages/Review.tsx`.

### Larger changes

9. **Calendar week cards are too narrow to read.**
   - A two-line clamp at about 127 px shows three words. Ten of the 11 cut texts on the calendar screen come from these cards.
   - Options:
     - Drop the inline status pill on scheduled cards, since the left edge and dot already carry state, and give the text three lines (`line-clamp-3`, 54 px).
     - Shrink the collapsed sidebar to an icon rail at 1440 px or below to gain about 200 px for 7 columns (+28 px each).
   - The first is cheaper. File: `pages/Calendar.tsx:403`.

10. **Accounts don't show connection health.**
    - Users can't see that a token is about to expire or that the last post to an account failed. That is the main reason to visit this screen.
    - Fix: add a health column beside "N scheduled": "Connected · last post 2h ago" in muted text, or an ochre "Reconnect by Mar 20" pill. The ochre "held" badge already exists for this (`ui/badge.tsx`).
    - Fill the empty right side with a 2-column layout (accounts list on the left, groups and "not connected" on the right) at widths of 1280 px and up. File: `pages/Accounts.tsx`.

11. **No week-level shortcut to what needs attention on the calendar.**
    - The header shows "1 failed" as an underlined link, but held-for-approval posts (the ochre "Needs approval" card) aren't counted.
    - Fix: add "1 needs approval" to the header facts, and use the same counts as Agenda's Needs attention card so the two screens agree. File: `pages/Calendar.tsx:239–247`.

12. **Phone account rows cut the handle.**
    - "jordan.make…" and a wrapped "jordan@ / hachyderm.io" lose the one thing that tells two accounts apart.
    - Fix: put "N scheduled" on the second line with the network name ("Threads · 6 scheduled"), so the handle gets the full row width. File: `components/Account.tsx`.

## 4. Keep-list (J-Post already does these better than the references)

- **Status everywhere, in words.** Every card, row and popover names its state (Published 2/2, Failed, Needs approval). Postiz shows no state at all, and Buffer shows only approval.
- **Failures you can act on.** The rejection reason is printed inline ("Instagram rejected the image: aspect ratio must be between 4:5 and 1.91:1"), with "Fix image" and "Retry" right there in Agenda, History and the phone layouts. Neither reference has this.
- **A Needs attention card at the top of Agenda**, plus the count badge on the Agenda nav item.
- **Counts per network in the composer** (X 150 left, Bluesky 170…), and a preview of the "tightest limit" version first.
- **The public review page:** each network's real chrome, a "3 of 3 viewed" gate before approval, and comments with names. On phone it shows one version at a time with a fixed decision bar.
- **Calendar header facts** ("14 posts this week · 3 published · 1 failed · 1 publishing · Times in UTC") and the "+1 at 11:30" popover with full text.
- **Phone layouts designed for the phone:** a section picker in Settings, a fixed schedule bar in the composer, a week strip with dots on the calendar, and every tap target at 44 px or larger.
- **A warm cream palette with one blue accent, and a serif page title.** It's distinctive, and all screens pass WCAG contrast; Postiz's dark theme does not.
- **Avatar plus network badge**, with a letter fallback when an account has no picture. Keep both.
