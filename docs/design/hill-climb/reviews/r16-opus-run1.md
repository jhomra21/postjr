I scored J-Post 7.9 overall, ahead of Buffer (7.4) and Postiz (6.4). The automated checks found no contrast failures, overflow, overlaps or small tap targets, and nothing essential cut off. What holds J-Post back is mostly a few wrong or wasteful details, not its structure.

Two limits on this review:
- My context could only hold 10 images at a time, so I re-opened screens several times and worked from notes. The findings below that point to a source file I checked in the code. The others come from those notes, so check them against the screenshots before acting on them.
- The references are cropped marketing shots. Postiz shows only dark theme, and neither reference shows a phone screen.

## 1. Scores by category

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.8 | 6.2 | 7.6 |
| Typography | 8.0 | 6.0 | 7.4 |
| Color and contrast | 8.4 | 6.0 (dark; purple accent competes with content) | 7.5 (pastel tag bars carry no meaning) |
| Spacing and layout | 7.4 | 6.3 | 7.8 |
| Consistency | 8.0 | 6.5 | 7.6 |
| Iconography | 7.6 | 6.8 | 8.0 (network logo plus avatar badge everywhere) |
| Clarity of state and information | 8.6 | 5.8 (few state words in the shots) | 6.4 (no visible scheduled/published/failed states; Approve/Reject only) |
| Mobile | 7.6 | not visible | not visible |
| **Overall** | **7.9** | **6.4** | **7.4** |

Why the references score where they do. Buffer's photo-led calendar cards and channel logos look polished. But in its calendar it is impossible to tell what is scheduled, published or failed, and its colored tag dots look like states. Postiz is dense and dark, with purple used both for the brand and for selection, and its post cards are hard to scan.

## 2. Per-screen scores

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 7.6 | 7.7 | The desktop day columns are only 131px wide (checks.json), so every card cuts the post at 3–4 lines. On the phone the stats line under the title wraps to two lines. |
| agenda | 7.8 | 8.0 | The text column at 1440 is only 318px (218px on some rows), so posts stop at 2 lines while the right side of the screen sits empty. |
| composer | 7.9 | 7.0 | On the phone, "Saved Fri Nov 13" is a wrong date (the seeded clock is Mar 12, 2031), recipient chips take one line each, and the counter says "Tightest limit". |
| history | 7.5 | 7.8 | In the "Deliveries by account" panel, "· 2 failed" breaks onto its own line with a stray leading dot. The recipient column switches between an avatar stack and a single avatar with a handle, so the column edge is ragged. |
| accounts | 8.1 | 8.3 | A 720px list in a 1440 window leaves about 250px blank. "Add an account" lists networks that are already connected without saying a second account is allowed. |
| settings | 8.0 | 8.2 | Profile shows the name with no edit action next to it. Otherwise this is the cleanest screen. |
| review | 8.2 | 8.1 | One form with the thread above it, as the design rules ask. At 1440 the column is narrow and centered, with nothing to tie the post preview to the decision. |

## 3. Problems ranked by impact

### Quick wins

1. **The composer shows a wrong saved date (phone and desktop, "Saved Fri Nov 13").**
   - What is wrong: line 61 of [Compose.tsx:61](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Compose.tsx:61) calls `savedLabel(props.post.updatedAt, new Date())`, so it reads the browser's clock. Everything else reads the app's clock (`session.now()`, the `now` prop in `DraftsRail`).
   - Why it matters: in a scheduler, a date the user doesn't recognize breaks trust. It also makes the screenshots differ from run to run.
   - Fix: pass the same `now` that `DraftsRail` receives.
2. **The character counter says "Tightest limit: X · 150 left" (composer, both widths).**
   - What is wrong: this breaks the copy rule in DESIGN.md, which names "X limit · 150 left" as the right form and "Tightest" as the wrong one.
   - Fix: in [Counter.tsx:47](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/Counter.tsx:47), render `${NETWORK_LABELS[n]} limit ·`.
3. **The failure link in History's account panel ("· 2 failed") breaks onto its own line with a stray dot.**
   - What is wrong: the `<li>` uses `flex-wrap`, and the "·" sits inside the failure button. When the button wraps under jordan.makes.studio, the line starts with "·", which breaks the rule that a separator wraps together with the item after it.
   - Fix: in [History.tsx:110-131](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/History.tsx:110), drop the "·" from the button and render it as a separate `<span aria-hidden>` that only shows when the button is on the same line. A simpler fix is to always put the count under the handle, with `basis-full pl-9` on the failure button so its text lines up with the handle.
4. **The next-post card at the bottom of the desktop sidebar cuts the post to about 20 characters.**
   - What is wrong: checks.json shows a 618px-wide string clipped to 168px, on all 10 desktop screens.
   - Why it matters: "Behind the scenes: our release che…" doesn't tell the user which post is next.
   - Fix: in [Sidebar.tsx:171](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Sidebar.tsx:171), replace `truncate` with `line-clamp-2` and keep the time and network marks on a line of their own.
5. **The phone calendar's stats line wraps to two lines.** A fact line split across two lines reads as two separate items. Shorten it to the counts that matter ("6 scheduled · 1 failed") and move the rest into the fold, or allow wrapping only between whole items using `whitespace-nowrap` on each fact. The fix belongs in the shared `Facts` component, not on this one page.
6. **Two nearly identical type pairs (15/22 and 16/22).**
   - What is wrong: both appear on most screens and differ by 1px. Pages are under the limit of 7 pairs (4–6 each), but on desktop 13/18 holds 54–85 elements while 15/22 and 16/22 split the middle tier.
   - Fix: map `t-head` and `t-task` to a single 15/22 pair in [styles.css](/C:/Users/jhonr/Documents/j-post/apps/web/src/styles.css), keeping the weight difference.
7. **Recipient chips on the phone composer take one line each.**
   - What is wrong: the chips in `phoneRow` use `wrap-anywhere` with `max-w-full`, so long handles stretch every chip to full width, and four recipients use four lines.
   - Fix: in [AccountPicker.tsx:97](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/AccountPicker.tsx:97), let a chip size to its content (remove `max-w-full` from short-handle chips, or set `max-w-[calc(50%-4px)]` with the handle allowed to wrap inside the chip). Two chips per line halves the height. Recheck at 390 with the 6-chip case.

### Larger changes

8. **The desktop calendar day columns are too narrow (131px).**
   - Why it matters: every card in the week is clamped (8 of 9 cut-off items in checks.json), and the calendar is the home screen.
   - Fix: at 1440, collapse the sidebar to icons on the calendar page only, or move the aside next to the week grid into a fold. Either one gives about 170px per column, which also crosses the 170px point where Scheduled and Published keep their words.
9. **The agenda and history text columns at 1440 are 218–318px wide** (`p.t-task` clientWidth in checks.json). Posts stop at 2 lines while the page has space to spare.
   - Fix: in `PostEntry`'s anatomy (the shared part, not the page), give the words `minmax(0, 1fr)` and move the state and accounts into a fixed 200px footer column on wide screens. Aim for a column of about 560px and a 3-line clamp.
10. **The History recipient column is ragged.** Rows with several recipients show an avatar stack, a chevron and "handle +1". Rows with one recipient show an avatar and a handle. The state pill then moves sideways from row to row.
    - Fix: always use the same compact form (a network-logo stack under 20px plus a count) and give the state a fixed column.
11. **The Accounts page wastes width at 1440.** The 720px list leaves about 250px blank on the right. Either make the default view the board, or put a per-account summary panel next to the list ("posts this week", "last failure", "token expires"), the same pattern as History's panel. Also add "Add another Bluesky account" wording for networks that are already connected.
12. **The Settings Profile row has no edit action.** The name is shown as read-only text with no way to change it, while every sign-in method row has its own action. Add an "Edit" text button on the row so it follows the same per-row action pattern.

## 4. What J-Post already does better than the references

- **States are always a dot plus a word.** Publishing is a solid fill, Scheduled is a quiet tint, and rust is used only for failures. Neither reference can answer "what failed?" at a glance.
- **Failures say what they hide.** Folds and counts name failures first ("Earlier this week · … · 1 failed", "2 failed this week", rust day dots on the phone strip), and each failure links straight to its fixed list.
- **Every post shows where it goes,** at every width, as network marks or chips.
- **The composer never picks a send time for you** ("Choose a time"), and Schedule shows the real chosen time.
- **The client review is one form** (name, comment, then Approve or Request changes) with the thread above it. That is clearer than Buffer's split comment box and Approve/Reject buttons.
- **The type and color system is disciplined.** It uses 4–6 type pairs per screen, has zero contrast failures, and no phone tap targets under 44px. Any redesign should keep that baseline.
- **The phone screens were designed as phone screens.** They have a title first, New post in the top bar, no floating button, and full-width row text.
