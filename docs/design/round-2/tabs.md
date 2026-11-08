# Multi-post tabs: three concepts

The owner asked to "explore tab UI ideas for having multiple posts as tabs maybe". Three concepts, each drawn in `mockups/` (`tabs-a-browser.png`, `tabs-b-rail.png`, `tabs-c-copies.png`). Facts that constrain all three: a draft is already a server post (`POST /v1/posts` with a client id, `PATCH` with `expectedRevision`); the composer holds unsaved edits in a `createStore` keyed on the post id and remounts only when the id changes (`Compose.tsx`, `EditPost`); live events refetch posts; the phone layout folds to one column below `md`.

## A. Browser-style tabs across the top of Compose

A strip above the editor with one tab per open post (excerpt, a dot when unsaved), a `+` for a new draft, close buttons on hover. Switching keeps every open composer mounted so edits survive.

- Problem it solves: moving between several half-written posts without losing the cursor or an unsaved edit.
- Persistence: the set of open ids and the active id live in `sessionStorage` (per browser tab); the drafts themselves are server posts. Unsaved text in a background tab is only in memory, so a reload loses it unless we autosave drafts, which this concept forces (autosave every change after 800 ms of quiet, `PATCH` with the revision).
- Keyboard: `Ctrl/Cmd+Shift+[` and `]` cycle, `Ctrl/Cmd+W` is taken by the browser so close is `Ctrl/Cmd+Shift+W` or the tab's button, `Ctrl/Cmd+T` is also taken so new is `N`.
- Phone: the strip scrolls horizontally with 44 px tabs; closing needs a swipe or a long-press menu. Two tabs are usable, five are not.
- Cost: 3 days (tab strip, mounted-composer pool, autosave, sessionStorage, e2e for unsaved-edit survival and 409 on a stale revision). Risk: it duplicates the browser's own tabs; users who already open `/posts/:id` in real tabs gain nothing and may lose edits in a tab they forgot.

## B. Drafts rail on the left, editor on the right

Compose becomes a two-pane page: a 280 px rail listing drafts (and, below a divider, the next scheduled posts) with excerpt, saved time and account marks; the editor fills the rest. The selected row is the route (`/posts/:id`); `/compose` selects a fresh draft at the top. The rail collapses with the sidebar's rail toggle, so on a 1280 px screen the user can have icon rail + drafts + editor.

- Problem it solves: seeing the whole pile while writing one; batch rhythm (write three, then schedule them); drafts stop being "reachable only by link" (today's `Agenda.tsx` comment).
- Persistence: none new. The list is `GET /v1/posts` filtered by `isDraft`; the selection is the URL; the last open id goes in `localStorage` so `/compose` reopens it. Unsaved edits belong to one composer at a time, exactly as today.
- Keyboard: `↑` `↓` or `J` `K` move in the rail, Enter opens, `N` new, `Ctrl/Cmd+S` saves; the rail is a `role="listbox"`.
- Phone: master-detail. `/compose` shows the rail as the page, a row opens the editor full-screen with a back button; the bottom bar holds New post. This is the pattern iOS Notes and Typefully use.
- Cost: 2.5 days (rail, route wiring, listbox keyboard, phone master-detail, e2e: open a draft from the rail, unsaved-edit guard when switching, new draft at top).

## C. Per-network copies as tabs inside one post, with a split

A tab strip above the text box: `Shared`, then one tab per chosen account with rules (`Bluesky 287/300`, `Mastodon`, `TikTok ●` when it has required choices). The Shared tab is today's body; an account tab shows that copy's text (shared until "Customize this copy" is pressed), its counter, its issues and its network options. A `Compare` toggle splits the editor in two panes so Shared and one copy (or two copies) sit side by side.

- Problem it solves: today's stack of one card per account, which repeats the same text N times and puts the whole TikTok panel inline. It is the biggest reason Compose feels heavy.
- Persistence: none new; tabs map to `draft.overrides` and `draft.tiktok` already in the store. The active tab is local state; the split is local state.
- Keyboard: `Ctrl/Cmd+1..9` switch tabs, `←` `→` on the tablist, `Ctrl/Cmd+\` toggles the split, `Ctrl/Cmd+Enter` publishes from any tab.
- Phone: the strip scrolls; the split is desktop-only (below `lg` the Compare button hides).
- Cost: 2 days (tabs component, the strip, the required-choices card, the split, e2e: an override made in a tab is what `variants` sends; TikTok's required choices block Publish until set; the split shows two copies).

## Recommendation

Build C first, then B. C fixes the problem every user meets on the first post; B gives power users the pile. A is rejected: it re-implements the browser, costs the most, and needs autosave to be safe. B costs the least per benefit because the server already has the list and the URL already is the selection. Together B and C make Compose a three-column page on wide screens (drafts, editor with copy tabs, publish rail) and a two-step flow on phones, with no new persistence beyond one `localStorage` key.
