# Round 3 break-it audit 2: Calendar, Agenda, History

Scope: Calendar (month, week, phone list), Agenda, History, the filter popover, block and row menus, drag, Select mode and bulk bar, J/K keys, empty and loading states, 1440, 1280, 1024, 390 and 360 wide. Run with the throwaway `e2e/specs/zz-audit-2.spec.ts` (removed afterwards) against the fake network (`__mode`). Screenshots, accessibility snapshots and metrics are in `e2e/results/ui-audit-2/`; `-v2` files are the first agent's corrected run, `-v3` and `v4.json`/`v5.json` are this run. Paths below are relative to that folder.

Seed facts that matter: 203 posts / 214 copies in one month (200 bulk successes plus 3), 12 failed copies plus 1 unconfirmed, 12 accounts with 40-to-80-character handles, 12 groups (one with an 80-character name), a 300-character URL and a 280-character handle, Arabic/Hebrew and CJK/ZWJ-emoji text, America/New_York for the DST cases (2027-03-14).

Caveat: `calendar-phone-menu-v3.png` and `calendar-phone-200-v3.json` show garbled text. That is my harness's file encoding, not the app; only the geometry in them is used.

## 1. Findings

Severity: **broken** (wrong data, unreachable action, unreadable), **ugly** (readable but visibly wrong), **rough** (works, costs the user something).

| ID | Surface | Viewport | Sev | Steps | Happens vs expected | Screenshot | Likely cause | Fix |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2-01 | Calendar week header | 1024×768 | broken | Open `/calendar/week` with any posts, sidebar open | Header cells drift from their columns: header lefts 341/418/522/672/776/872/974 vs column lefts 341/434/528/621/715/808/902; Sunday's header ends at x=1079 in a 1024 window (clipped), and Wednesday's header sits over Tuesday's column. Expected: header and column share edges | `calendar-week-align-1024-v3.png`, `v4.json`, `calendar-week-1024-v2.png` | `Calendar.tsx:359` and `:376` use `repeat(7,1fr)` (= `minmax(auto,1fr)`), so the header cells' min-content (weekday, number, "n copies", "+") widens columns; the body also has a scrollbar gutter the header lacks | `repeat(7,minmax(0,1fr))` on both grids, `scrollbar-gutter: stable` on the scroller, drop the "n copies" label under `lg` |
| 2-02 | Calendar month drag across DST | 1440×900, America/New_York | broken | Post at 10:00 on Sat 13 Mar 2027, drag to Sun 14 Mar | Block shows 11:00; the stored `dueAt` moved by exactly 24 h (`dst-month.json`: 1805036400000 = 11:00 EDT). Expected: "a drop keeps the block's time of day", 10:00 | `calendar-dst-month-one-hour-late-v2.png`, `dst-month.json` | `Calendar.tsx:312` adds elapsed ms since midnight to the target midnight; on a 23-hour day that lands an hour late | `new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, min)` from the block's local hours and minutes |
| 2-03 | Calendar week drop across DST | 1440×900, America/New_York | broken | Drag a block to the 10:00 line of Sun 14 Mar 2027 | Lands at 11:00 (`dst-week.json`, same `dueAt`). Expected: the slot under the cursor | `calendar-dst-week-one-hour-late-v2.png`, `dst-week.json` | `Calendar.tsx:352` computes `day.getTime() + hours*3_600_000`; the grid draws rows by `getHours()` (`:349`), so the two disagree on a DST day | Build the target with local `setHours(h, m)` instead of adding milliseconds |
| 2-04 | Calendar block menu "Cancel" | 1280×800 | broken | One post scheduled for tomorrow 09:00 on account A and the day after 09:00 on account B. Open the first block's menu, Cancel | Both departures cancelled (`cancel-groups.json`: both publications `cancelled`), second block vanishes too; no confirmation, no undo. Expected: only the block clicked, or a confirmation that names "2 copies on 2 days" | `calendar-cancel-both-groups-v2.png`, `cancel-groups.json` | `PostActions.tsx:101` calls `api.cancel(first().postId)` for the whole post, though the menu belongs to one time group | Cancel the group's publications only (or confirm with the count and days) |
| 2-05 | Calendar week, simultaneous and dense posts | 1280 and 1440 | broken | Five posts at 10:00 tomorrow; or the 203-post seed, then "+168 more" | All blocks share the same `top`, left and width, so only the last is visible and clickable. The facts line says 5 posts, the grid shows one. With the 168-post day nothing is readable or reachable | `calendar-five-same-time-v2.png`, `calendar-200-week-1440-v2.png` | `Calendar.tsx:395` positions each block absolutely by `top` only, no lanes | Lane layout (split the column into N lanes) and collapse beyond 3 lanes into a "+N" chip that opens Agenda for that hour |
| 2-06 | Calendar week hour range | 1440×900 | ugly | One post at 00:00 or 23:59 in the week | The grid grows from 06:00–22:00 to 00:00–24:00 (24 rows, ~1200 px) for one post; the 23:59 card hangs below the last rule | `calendar-midnight-bottom-v2.png`, `calendar-200-week-1440-v2.png` | `Calendar.tsx:343-347` takes min and max over every block in the week | Keep 06–22 and render out-of-range posts in a thin "earlier" or "later" strip |
| 2-07 | Calendar filter, one account | 1024×768 | ugly | Filter to one account where a block has 12 copies | The block still shows 12 dots and 12 marks, and the facts line says 12 copies; expected only the matching copy | `calendar-filter-one-account-v2.png` | `Calendar.tsx:129` filters blocks (`some`) but keeps `b.copies` whole | Map each block to its matching copies and drop blocks with none |
| 2-08 | Filter popover | 1024, 390, 360 | ugly | 12 groups, one named with 80 characters; open Filter | Popover is 862 px wide at 1024 and cut at the right edge at 360; first screen is only groups, Accounts and State sit below 12 rows | `calendar-filter-many-1024-v2.png`, `calendar-filter-phone-360-v2.png`, `calendar-filter-phone-390-v2.png` | `popover.tsx:82` uses `w-max`; `CalendarFilter.tsx:96,109` names have no `truncate`/`min-w-0` | `w-80`, `min-w-0 truncate` on names with a `title`, cap Groups at ~4 rows with "Show all" |
| 2-09 | Filter on Agenda | 1024×768 | rough | Filter to one account in Calendar, switch to Agenda | Agenda shows all 203 posts, no indicator that a filter is stored. The code comment promises it holds across Month, Week and Agenda | `agenda-filter-not-carried-v2.png` | `CalendarFilter.tsx:32` comment vs `Agenda.tsx`, which never calls `loadFilter` | Apply the filter in Agenda with a "Filtered" chip, or correct the comment and clear on leaving Calendar |
| 2-10 | Calendar error banner | 1024×768 | rough | Drag a block to a past day; then press Next twice | "That time has already passed" stays over January 2027 (`v4.json` alerts = 1 after two moves). When it appears the grid is pushed down 32 px (top 148.8 → 180.8), changing the row heights and "+N more" counts | `calendar-error-two-months-later-v3.png`, `calendar-month-error-shift-v3.png` | `Calendar.tsx:106,451`: state cleared only in `dragStart`/`drop`; the `<p>` sits above the grid in the flex column | Use `toast()` as `PostActions.tsx:13` does, or clear in `step`/`today` and reserve the line |
| 2-11 | Calendar month in URL | 1024×768 | rough | Press Next once, reload | Back to "November 2026"; Back from Week after "+N more" cannot return to the month. Links to a month are impossible | `v4.json` (`titleAfterReload`) | `Calendar.tsx:88` keeps the anchor in a signal | `/calendar/:view?at=YYYY-MM-DD` |
| 2-12 | Touch targets, phone Calendar and Agenda | 390×844 | ugly | Open `/calendar` on a phone with posts | Block "…" is 20×20 (`phone-200-v3.json`), agenda row "…" 28×28; "Open" and "Delete post" in Drafts are text links ~16 px high; 398 controls under 44 px on one phone screen | `calendar-phone-390-v2.png`, `phone-200-v3.json`, `v5.json` | `PostActions.tsx:120` sets `size-5!` for non-inline; draft links in `Agenda.tsx:197-198` | `[@media(pointer:coarse)]:size-11` on the trigger, or make the whole row a tap target; give draft links `py-2` |
| 2-13 | Agenda page width | 390 and 360 | broken | Failure or post with a 300-character URL or a 280-character handle | Page scrolls sideways: `docW` 615 at 390 (3912 with the 280-character handle). The Needs-attention card and day cards are cut at the right edge; the bulk bar still fits but sits on a 3933-px-wide page | `agenda-390-top-v3.png`, `agenda-ambiguous-390-v2.png`, `agenda-bulk-bar-360-v2.png` | `Agenda.tsx:282` has no base grid column (`lg:grid-cols-…` only), so the implicit `auto` track grows to min-content; excerpts and handles (`:138,157`) have no break rule | `grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_320px]`; `[overflow-wrap:anywhere]` on excerpt and handle |
| 2-14 | Unconfirmed resolver on a phone | 390 and 360 | broken | A copy in `unconfirmed` (fake `timeout-after` + `readback:down`) with a long handle | The only way to resolve it ("Paste the live post URL" and "It was published") is off-screen to the right | `agenda-ambiguous-390-v2.png` | Same cause as 2-13; `PublicationItem.tsx:68-77` row has `flex` with a `shrink-0` button and no wrap | Wrap the form (`flex-wrap`), stack at `<sm`, fix 2-13 |
| 2-15 | Needs-attention cap and count | 1440×900 | rough | 13 failed copies plus 1 unconfirmed | Sidebar badge 14, page header and card say 11, rail says "11 failed" (includes unconfirmed); no "more" link, the other 3 are only in History | `agenda-attention-1440-v2.png`, `agenda-bulk-future-partial-v2.json` | `Agenda.tsx:243` `failed().slice(0,10)`; `:315` label "failed" | Show "+N more in History" and count what is listed; label the rail "need attention" |
| 2-16 | Failed posts in Drafts | 1280×800 | rough | Any post whose copies all failed | The post is in Needs attention and in Drafts ("Drafts 16": 12 failed + 4 real), each with "Delete post" and a checkbox in Select mode | `agenda-1280-full-v3.png`, `agenda-bulk-future-partial-v2.json` | `DeletePost.tsx:9` `isDraft` treats all-failed posts as drafts | Show them in Drafts only with a "Failed" label, or list only never-scheduled posts |
| 2-17 | Rate-limited copy | 1280×800 | rough | Fake `rate-limit`, `retryInMs: 600000`, attempt 1 done | Row shows an ordinary scheduled chip at 11:56 with no hint; the sidebar's Next departure says "Rate limited" | `agenda-1280-full-v3.png` | `Agenda.tsx:110` `case "scheduled"` only handles `needs_reconnect` | Chip note "retrying 11:56" when `attemptCount > 0` |
| 2-18 | Shift+click range | 1280×800 | rough | Drafts → Select; tick the first, Shift+click the fourth | Only the two ends are ticked (2 of 4); `audit.md` promised ranges | `agenda-shift-range-only-endpoints-v2.png` | `Agenda.tsx:191` plain `onChange` toggle | Track the last ticked id and toggle the slice on `shiftKey` |
| 2-19 | Bulk "Schedule selected" | 360×740 | rough | Select a good draft and a 501-character one, past date, then future date | Past date is accepted by the field and rejected by the server twice with two identical lines and no draft names. With a future date one draft scheduled, the sheet stays open and says "Fix the highlighted channels before scheduling" though nothing is highlighted | `agenda-bulk-past-360-v2.png`, `agenda-bulk-future-partial-v2.png`, `agenda-bulk-future-partial-v2.json` | `Agenda.tsx:53` pushes `messageOf` without the post; `:83` has no `min` | Prefix each error with the draft's excerpt; `min` on the input; word the message for this sheet |
| 2-20 | Agenda "Cancel" feedback | 1280×800 | rough | Click Cancel while the API takes 2 s | Nothing changes for 2 s (button still live, row unchanged), then a failure toast. No confirmation, no undo | `agenda-cancel-pending-no-feedback-v2.png`, `agenda-cancel-failure-toast-v2.png` | `PostActions.tsx:101` fire-and-forget | Disable and show "Cancelling…" while pending; undo toast on success |
| 2-21 | History "Retry" | 360×740 | rough | Failed copy; open its menu; Retry | A new copy publishes (All 5, Published 4), but the failed row still shows Retry; one more click publishes a third time (`history-retry-count-v3.json`: 1 schedule call, row still failed) | `history-360-after-retry-v3.png` | `PostActions.tsx:93-97` offers Retry for every failed copy, never checking for a newer copy on that channel | Hide Retry when a later copy exists for the same post and channel |
| 2-22 | History rows | 360×740 | ugly | Long Mastodon handle, hover-capable device | Handle runs past the card edge with no ellipsis (document 393 px wide); each row has an empty ~50 px gap because the invisible actions wrapper wraps to its own line | `history-360-failed-v3.png`, `history-360-selected-v3.png`, `history-phone-360-v2.png` | `PublicationItem.tsx:107-117`: handle span without `min-w-0 truncate`; actions use `min-w-24` inside a wrapping flex | `min-w-0 truncate` handle; give the actions a fixed corner (grid with `auto` last column) |
| 2-23 | History search past page 1 | 1440×900 | ugly | 222 copies, search the oldest text | Shows "0 copies", all tabs 0 and "No copies match." next to a "Load more" button; the match appears only after loading | `history-search-old-missing-v2.png`, `history-search-old-after-load-v2.png` | `History.tsx:34-38` filters the loaded page only | Say "Searched 200 of many. Load more" or search server-side |
| 2-24 | Loading under latency | 390×844, 2 s | rough | Open Calendar, Agenda or History with 2 s API latency | At 900 ms the screen is the top bar and the words "Loading…": no title, no controls, no skeleton; the page jumps in whole | `loading-calendar-900ms-v3.png`, `loading-agenda-v2.png` | `App.tsx:74` one `Loading` fallback for every page | Page-level fallback that keeps `PageHeader` with the title and a quiet body |
| 2-25 | Week day header text | 1280×800 | ugly | A day with one copy | "1 copy" wraps onto two lines under "Sat 2" and the "+" shares the row; with two digits the cell grows | `calendar-week-newyear-v3.png`, `calendar-one-week-v2.png` | `Calendar.tsx:363-368` flex with `items-baseline` and no `whitespace-nowrap` | `whitespace-nowrap`, or show the count as a badge only |

Counts: 7 broken, 7 ugly, 11 rough (25 findings).

Held up (not findings): five posts in a month cell show one block and "+4 more" (correct count); 23:59 and 00:00 land in their own day columns; the phone day list keeps day boundaries for 7 posts; scheduled copies on a needs-reconnect account say "needs reconnect" in the chip; the unconfirmed form text is clear; J/K/X work on Agenda (J twice reached the reconnect failure, X ticks only while Select is on, 17 J presses stayed in view); Next during 1.5 s latency keeps the old month on screen rather than blanking; past drop and refused drop both put the block back and report a reason; a failed deletion on History shows its error inline; Escape and focus return on the "…" menu work.

Not proven: whether the empty "0 posts" in December during a 1.5 s fetch is the real result or a pre-load state (December was empty in the seed).

## 2. Motion

Existing motion in scope (read from `styles.css`, measured in `keyboard-motion.json` and `v5.json`): "Move to" dialog 180 ms `--ease-out` on `opacity`, `translate` (8 px), `scale` (.98); the sheet 250 ms `--ease-drawer`; buttons `transition-[background-color,color,scale] 100ms ease-out` with `active:scale-[.97]`; the row-actions reveal has `transition: all 0s` (instant). Overlay exits are being fixed separately and are not reported.

### Existing motion: remove-animations gate

| Where | Today | Gate branch | Verdict |
| --- | --- | --- | --- |
| Calendar month and week navigation, Agenda J/K focus | no animation | keyboard and 100+/day | Keep still |
| Row-actions reveal `styles.css:144-148` | instant opacity 0 → 1 on hover/focus-within | tens/day hover | Keep instant. A fade would lag the pointer; no layout shift occurs |
| Dialog "Move to" opened from the keyboard (`agenda-keyboard-move-dialog-v2.png`, 3 animations of 180 ms) | 180 ms fade, 8 px rise, scale .98 | occasional, spatial centre | Keep; stays under 300 ms |
| Button press `button.tsx:6` | 100 ms `ease-out`, scale .97, off under `motion-reduce` | feedback | Keep |
| Drag state `Calendar.tsx:251` | `opacity-60` on drag and while pending, no transition | feedback; see opportunity 2 | Keep, add a short return |

### Improve-animations categories (existing motion)

| Category | Finding | Values |
| --- | --- | --- |
| Accessibility | Reduced motion sets `transition-duration: 0s` on dialog, sheet, tooltip and backdrops (`styles.css:293-300`; `v5.json` reduce: `0s`, 0 animations). The toast keeps a 200 ms fade; the round-2 plan says "only fades". The same surface fades or snaps depending on the component | Under reduce: `opacity 120ms ease` on dialog, sheet, backdrop; keep `translate` and `scale` at none. Overlay exit work should use the same rule |
| Purpose and frequency | None found: no motion on navigation or keys | — |
| Easing, performance, cohesion | All tokens (`--ease-out`, `--ease-drawer`) and only `opacity`, `translate`, `scale`; no `transition: all` in these pages | — |
| Interruptibility | Drag is native HTML5; a refused drop snaps back with no bridge (opportunity 2) | — |
| Missed opportunities | See below | — |

### Opportunities (find-animation-opportunities gate)

| # | Where | Property, duration, easing, trigger | Reduced motion | Gate verdict |
| --- | --- | --- | --- | --- |
| M1 | Agenda bulk bar `Agenda.tsx:342-354` (appears on the first tick, vanishes on Clear) | `opacity 0→1` and `translate: 0 8px → 0`, 200 ms `--ease-out`, `@starting-style`, trigger: first selection; exit is instant (one entrance, no child motion) | `opacity` only, 120 ms | Frequency: occasional. Purpose: prevents a jarring change (a toolbar teleports into the bottom of the page). Speed ok. Function ok. **Eligible** |
| M2 | Calendar block after a refused or failed drop (`Calendar.tsx:251`, `:217`) | `transition: opacity 150ms var(--ease-out)` on the block so `opacity-60` → 1 eases back when `pending` clears; no transform, since the block changes parent | same (opacity is allowed) | Occasional (failure path). Purpose: state indication. **Eligible**, tiny |
| M3 | Agenda chip `publishing → ✓` swap (`Agenda.tsx:97-114`) | New `<em>`: `opacity 0→1` 150 ms `--ease-out` via `@starting-style`; no movement | none | Occasional, live. Purpose: state indication, promised in `audit.md` (200 ms crossfade). **Eligible** |
| M4 | Cancel pending state (2-20) | `opacity .6` on the row, 100 ms `--ease-out`, while the request runs | none needed | Feedback. **Eligible**, belongs to the 2-20 fix |

### Rejected

| Candidate | Why |
| --- | --- |
| Month/week slide on Next/Previous | 100+/day with `←` `→`; keyboard |
| J/K ring moving between rows | Keyboard focus jump; ring is instant by design |
| Rows entering on Load more or on live refetch | Functional list, tens/day; would delay reading |
| Failed/attention row leaving after Retry (list jumps up) | Live data the user acts on; the jump is a layout finding, not an animation |
| Select-mode checkbox reveal in Drafts | Functional control, occasional, shifts text 24 px; an animation adds delay |
| Skeleton shimmer for 2-24 | Pages mostly resolve under 300 ms from cache; a static header (the fix) is enough |
| Filter popover checkbox changes | Counts update instantly; data the user reads |

## 3. Top 10 to fix

1. **2-04** Cancel on one block cancels every departure of the post, silently. Data loss.
2. **2-13 and 2-14** Agenda overflows sideways at 390 and 360, and the unconfirmed resolver goes off-screen. One grid line plus wrapping.
3. **2-02 and 2-03** DST drops land an hour late. Same one-line fix in two places.
4. **2-05** Simultaneous and dense week blocks sit exactly on top of each other.
5. **2-01** Week header misaligned and Sunday clipped at 1024.
6. **2-21** Retry stays on a failed History row after a successful retry (double publish).
7. **2-16 and 2-15** Failed posts listed as Drafts with Delete; attention list capped at 10 with a mismatched count.
8. **2-23** History search says "No copies match" while a match is one click away.
9. **2-10** Calendar error banner persists across months and shifts the grid.
10. **2-19** Bulk schedule errors have no draft names and misleading copy; past dates accepted (with 2-18 shift range).

## Parent verification (2026-11-10)

Checked at `cf67981`: 2-01 (`calendar-week-align-1024-v3.png`: header cells drift from the columns, Sunday clipped), 2-02 (`Calendar.tsx:312` adds the block's elapsed ms since midnight to the target day's midnight, so a 23-hour day lands an hour late), 2-04 (`PostActions.tsx:101` cancels the whole post from one block's menu), 2-05 (`calendar-five-same-time-v2.png`: one block visible for 5 copies), 2-10 (`calendar-cancel-both-groups-v2.png` still shows "That time has already passed" from an earlier drag), 2-13 and 2-14 (`agenda-ambiguous-390-v2.png`: the attention card and the resolver run off the right edge; `Agenda.tsx:282` has no base grid column), 2-21 (`PostActions.tsx:93-97` offers Retry on every failed copy). All confirmed.
