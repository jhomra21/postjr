# Design round 2: components, progressive disclosure, post tabs

Research and a plan for the next round of the PostJr web app; nothing is built. Companions: `components.md` (library research), `audit.md` (disclosure audit), `tabs.md` (tab concepts), `mockups/` (`bun docs/design/round-2/mockups/render.ts` rebuilds the PNGs; `record.ts` the clip).

## References studied

All fetched on 2026-11-08.

- shadcn/ui components: https://ui.shadcn.com/docs/components/sidebar
- shadcn-solid, the Solid 1 port (`sidebar.tsx`, `command.tsx`, `dialog.tsx` read): https://github.com/hngngn/shadcn-solid
- solid-ui: https://github.com/stefan-karger/solid-ui
- Kobalte `solid2` branch, issue #653: https://github.com/kobaltedev/kobalte/issues/653
- corvu Solid 2 fork, issue #106: https://github.com/corvudev/corvu/issues/106
- Zag.js Solid 2 adapter, PR #3563 (merged 2026-11-03 to `v2`): https://github.com/chakra-ui/zag/pull/3563
- OpenCode v2 UI package (Kobalte, corvu, solid-sonner on Solid 1): https://github.com/anomalyco/opencode/tree/v2/packages/ui
- Solid Primitives `next` line: https://github.com/solidjs-community/solid-primitives
- Floating UI DOM 1.8.0: https://floating-ui.com/docs/getting-started
- Emil Kowalski, "You don't need animations": https://emilkowal.ski/ui/you-dont-need-animations

Skills applied: `impeccable` (Operate mode, verify by looking at renders); `design-taste-frontend` app-screen rules (colour on data, one finding under each title, the product's mark and words); `emil-design-eng` and `animate` (frequency gate, ease-out, under 300 ms, transform and opacity only); `find-animation-opportunities` (most candidates rejected); `choreograph` (one entrance per container, no stagger on menus); `apple-design` (respond on pointer-down, exit along the entry path, origin at the trigger); `break-ui` (the long Mastodon handle drove `min-width:0` on every text column); `mobile-native` (`100dvh`, 16 px inputs, 44 px bottom-bar controls, safe areas, hover gated by `(hover: hover)`).

## Component foundation

Hand-port shadcn's components to Solid 2 in `apps/web/src/ui/`, one file each, keeping shadcn's anatomy, `data-slot` names and Tailwind classes. Behaviour comes from the platform first (`<dialog>.showModal()`, the `popover` attribute), plus `@floating-ui/dom` 1.8.0 as the one new dependency for anchored surfaces. The Ferry tokens become the theme under shadcn's variable names (`--background` sand, `--card` cream, `--primary` sea, `--accent` active, `--destructive` rust), so class strings copied from shadcn work unchanged.

Nothing on npm runs on `solid-js 2.0.0-rc.21`: Kobalte's alpha pins rc.16, the corvu fork pins beta.19, Zag's Solid 2 adapter is merged but unpublished, Ark depends on it, and solid-ui and shadcn-solid sit on Kobalte 0.13. Each would add a second prerelease train we do not control. Watch `@zag-js/solid 2.0.0-next.4`: its menu, combobox and toast machines can replace our keyboard code later without changing markup. The full table and per-component costs (about seven working days) are in `components.md`.

## Disclosure principles

1. Each page answers one question and offers one action: a finding under the title, one primary button.
2. Controls appear when their precondition exists: a filter needs two accounts, a network's options need that network chosen, bulk actions need a selection.
3. Hover and focus reveal the same things. Nothing is hover-only.
4. "More" is one click away and remembered.
5. Empty states are the onboarding: no tour, no modal; the first-run card is three real controls that tick themselves.
6. Power paths are additive: every shortcut, drag and multi-select has a visible equivalent, and `Ctrl/Cmd+K` lists them.
7. Motion only where it explains: feedback, origin, or a rare success. Keyboard actions never animate.

## Page-by-page changes

Details, layers and copy are in `audit.md`.

- **Sidebar**: shadcn structure, `collapsible="icon"` (16rem to 3rem), `Ctrl/Cmd+B`, tooltips in the rail, a badge on Agenda, user menu in the footer, a Sheet on phones (`shell.png`, `shell-collapsed.png`, `phone-sidebar.png`).
- **Calendar**: Filter popover instead of a chip row; hover shows a grab handle and Open; "+" on an empty day prefills Compose; keys `← → T M W A N`.
- **Agenda**: row actions on hover and in a menu; Select reveals checkboxes and a bottom bulk bar; the first-run card replaces "Nothing scheduled" (`first-run.png`, `phone-first-run.png`).
- **Compose**: copy tabs above one text box, required network choices as a compact card, quick times, a split Publish button that states the plan, a Saved indicator (`compose.png`, `phone-compose.png`).
- **Accounts**: Add account as a two-step Sheet; Reconnect only where needed; Disconnect behind a menu and an AlertDialog; groups as cards with a members popover (`accounts.png`).
- **History**: Tabs with counts, rows not cards, search. **Settings**: a section list; API key shown once in a Dialog with Copy.
- **Command palette**: new, `Ctrl/Cmd+K`, groups Go to / Posts / Accounts / Actions, no animation (`command.png`).

## Tabs recommendation

Build concept C first (per-network copies as tabs in one post, with a Compare split), then B (a drafts rail left of the editor, master-detail on phones). Reject A (browser-style tabs of open drafts): it re-implements the browser, costs the most and forces autosave. C needs no new persistence; B needs one `localStorage` key. Reasoning and keyboard models are in `tabs.md`; mockups `tabs-a-browser.png`, `tabs-b-rail.png`, `tabs-c-copies.png`.

## Motion and delight

Tokens: `--ease-out: cubic-bezier(.23,1,.32,1)`, `--ease-in-out: cubic-bezier(.77,0,.175,1)`, `--ease-drawer: cubic-bezier(.32,.72,0,1)`. Budget: press 100 ms, tooltip 150 ms, popover and menu 180 ms from the trigger, sheet 250 ms in and out the same edge, tab indicator 200 ms on `transform`. Rejected: sidebar width (layout, tens a day), palette open and close (keyboard), calendar navigation, rows entering.

The one delight moment is the departure toast: on schedule or publish a toast rises from the bottom right with the ferry on its wave, "Departed 17:00", and the account marks ticking in 60 ms apart; on publish the ferry sails 14 px once over 600 ms. Under `prefers-reduced-motion` it only fades. The first publish ever says "Your first post is out." Clip: `mockups/departure.webm` and `.gif`.

## Accessibility

Contrast (WCAG 2, from the hex values in `styles.css`): ink on sand 12.4:1, ink on cream 14.1:1, muted `#5a6473` on sand 5.1:1 and on active 4.5:1, sea on cream 5.5:1 and on sand 4.8:1, white on sea 5.6:1, white on rust 4.8:1, rust on cream 4.6:1, rust-ink on rust-soft 7.1:1, moss on cream 4.9:1, notice-ink on notice 7.3:1. Three fail AA and change: `faint` `#8a92a0` (3.0:1 on cream, 2.7:1 on sand) becomes `#616b7e` (4.6:1) wherever it carries text; `ochre` `#b7791f` (3.5:1) gets a text variant `#8a5a14` (5.0:1) and stays a dot colour otherwise; input borders move from `line` (1.4:1) to `#9c8c69` (3.2:1, the 3:1 floor for control edges). Focus: a 2 px sea ring, 2 px offset, `:focus-visible` only. Keyboard: every surface lists its keys; the palette shows them; `?` opens the list. Roles: `tablist`, `menu`, `listbox`, `dialog`, `status` for toasts, `alert` for failures.

## Owner decisions (2026-11-08)

1. Build the plan in the phases below: hand-ported shadcn components, copy tabs (C) first, the drafts rail (B) second, the departure toast.
2. Drafts save automatically while typing; no explicit Save.
3. Phones keep the slide-out sidebar (a Sheet), not a bottom tab bar.
4. No `@floating-ui/dom`. Popovers and menus use the platform: the `popover` attribute, `<dialog>` and CSS anchor positioning, with a simple fallback placement where anchor positioning is missing.
5. Still open: the Agenda badge count, whether "Departed" is used beyond the toast, and the week view on phones. The builder picks the simpler option and notes it.
6. The sidebar's "New post" (`/compose`) always opens a fresh composer. The drafts rail offers "Continue last draft" instead of reopening it on its own.
## Phased build order

Each phase ships on its own and extends the e2e suite in `e2e/specs`.

1. **Tokens and primitives** (2 days): shadcn variable names, Button, Input, Badge, Card, Tooltip, Toast, Dialog, Sheet; `confirm()` calls replaced. e2e: toast on schedule, dialog focus trap and `Escape`, reduced-motion snapshot.
2. **Shell** (2 days): Sidebar with icon rail, `Ctrl/Cmd+B`, phone Sheet, user menu, command palette. e2e: collapse persists across reload, palette runs "New post", phone menu closes on navigation.
3. **Compose C** (2 days): copy tabs, required-choices card, quick times, split Publish, Saved. e2e: a tab's override is what `variants` sends; TikTok's two choices block Publish; `Ctrl+Enter` from any tab.
4. **First run and Accounts** (2 days): steps card, Add account Sheet, Reconnect placement, group cards. e2e: steps tick as data arrives, connect from the Sheet, disconnect names the copies it cancels.
5. **Agenda, Calendar, History** (2 days): hover actions and menus, Select and bulk bar, Filter popover, "+" on a day, keys. e2e: bulk schedule from the bar, "+" opens Compose with the day prefilled.
6. **Compose B** (2.5 days): drafts rail, phone master-detail. e2e: unsaved-edit guard when switching, last draft reopens.

## Open questions for the owner

1. Does the Agenda badge count failed copies only, or also "needs reconnect" accounts?
2. On phones, should the sidebar be a Sheet (as drawn) or a bottom tab bar for the five pages?
3. Autosave drafts while typing (needed for concept A, optional for B and C), or keep explicit Save?
4. Is "Departed" the word for a published post everywhere (toast, chips, History), or only in the toast?
5. May round 2 add `@floating-ui/dom`, or should popovers use CSS anchor positioning only (Chromium today, Safari 26, Firefox behind a flag)?
6. Should the week view get a phone layout, or stay desktop-only as it is now?
