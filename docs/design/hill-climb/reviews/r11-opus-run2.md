I reviewed every J-Post screenshot (desktop, phone and the three open states), all the Postiz and Buffer images, checks.json, and the relevant source. The checks find no contrast failures, no overflow, no small tap targets and no cut-off essential text. What holds J-Post back is information design, not compliance. The biggest gap is that week-view cards never say where a post is going.

## 1. Category scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.6 | 6.6 | 7.8 |
| Typography | 7.8 | 6.4 | 7.5 |
| Color and contrast | 8.0 | 5.8 | 7.8 |
| Spacing and layout | 7.0 | 6.8 | 7.8 |
| Consistency | 7.4 | 5.8 | 7.8 |
| Iconography | 6.8 | 7.4 | 8.5 |
| Clarity of state and information | 8.5 | 4.5 | 5.5 |
| Mobile | 7.6 | not shown | not shown |
| **Overall** | **7.6** | **6.2** | **7.5** |

**Postiz** (dark theme only):
- **Consistency:** two different navigation models appear across the shots (a left icon rail, and centered top tabs).
- **Color:** purple and pink compete with each other, and the grey text on dark is weak.
- **State:** calendar cards show a "Personal" label or a color bar, but never scheduled, published or failed.
- **Iconography:** this is its strength. Every card and channel row carries an avatar with a network badge.

**Buffer** (light theme only):
- **Polish:** the staged marketing shots are the most polished of the three, with consistent avatar-plus-network tiles and clear filters.
- **State:** calendar cards show only unlabeled colored tag bars. State is only explicit in the approval shot (Approve post / Reject).
- **Hidden categories:** neither product shows failure handling, settings or phone layouts.

## 2. Per-screen scores

| Screen | Desktop | What holds it back | Phone | What holds it back |
|---|---|---|---|---|
| calendar-week | 7.2 | Week cards show no account or network at 1440. Titles are cut to 2–3 lines (11 cuts). "+1 at 09:00" floats as bare text. | 7.4 | The Publishing card has a grey fill and a dead strip. The New post button (FAB) covers the "Tomorrow" card. |
| agenda | 8.2 | "Scheduled" repeats on every row, which adds noise and nothing else. | 8.0 | The FAB sits over the "Drafts · 4" row. |
| composer | 7.0 | About 330 px of empty editor between the text and the image. Two of four destinations are hidden behind "+2". Four counters show where one would do. | 6.7 | The first thing on screen is "› Drafts 6", not the editor. Labels end in "…". |
| history | 7.8 | The left edge jumps between rows with and without a thumbnail. The "2 accounts ⌄" control is tiny. | 7.6 | The FAB covers row ⋯ menus. |
| accounts | 7.0 | Rows use mixed name formats. There is no connection health or expiry. The group card leaves the right half empty. | 7.2 | "Jordan Ellis" appears twice with no network next to it. The pencil icon floats away from "Launch channels". |
| settings | 7.6 | A 640 px column with about 560 px of empty space beside it. Notes are 11 px grey. "Delete account" is not separated from the rest. | 7.6 | Fine, just plain. |
| review | 8.4 | The name field label is tiny. The comment button stays disabled with no hint why. | 8.0 | It is long, but the order is right. |

## 3. Problems ranked by impact

### Quick wins

**1. Publishing state looks disabled (calendar, desktop and phone).**
- **Problem:** the `publishing` style is `bg-primary/15`, which turns grey-blue on cream. It reads as selected or inactive at the moment the user most wants reassurance. On phone the card keeps an empty strip about 30 px tall.
- **Fix:** use `bg-sea-soft` (#e3eef6) or plain `bg-card` with the 3 px `border-l-primary`, and keep the solid "Publishing" chip as the single signal. Remove the minimum height on the phone card.
- **Source:** `pages/Calendar.tsx:45` (`EDGE.publishing`).

**2. Preview rows tell accounts apart only by a 10 px badge (composer).**
- **Problem:** the rows read "jordan.bsky.social", "jordan.makes" and "jordan.makes.studio", and the chip above says "jordanmakes". jordan.makes (Threads) and jordanmakes (X) differ by one dot, so it is easy to edit the wrong version.
- **Fix:** label each row "Threads · jordan.makes", and put a status on the right ("Fits" in faint text, or the error). Also drop the duplicated "X X" in the preview header and keep only the logo.
- **Source:** `components/previews/PreviewColumn.tsx:106`, `previews/Preview.tsx`.

**3. Destinations are written twice and partly hidden (composer "To" row).**
- **Problem:** two chips plus "+2", then a plain line "X · Bluesky · Threads · Instagram". Where a post goes is the most consequential choice, and half of it sits behind "+2".
- **Fix:** show all chosen accounts as compact chips that wrap (four chips about 150 px each fit in 600 px) and delete the duplicate text line. Collapse to "+N" only above 6 accounts.
- **Source:** `components/compose/Composer.tsx`, `AccountPicker.tsx:158`.

**4. "+1 at 09:00" overflow markers look like captions (calendar week).**
- **Problem:** they are 13 px muted text under a card. Nothing suggests they open the hidden posts.
- **Fix:** make them a 22 px pill with `border-control`, `rounded-field`, text "+1 · 09:00" and a hover state, aligned to the card's left edge.
- **Source:** `pages/Calendar.tsx`, week column renderer.

**5. Failed counts are styled differently by screen (calendar, agenda).**
- **Problem:** "1 failed" is red on phone but dark underlined on desktop. On Agenda, "2 need attention" is not a link at all.
- **Fix:** use `text-rust-ink` with an underline on every failed or attention count, linking to History filtered to failed (or `#attention-heading`).

**6. The "Next departure" card is cut off on every screen (sidebar).**
- **Problem:** "Behind the scenes: our …" is truncated (the first entry in truncatedText on all desktop screens). The sidebar also shows "Jordan Ellis" twice, at the top and in the footer.
- **Fix:** use `line-clamp-2` on the title, and remove the name from the header (keep "Personal workspace").
- **Source:** `components/Sidebar.tsx:169`.

### Larger changes

**7. Week cards hide where each post goes (calendar-week, desktop).**
- **Problem:** the account stack is `sr-only` below the `2xl` breakpoint, so at 1440 no card shows a network or account. "Published" alone does not say whether it went to X or Instagram. Both Postiz and Buffer put an avatar with a network badge on every card.
- **Fix:** always render `AccountStack max={3} size="sm"` in the card header. When the column is under 170 px, shorten the state chip to its dot, since the left border already carries the state color, and keep the word in the tooltip.
- **Source:** `pages/Calendar.tsx:405–407`.

**8. Week cards cut titles too hard (calendar-week).**
- **Problem:** 13 px text in about 140 px columns gives cut titles like "Q2 launch announcement : the new…".
- **Fix:** raise the hour height from about 54 px to 64 px so a 1-hour card fits 3 full lines. Also auto-collapse the sidebar to its icon rail on Month and Week, which frees about 190 px, or 27 px per column.
- **Source:** `pages/Calendar.tsx:412`, plus the sidebar collapse state.

**9. The composer wastes its main area.**
- **Problem:** the editor stretches to fill the column, so the attached image sits about 330 px below the text. Four counters ("Instagram 2070 left") compete with the text.
- **Fix:**
  - Let the editor grow with its content, starting at 160 px.
  - Place the media row 12 px under the text.
  - Show only the tightest counter ("X · 150 left"), plus "3 others fit" or the error.
- **Source:** `components/compose/Composer.tsx`.

**10. The phone FAB covers content while scrolling (calendar, agenda, history).**
- **Problem:** `fab-clear` only pads the end of the page. During a scroll the 56 px button covers card ⋯ menus and rows.
- **Fix:** move New post into the phone top bar as a 44 px icon button beside Search, or reserve a 72 px right gutter on cards. Do not use a scroll listener.
- **Source:** `styles.css:215`, `components/PageHeader.tsx:34`.

**11. Accounts do not show their health, and names are inconsistent.**
- **Problem:** X and Threads rows show the handle as the name, while Bluesky and Mastodon show a display name. Phone shows "Jordan Ellis" twice. Nothing says a connection is about to expire or when an account last posted, and a dead token is the main cause of silent failure.
- **Fix:** use one format everywhere: display name first, then "Network · @handle". Add a right-hand status: "Last post 2 d ago" in faint text, or an ochre "Reconnect by Mar 20" chip.
- **Source:** `pages/Accounts.tsx`, `components/AccountsBoard.tsx`.

**12. The phone composer opens on drafts, not the editor.**
- **Problem:** "› Drafts 6" sits above the editor. "Customize for…" and "Get approval…" add ellipses that promise dialogs.
- **Fix:** move Drafts into the header's ⋯ menu so the editor comes first. Rename the buttons to "Customize per account" and "Request approval".
- **Source:** `components/compose/CopyTabs.tsx:42`, `components/ReviewPanel.tsx:161`.

## 4. Keep these (better than both references)

- **Failure handling:** the Needs attention card names the network's exact error ("Instagram rejected the image: aspect ratio must be between 4:5 and 1.91:1") and offers Fix image, Retry and ⋯ inline. Neither reference shows any failure handling.
- **State vocabulary:** every item has a state word, a color and a left edge, with 0 contrast failures. Scheduled, published, failed, publishing and needs approval can be told apart at a glance. Buffer's unlabeled tag bars and Postiz's "Personal" labels cannot do this.
- **Buttons that state the commitment:** "Schedule · Thu 09:00", with "Times in UTC" on every time view.
- **"Tightest limit" preview:** it shows the version most likely to break first.
- **The public review page:** real per-network previews, Instagram's image-first layout, and "Approve all 3 versions". This is more honest than Buffer's single "Approve post".
- **A real phone design:** a day strip with a red dot on the failed day, past days collapsed, a sticky schedule bar, and no tap targets under 44 px.
- **A small type system:** 5–6 size pairs per screen. The Fraunces title with the wave rule and the warm sand palette give J-Post an identity apart from the purple-SaaS look.
- **Non-Latin text:** Japanese wraps cleanly in the calendar and history.
