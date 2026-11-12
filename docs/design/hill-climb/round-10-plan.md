# Round 10: fix the causes, not the symptoms

Round 9 scores: GPT Sol 8.3 (two runs), Opus 7.4 (two runs, flat at 7.4 to 7.6 since round 3). Buffer 8.6 and 7.9. Reviews: `reviews/r9-*.md`.

Opus's low categories are spacing (7.0), mobile (7.1), iconography (7.1), consistency (7.2) and hierarchy (7.4). Its low screens are Settings (6.2 to 6.8), phone History (6.2), phone Agenda (6.8), the composer (7.0 to 7.3), the desktop calendar (7.0 to 7.4) and the desktop review page (7.0 to 7.2). Each round so far patched the screen a reviewer named, and the next review found the same fault somewhere else. Every problem below traces to one missing part of the system. Fix that part, and every screen that uses it improves.

## Cause 1: a row has no anatomy, so phone rows are wrapped desktop rows

Evidence: `components/PublicationItem.tsx` `PostEntry` is one flex row whose right-hand group gets `max-sm:basis-full` and wraps under the words on a phone. Its `toggle` ("3 accounts ▾") is drawn inside the words' column, so the phone order is: words, meta, a lone chevron, then the avatars and state, which read as belonging to the next post (Opus r9-2 #1, history-390 6.2). The Agenda attention items, the Accounts rows (`pages/Accounts.tsx`, a second indented line for "Connected · 7 scheduled"), the drafts rail and the copy lines each build their own row shape. The Agenda keeps a 52px time gutter and a reserved menu track on a phone, so the words get a narrow column (Sol r9-1 #2).

Fix: one row anatomy with named parts and two layouts, chosen by the row's container width, not by wrapping.
- Parts: `lead` (checkbox, thumbnail), `title` (the post's words), `meta` (time, handle, repeat), `trailing` (accounts, state, actions), `detail` (failure reason, fix actions, per-account lines), `toggle`.
- Wide (container ≥ 30rem): today's fixed right-hand tracks, so states line up in one column. Size the tracks to their content with a cap (the 152px state track leaves a dead strip on History, Opus r9-2 #9). Align the state with the first line of the words.
- Narrow: a header line (time or meta on the left, the action menu on the right), then the words at full width, then one footer line: accounts, state, and the toggle pushed right. Nothing sits on a line of its own unless it is a failure reason or a fix action.
- Use it for History (`PostBlock`, `CopyItem`), the Agenda (rows and the attention items), the drafts rail, and the Accounts rows. On a phone the Accounts row becomes one line: name over handle and network on the left, the state ("7 scheduled" link, or "Reconnect" in rust) on the right. Drop the word "Connected" for healthy accounts.
- Text is clamped once, by the clamp. Pass the full text wherever a `line-clamp` shows it (`pages/Agenda.tsx` 172 and 224, `pages/Calendar.tsx` 393). `excerpt()` is for labels, toasts and aria only.
- The phone Agenda's "Needs attention" starts as a summary: the count, the first item's title and reason on one line each, "Review 2 issues". It expands in place to the full items with Fix and Retry. Its colour and count stay.

## Cause 2: state has no single visual language

Evidence: `ui/badge.tsx` gives each state a different shape and weight. Scheduled is a pale `sea` fill (the faintest, though it is the most common state, Opus r9-1 #5). Held is an outline with a dot, and the rest are solid fills. The same pill shape is also used for counts and "+1 more", which then read as states (Opus r9-1 #4). Healthy accounts say "Connected" in grey, so a broken one does not stand out (Opus r9-1 #7). The badge is `text-xs` (12/16) and the buttons are `text-sm` with Tailwind's leading, which produces the off-scale 13/18.57 and 13/19.5 pairs on every screen (Opus r9-1 #12, r9-2 #10).

Fix:
- One state component with one shape for every state: a 6px dot in the state's colour, then the label in the state's ink, on a quiet tint, all at the same weight. Scheduled sea, Publishing primary, Published moss, Failed rust, Needs approval and Reconnect ochre. Counts ("Published 2/3") use the same component.
- Pills are for states only. "+N more" in the calendar, counts and filters become text or links.
- Accounts use the same component: Reconnect in ochre or rust for a broken account, nothing extra for a healthy one.
- Put the primitives on the type roles: `ui/button.tsx` (`text-sm` and `text-[13px]`), `ui/badge.tsx`, `ui/input.tsx`, `ui/kbd.tsx`, `ui/tabs.tsx`, `ui/dialog.tsx`, `ui/toast.tsx`, `ui/tooltip.tsx`. Add a role in `styles.css` if one is missing, for example `t-control` 14/20 500 for buttons. Target: at most 7 type pairs on any screen in checks.json.

## Cause 3: no page templates, so every page picks its own widths

Evidence: Settings shows one 640px card on a 1440px page (Opus r9-1 6.4, r9-2 6.2). The Agenda's 320px drafts rail and 176px row tracks leave a narrow words column (Sol r9-2 #9). Phone titles are 20px on Calendar and Agenda (`PageHeader` `inline` sets `max-md:text-xl`) and 28px elsewhere (Sol r9-2 #10).

Fix:
- `PageBody` gets the page's template: `list` (main column, plus an optional aside of 280px from lg up), `narrow` (one 720 to 960px column), and `workspace` (the composer). Pages stop setting their own widths.
- Use one phone title size on every page, inline or not: 24/30.
- Settings keeps one section per tab (the owner's choice), and every section is a full panel:
  - Account holds Profile (name, email, verification), Sign-in methods (password, passkeys, GitHub, Google, from the account's providers, each with its state and a link to Security), and a Danger zone card at the bottom with Delete account.
  - "Delete account" leaves the tab row.
  - The "Not verified" badge and the sentence beside it say the same thing; keep one.
  - Section cards use the label-left rows of `SettingRow` at the narrow width, so a short section reads as a complete form, not a stray card.

## Cause 4: previews do not draw the networks' real image geometry

Evidence: `components/previews/PreviewMedia.tsx` `MediaGrid` is a fixed `h-28` (112px) box with `object-cover` for X, Bluesky and Mastodon. A portrait or landscape image becomes a thin dark band, on the review page and in the composer (Sol r9-2 #1, Opus r9-1 #10, r9-2 #11). Only `InstagramFrame` models its network's shape.

Fix:
- Give each network its single-image rule from its own documentation, and verify it there: X, Bluesky and Mastodon each show a single image at its natural shape within a ratio range. Draw that shape. Multi-image grids keep their layouts, but the height follows the width instead of a fixed 112px.
- On the review page, previews are for inspection: an image at its natural shape up to 360px tall, with "View full image". Cards size to their content (`items-start`), not to equal heights.

## Cause 5: the composer shows one list of accounts as two unrelated controls

Evidence: the "To" chips and the copy tabs (`components/compose/CopyTabs.tsx`: All accounts, X, Bluesky…) list the same accounts 56px apart, and a reader cannot tell which one chooses destinations (Opus r9-2 #6). The editor is a fixed tall box that pushes the media and Schedule down (Opus r9-2 #7). Help text (cost, time zone, autosave, shortcuts) sits between the editor and the previews (Sol r9-1 #4, r9-2 #11). Save draft is a bare text button (Opus r9-1 #11).

Fix:
- One row says where the post goes: the To row.
- The editor's heading says which text you are editing: "Shared copy" with a "Customize for…" menu listing the chosen accounts. Tabs appear only for accounts that have custom text: Shared, plus one tab per custom account, each with the custom dot.
- The editor grows with its content (min 160px). Media sits 12px under the text, and the action row follows.
- Delivery details collapse to one summary line ("Times in UTC · X ≈ 2¢") that opens the rest. Autosave state stays visible beside Save draft.
- Save draft is an outline button at the primary's height.
- The phone counter names the tightest limit: "Tightest: X · 150 left".

## Cause 6: the review decision depends on a field the reviewer cannot see

Evidence: Approve and Request changes are disabled until a name is entered. The name field sits below the versions and the conversation. On a phone the hint "Add your name to approve" is plain text. All four r9 reviews rank this first or second.

Fix:
- The name field lives in the decision bar beside the buttons on desktop (about 240px wide).
- On a phone, the first tap on Approve or Request changes without a name opens the bar's name step in place: the field, focused, and the same button to confirm.
- The buttons stay at full strength. A press without a name focuses the field and says why.
- Remember the name for the review link.
- "1 of 3 viewed" and Next version stay.

## Cause 7: the week calendar puts paragraphs into 127px cards

Evidence: `pages/Calendar.tsx` week cards clamp three lines at about 127px. The avatar stack takes room from the words, a later post hides inside an earlier card's "+1 more", and that pill looks like a state (Sol r9-1 #3, r9-2 #3, Opus r9-1 #8, r9-2 #9).

Fix:
- A card is a header line (time, the state dot from cause 2, the account stack), then the title over the full width, two lines, plus a 28px thumbnail when the post has media.
- Scheduled cards drop the pill: the dot and the left border carry it. Other states keep their label.
- Overflow is its own lane under the card, in text: "+1 at 11:30". It opens the day list. The failure count stays in the lane ("+2 · 1 failed").

## Also

- History: say what the counts count. Use "18 deliveries from 10 posts", tabs "All deliveries 18 / Published 16 / Failed 2", and "Deliveries by account".
- The account picker: a "Groups" heading above "Accounts", and a full group says "3 of 3 selected".

## Ownership

- **Builder A (system, rows, calendar):**
  - `styles.css`, `ui/*`, `components/PageHeader.tsx`, `PublicationItem.tsx`, `PostRow.tsx`, `PostActions.tsx`, `Account.tsx`, `Sidebar.tsx`, `DraftsRail.tsx`, `CalendarFilter.tsx`, `ViewSwitch.tsx`, `format.ts`.
  - `pages/Agenda.tsx`, `History.tsx`, `Accounts.tsx`, `Calendar.tsx`.
  - Causes 1, 2, 3 (templates and phone title) and 7, plus History.
- **Builder B (composer, previews, review, settings):**
  - `pages/Compose.tsx`, `components/compose/*`, `components/previews/*`, `AccountPicker.tsx`, `PublishButton.tsx`.
  - `pages/Review.tsx`, `ReviewPanel.tsx`.
  - `pages/Settings.tsx`, `SettingsCard.tsx`, `DeleteAccount.tsx`, `Feeds.tsx`, `ApiKeys.tsx`, `ConnectedAgents.tsx`.
  - Causes 3 (Settings), 4, 5, 6 and the account picker.
  - B uses `Badge` as it is today. A's state component replaces its insides without changing its props.

## Done

- Every screen scores 8.3 or more from both reviewers.
- checks.json keeps 0 contrast, overflow, small tap target and truncatedEssential findings on all 19 shots, with at most 7 type pairs per screen.
- Phone History and Agenda rows show words, then one footer line, with no lone chevron.
