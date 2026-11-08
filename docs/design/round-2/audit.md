# Progressive disclosure audit

What a first-time user sees on each page of the shipped phase 1 (`apps/web/src`, commit 09303d7), what overwhelms or hides, and the proposed layering. Layers used throughout:

- **Always**: on the page with no action.
- **On need**: appears when its precondition is met (an account chosen, a time picked, a row hovered or focused, a selection started).
- **More**: one click behind a "More", "Customize" or "Advanced" control, remembered per user.
- **Power**: keyboard, multi-select, drag; never the only way to do a thing.

Frequency tiers for motion follow the `animate` and `find-animation-opportunities` skills: 100+/day gets no animation, tens/day near nothing, occasional surfaces 150 to 300 ms, rare moments carry the delight budget.

## Sign in

Today: mark, "Sign in to J-Post.", a card with Email, Password, primary "Sign in", "Forgot your password?", a full-width "Sign in with a passkey", then GitHub and Google side by side, then a switch to sign up and three legal links. Seven controls for one job.

- Always: email, password, Sign in, "Forgot?" as a text link in the password row, "Create an account".
- On need: the passkey button only when `PublicKeyCredential` exists (it does on every modern browser, but hide it where it cannot work); social buttons only when `health().signIn.*` says so (already).
- Empty state that teaches: the sign-up variant says what J-Post does in one line under the title: "One post, every account, on time."
- Power: `autofocus` on email; Enter submits; passkey autofill (`autocomplete="webauthn"`) so the passkey offers itself in the email field and the separate button becomes a fallback.
- Motion: none. An error message fades in 150 ms; nothing else moves.

## Calendar, month and week

Today: title, a facts line, Previous / Today / Next, Month | Week | Agenda, New post, a "Show" row with one chip per account, the grid. Drag to reschedule exists but nothing says so; the week view hides below `md`. Keyboard does nothing.

- Always: title, facts, the three view links, Today and the arrows, New post, the grid. The facts line is the finding (`x posts, y copies, 1 failed`).
- On need: the account filter row only when two or more accounts exist; with four or more it becomes a Filter popover with checkboxes and a count badge. A hovered or focused block shows a grab handle on the left and an Open arrow on the right. The first time a scheduled block renders, one toast says "Drag a post to move it" (stored as seen). An empty day cell shows "+" on hover; clicking it opens Compose with that day at 09:00 prefilled (`/compose?at=`).
- More: "+N more" (exists) opens the week; a block's More menu: Open, Move to, Duplicate, Cancel.
- Power: `←` `→` previous and next, `T` today, `M` `W` `A` views, `/` focuses search, `N` new post, Enter on a focused block opens it. Dragging stays; a drop that fails snaps back (exists).
- Phone: the day list (exists) gains a sticky month strip with dots per day so the user can jump.
- Motion: none on navigation (tens/day). A successful drop fades the ghost 120 ms; a refused drop returns the block with `transform` over 200 ms `--ease-out`.

## Agenda

Today: facts, segment, New post; Needs attention box; day cards with rows (time, text, chips, View post, Cancel); a right rail with "Next 14 days" counts, "Copies per account" bars, Drafts with checkboxes, bulk delete and an inline bulk-schedule form that expands in place. Empty state is one sentence.

- Always: Needs attention when non-empty, then today and the next days, New post.
- On need: the right rail collapses into the facts line below `lg` (it does); Drafts appear only when drafts exist; the row's Cancel and View post show on hover and focus, and always in the row's More menu; the checkbox column appears after the first long-press or after "Select" in the Drafts header; bulk actions appear in a bar at the bottom once something is selected (shadcn's data-table pattern).
- More: bulk schedule opens a Sheet, not an inline form.
- Empty state that teaches (first run): a card with three steps, each a real control. 1 Connect an account (opens the Add account sheet). 2 Write a post (opens Compose). 3 Schedule it (lit after step 2, points at the When control). Steps tick as the data shows them done; the card leaves once a post is scheduled. Mockup `first-run.png`.
- Power: `J`/`K` move between rows, Enter opens, `X` selects, `Shift+click` ranges.
- Motion: a row that finishes publishing swaps its chip from "publishing" to a tick with a 200 ms crossfade. Rows do not animate in.

## Compose

Today, all at once: Text, Media with Add media, one card per selected account (text repeated, Customize, counter, the full TikTok panel with ten controls and legal copy), Publish to (groups and accounts as checkboxes), When (radios, date input), Save draft / Publish, a footnote about Ctrl+Enter. With three accounts chosen the page is four screens tall before the Publish button. Nothing says a draft is saved.

- Always: the text box with the counter of the tightest chosen network; account chips to toggle (avatar, handle; a group chip when a group is offered); the Publish split button whose label states the plan ("Post now", "Schedule for Fri 17:00"); Add media; a Saved indicator.
- On need: choosing an account that has rules adds one tab to a strip above the text box (`Shared · Bluesky · Mastodon · TikTok`); the tab shows that copy's counter and issues; a network with required choices (TikTok: visibility, disclosure) shows a compact "TikTok needs 2 choices" card under the text box with only those two controls, the rest behind "More TikTok options". The time picker appears when "Schedule" is chosen, with quick times before the full input. Media: alt text is written for you; it shows as one line under the thumbnail, click to edit. Media crop and trim live in the media sheet, not the page.
- More: Customize this copy (switches the tab from the shared text to its own), X cost, per-copy times (not in v1), Delete, Delete everywhere, revision.
- Power: `Ctrl/Cmd+Enter` publish, `Ctrl/Cmd+S` save, `Ctrl/Cmd+1..9` switch copy tabs, paste or drop an image into the text box, `@` to switch accounts from the keyboard.
- Phone: the account chips scroll horizontally; the Publish button sits in a bottom bar above the safe area; the tab strip scrolls.
- Motion: tab indicator slides 200 ms `--ease-in-out` (transform only); the required-choices card enters with `@starting-style` opacity + 4 px rise 200 ms; Publish shows a 100 ms press, then the departure toast (below).

The tab strip is concept C in `tabs.md`; mockups `compose.png` and `phone-compose.png`.

## Accounts and groups

Today: a success or error line, one card per account with Reconnect, Check, Disconnect (a `window.confirm`), Groups with an input per group, an "Offer when composing" checkbox, a checkbox per account per group, a create form, then six connect cards each with a paragraph and a form, always open. A first-time user with no accounts sees "No accounts yet. Connect one below." above two empty sections and six forms.

- Always: the accounts list with status and one primary Add account button; Groups as cards with member avatars.
- On need: Add account opens a Sheet: step 1 pick a network (the six as a grid with the two most used first), step 2 that network's form and its one paragraph. Reconnect appears on the card only when the status asks for it, as the card's primary action. Check and Disconnect live in the card's More menu. Disconnect confirms in an AlertDialog that names the scheduled copies it will cancel.
- More: a group's members edit in a Popover with checkboxes; rename inline on click; "Offer when composing" is a Switch with a one-line explanation.
- Empty state: with zero accounts the page is the Add account grid itself, with "Bluesky takes an app password, Mastodon signs you in on your server" as the only copy.
- Power: `A` opens Add account; drag an account onto a group card to add it.
- Motion: Sheet 250 ms `--ease-drawer` in and out the same edge; a newly connected account card enters once with `@starting-style`.

Mockup `accounts.png`.

## History

Today: a `<select>` filter, a card per copy with a state pill, handle, time, text, View post / Open / Cancel / Delete from network links, inline confirmations, bulk delete when selected.

- Always: Tabs All | Published | Failed | Cancelled (counts in badges), a search box, the list as rows (not cards) with state, account, time, excerpt.
- On need: row actions on hover, focus and in a More menu; the checkbox column after the first selection; the bulk bar at the bottom.
- More: Delete from network in the menu, confirmed by AlertDialog; the unconfirmed-copy resolver stays inline because it is the row's whole point.
- Power: `/` focuses search, `J`/`K`, `X`.
- Motion: none in the list.

## Settings

Today: Account, Verify email, Password, Passkeys, API keys (a new key shows in green), Delete account, stacked in one column.

- Always: a left list of sections on wide screens (Account, Sign-in, API keys, Danger zone), Tabs on narrow ones; the first section open.
- On need: the verify-email line only when unverified (exists); Change password only for credential accounts (exists); "Create key" opens a Dialog that returns the key once with a Copy button, so the page never holds a secret.
- More: Delete account under Danger zone, red, last.
- Power: `Ctrl/Cmd+K` → "Create API key".

## Sidebar

Today: mark and name, workspace line, New post, six nav links, Accounts group with Connect rows for missing networks, Next departure card, reconnect notice card, user row with Sign out. On phones a full-screen overlay. Nothing collapses; icons have no tooltips because there is no icon-only state.

- Always: shadcn structure. Header: mark, name, workspace. Content: New post; Calendar, Agenda, Canvas, Compose, History; Accounts group with avatars and a reconnect dot; a badge on Agenda with the needs-attention count. Footer: Next departure, then the user button that opens a Dropdown Menu (Settings, Keyboard shortcuts, Sign out).
- On need: hovering a nav item in the collapsed rail shows a Tooltip to the right (instant after the first). The reconnect warning becomes an ochre dot on the account plus one toast per session; the full sentence lives in the Accounts page.
- More: the Connect rows for unconnected networks leave the sidebar; Accounts shows them.
- Power: `Ctrl/Cmd+B` toggles the rail; the rail edge toggles on click (`SidebarRail`); state is kept in `localStorage` per device.
- Phone: a Sheet from the left, 18rem, with the same content; the top bar keeps the mark, the page title and the trigger.
- Motion: width changes with no transition (tens/day, and width is layout); labels fade 120 ms. The Sheet animates (occasional).

Mockups `shell.png`, `shell-collapsed.png`, `phone-sidebar.png`.

## Command palette

New. `Ctrl/Cmd+K` anywhere; also a search button in the top bar on phones. Groups: Go to (the five pages, Settings), Posts (drafts and the next scheduled, by excerpt), Accounts (open, reconnect), Actions (New post, Schedule selected, Create API key, Toggle sidebar, Keyboard shortcuts). Typing filters across groups; `↑` `↓` move, Enter runs, `Esc` closes. No open or close animation (keyboard, 100+/day). Mockup `command.png`.

## Delight moments

Budget spent only at the rare tier:

1. **Departure.** When a post is scheduled or published, a toast slides up from the bottom right: the ferry mark on its wave, "Departs Fri 17:00" or "Departed", the account marks. On publish the ferry moves 24 px along the wave once, 600 ms `--ease-in-out`; with `prefers-reduced-motion` it stays and only the tick fades in. The sidebar's Next departure crossfades to the new time. Mockup `toast.png`, clip `departure.webm`.
2. **First post out.** The first time ever that a copy publishes, the toast's wave is longer and the copy reads "Your first post is out." Once.
3. **First-run steps.** A step's tick draws once (300 ms) when the data shows it done.
4. **Empty calendar.** A still drawing of an empty dock with "Nothing scheduled this month" and a New post button. No motion.
5. **Micro-copy** stays plain where money or risk is involved: a failed copy says "Did not go out" with the reason and a Retry, never a pun.

Everything else (hover rows, menus, tabs) uses the standard fast timings and nothing more.
