# Component foundation for round 2

Research for the owner's request: "base the sidebar and components off React shadcn and use their stuff as much as possible, but Solid 2". Every version and date below was read from the npm registry or GitHub on 2026-11-08.

## What the app runs on

`package.json` pins `solid-js` and `@solidjs/web` at `2.0.0-rc.21` (the registry's `next` tag; `latest` is still `1.9.18`), `@solidjs/router` at `2.0.0-next.44`, Tailwind at `4.3.4`, Vite at `8.3.5`. The app already writes Solid 2 idioms: the split `createEffect(compute, apply)`, `@solidjs/web` instead of `solid-js/web`, `Loading` boundaries, and `createMemo` over async functions (`apps/web/src/App.tsx`, `Calendar.tsx`, `Compose.tsx`).

Solid 2 is not a drop-in for Solid 1 libraries. The ports listed below all had to change the same things: single-function `createEffect` to the split form, `mergeProps` to `merge`, `splitProps` to `omit`, `onMount` to `onSettled`, writes in owned scopes marked, and `solid-js/web` to `@solidjs/web` (corvu's migration notes, https://github.com/corvudev/corvu/issues/106; Zag's adapter PR, https://github.com/chakra-ui/zag/pull/3563). A library whose peer range is `solid-js ^1.x` therefore does not install cleanly and does not run.

## The candidates

| Library | Latest | Peer on `solid-js` | Solid 2 status | Size (unpacked) | License |
| --- | --- | --- | --- | --- | --- |
| solid-ui, stefan-karger (https://github.com/stefan-karger/solid-ui) | `solidui-cli` 0.7.2; docs app pins `solid-js` 1.9.3, `@kobalte/core` 0.13.7, `@ark-ui/solid` ^4.5.1, corvu 0.x, `cmdk-solid`, `solid-sonner` | 1.x through its dependencies | None. Open issues "Support Tailwind CSS 4" (#166), "Project is dead?" (#233, July 2026); open PRs "feat(v4): all components" (#237) and a move to SolidStart 2 / Tailwind 4 (#239). No Solid 2 issue or branch. | Copies code into your repo; cost is its dependencies (Kobalte 3.7 MB unpacked) | MIT |
| shadcn-solid, hngngn (https://github.com/hngngn/shadcn-solid) | `shadcn-solid` 0.7.7 (CLI); docs app on `solid-js` ^1.9.10, Tailwind 4, TanStack Start | 1.x through Kobalte and corvu | None. Registry of 46 components (`apps/docs/src/registry/ui`: sidebar, command, dialog, drawer, dropdown-menu, popover, tabs, tooltip, sonner, ...). `sidebar.tsx` is a faithful port of shadcn's (same `SIDEBAR_WIDTH` 16rem, `SIDEBAR_WIDTH_ICON` 3rem, `b` shortcut, cookie), built on Kobalte `Polymorphic`, corvu `Drawer`, `cmdk-solid`. Best source to read when writing ours. | Copies code; depends on Kobalte and corvu | MIT |
| Kobalte (https://github.com/kobaltedev/kobalte) | 0.13.14 (`latest`, peer `^1.9.8`); 2.0.0-alpha.4 (`alpha`) | alpha.4 peers `solid-js 2.0.0-rc.16` and `@solidjs/web 2.0.0-rc.16`, exact | In progress on branch `solid2`, tracked in issue #653 with a project board per component. PR #756 (merged 2026-10-29) widens the peer to `^2.0.0-rc.16` for the planned alpha.5, not published yet. Open bug #717 (Button loses hydration under the RC). | 3.7 MB unpacked (all components in one package, tree-shakes per subpath) | MIT |
| Ark UI Solid (https://github.com/chakra-ui/ark) | 5.40.0 (`latest`, peer `>=1.6.0`); 6.0.0-next.0 (`next`) | Both say `>=1.6.0`, which is not a Solid 2 claim | 6.0.0-next.0 depends on `@zag-js/*@2.0.0-next.3`, and the Solid 2 adapter merged into Zag's `v2` branch after that publish (see Zag). So no Ark release runs on Solid 2 today. | 1.6 MB unpacked, 69 dependencies | MIT |
| corvu (https://github.com/corvudev/corvu) | 0.7.2; `@corvu/dialog` 0.2.4, `@corvu/drawer` 0.2.4 | `^1.8` | Not by the author. A community fork, `@corvu-next/*` 0.1.5 (issue #106, repo opencenter-cloud/corvu-next), ports all 20 packages but pins `solid-js 2.0.0-beta.19` exactly, two prerelease lines behind us. | `@corvu/dialog` 66 KB, `@corvu/drawer` 72 KB | MIT |
| Zag.js (https://github.com/chakra-ui/zag) | `@zag-js/solid` 1.47.0 (`latest`, peer `>=1.1.3`, Solid 1 adapter); 2.0.0-next.3 (`next`, published 2026-09-14) | `>=1.1.3` | The Solid 2 adapter landed on branch `v2` in PR #3563, merged 2026-11-03, after `2.0.0-next.3` was published. Until `2.0.0-next.4` ships, nothing on npm runs Zag on Solid 2. The machines themselves (`@zag-js/dialog` 61 KB, `tabs` 72 KB, `popover` 70 KB, `menu` 168 KB, `combobox` 177 KB, `toast` 138 KB unpacked, each with 5 to 10 internal dependencies) are framework-free. | adapter 48 KB + per machine | MIT |
| Solid Primitives (https://github.com/solidjs-community/solid-primitives) | e.g. `@solid-primitives/keyboard` 1.3.7 (`latest`, peer `^1.6.12`), 2.0.0-next.8 (`next`); `storage` 4.4.0 / 5.0.0-next.7 | `next` line targets Solid 2 (Kobalte's alpha depends on these `next` versions) | Shipping as `next` prereleases, small, one job each | 19 to 37 KB each | MIT |

Also checked: `cmdk-solid` 1.2.0 peers `solid-js ^1.8.0` and `@kobalte/core <1`; `solid-sonner` 0.3.3 peers `^1.6.0`; `solid-motionone` 1.0.4 peers `^1.8.0`; `motion` 14.10.1 peers React. None run on Solid 2. `@floating-ui/dom` 1.8.0 (MIT, framework-free, 174 KB unpacked, about 9 KB gzipped) does.

## How OpenCode v2 builds its UI

`anomalyco/opencode`, branch `v2`, is on Solid 1 (`patches/solid-js@1.9.15.patch`; `packages/ui/package.json` peers `solid-js ^1.9.8`). Its `packages/ui/src/components` is a flat folder of pairs, `popover.tsx` next to `popover.css`, with a Storybook story each. Behaviour comes from `@kobalte/core` subpaths (`import { Popover as Kobalte } from "@kobalte/core/popover"`), `@corvu/drawer` for sheets, `solid-sonner` for toasts, `solid-presence` for exit animations, `@kitlangton/solid-motion` and `motion` for springs, and `@dnd-kit/solid` for drag. Each wrapper is thin: `splitProps` for the few props it owns, a `createStore` for local state, `data-component` and `data-slot` attributes for styling, i18n through context. The app package (`packages/app`) adds `@solid-primitives/storage`, `media`, `keyed`, `scheduled`, `event-bus` and TanStack Query, and does its own popover dismissal with window listeners rather than trusting the library's. The lesson for us is the shape, not the dependencies: one file per component, `data-slot` hooks, props split once, the library only for the part that is hard.

## What shadcn gives, component by component

shadcn (https://ui.shadcn.com) is MIT markup and Tailwind classes over a headless primitive (Radix, and now Base UI). Its structures carry over to Solid without the primitive:

- Sidebar (https://ui.shadcn.com/docs/components/sidebar): `SidebarProvider` (open state, cookie, `Ctrl/Cmd+B`), `Sidebar` with `collapsible="icon"` (16rem to 3rem), `SidebarHeader`, `SidebarContent` (scrolls), `SidebarGroup` + `SidebarGroupLabel`, `SidebarMenu` / `SidebarMenuItem` / `SidebarMenuButton` (with `tooltip` shown only when collapsed), `SidebarMenuBadge`, `SidebarMenuAction` (shown on hover), `SidebarFooter`, `SidebarRail` (click to toggle), `SidebarTrigger`, `SidebarInset`. On phones it renders a `Sheet`. Nothing here needs a library: a context, a media query and two CSS variables.
- Dialog and Sheet: Sheet is Dialog with a `side` and a slide-in. Both need focus trapping, `Escape`, scroll lock, `aria-labelledby`. The platform's `<dialog>.showModal()` does all four, and `@starting-style` animates it.
- Popover, Tooltip, Dropdown Menu: anchored to a trigger, dismiss on outside click and `Escape`, `transform-origin` at the trigger. Positioning is the hard part; `@floating-ui/dom` is the standard answer and what Kobalte uses. Dropdown Menu adds roving focus with arrow keys and typeahead; a list of `role="menuitem"` buttons and one keydown handler covers it.
- Command (cmdk): a dialog with an input, filtered groups and arrow-key selection. shadcn renders it inside Dialog. Filtering and the listbox are about 120 lines by hand.
- Tabs: `role="tablist"`, arrow keys move focus and selection, `aria-controls`. About 60 lines.
- Toast (Sonner): a stack in a corner, enter and exit from the same edge, pause on hover, swipe to dismiss. The minimal version is a signal of toasts and a `<ol>`; Sonner's extras (stacking, swipe) come later if wanted.
- Button, Input, Textarea, Checkbox, Switch, Badge, Card, Separator, Skeleton, Label: classes only.
- Calendar / Date Picker: shadcn uses react-day-picker. The app uses `<input type="datetime-local">`; a month grid exists in `Calendar.tsx`. Not needed in round 2.

## Recommendation

Write the components by hand in `apps/web/src/ui/`, one file per component, following shadcn's anatomy and class lists (MIT, attribute them in a `LICENSE` note), rewritten for Solid 2. Take behaviour from the platform first (`<dialog>`, `popover` attribute, `<details>`), add `@floating-ui/dom` 1.8.0 as the one new dependency for anchored surfaces, and keep the Ferry tokens as the theme, exposed under shadcn's variable names so the class lists port unchanged.

Why not a library today: nothing on npm runs on `solid-js 2.0.0-rc.21`. Kobalte alpha.4 pins rc.16; corvu-next pins beta.19; Zag's Solid 2 adapter is merged but unpublished; solid-ui and shadcn-solid sit on Kobalte 0.13. AGENTS.md asks for exact pins on prereleases and few dependencies, and every option above would pin us to a second prerelease train we do not control. The one to watch is `@zag-js/solid 2.0.0-next.4`: when it ships with the Solid 2 adapter, its `menu`, `combobox` and `toast` machines can replace the hand-rolled keyboard code if ours proves fragile. The port is mechanical because Zag's machines are framework-free and our wrappers already follow shadcn's slots.

### Token mapping

Ferry tokens (`apps/web/src/styles.css`) under shadcn's names, so shadcn's class strings (`bg-background`, `text-muted-foreground`, `border-input`, `ring-ring`, `bg-sidebar`, ...) work as written:

| shadcn variable | Ferry value | Note |
| --- | --- | --- |
| `--background` / `--foreground` | sand `#f4ecdd` / ink `#1f2a37` | 12.4:1 |
| `--card`, `--popover` / their `-foreground` | cream `#fffbf2` / ink | 14.1:1 |
| `--primary` / `--primary-foreground` | sea `#2b6c9c` / white | 5.6:1 |
| `--secondary` / `--secondary-foreground` | cream / ink | the `btn-secondary` of today |
| `--muted` / `--muted-foreground` | active `#e8dec8` / muted `#5a6473` | 4.5:1 on active, 5.8:1 on cream |
| `--accent` / `--accent-foreground` | active `#e8dec8` / ink | hover rows, the active nav pill |
| `--destructive` | rust `#c7482c` | white on rust 4.8:1 |
| `--border` | line `#e2d6bf` | decorative rules |
| `--input` | new, `#9c8c69` | 3.2:1 on cream; today's `line` is 1.4:1, below the 3:1 for control edges |
| `--ring` | sea | focus ring, 2px, offset 2 |
| `--radius` | 10px (`--radius-field`); cards 14px | shadcn derives sm/md/lg from `--radius` |
| `--sidebar`, `--sidebar-foreground` | sand / ink | the rail shares the ground |
| `--sidebar-primary` | sea | the New post button |
| `--sidebar-accent`, `--sidebar-accent-foreground` | active / ink | the lit nav item |
| `--sidebar-border` | line | |
| `--sidebar-ring` | sea | |
| `--chart-1..5` | sea, moss, ochre, rust, control | if charts ever come |

Extra Ferry tokens that have no shadcn name stay as they are: `moss`, `ochre`, `rust-soft`, `notice`, network colours.

### Components the app needs, and their cost

Cost in half-days for one engineer, including the e2e that proves it.

| Component | Behaviour source | Cost | Used by |
| --- | --- | --- | --- |
| Button (variants default, secondary, ghost, destructive, link; sizes sm, default, icon) | classes | 0.5 | everywhere; replaces `btn-*` utilities |
| Input, Textarea, Label, Checkbox, Switch, Badge, Card, Separator, Skeleton | classes; Switch is a `<button role="switch">` | 1 | forms, Accounts, Agenda chips |
| Tooltip | hover/focus timers, `@floating-ui/dom`, `role="tooltip"`; instant after the first in a group | 1 | icon rail, counters, truncated handles |
| Popover | `popover` attribute for top layer, `@floating-ui/dom` for position, focus return | 1 | calendar filter, group membership, schedule picker |
| Dropdown Menu | Popover + roving focus, typeahead, `role="menu"` | 1.5 | user menu, row "More", publish split button |
| Dialog, AlertDialog | `<dialog>.showModal()`, `@starting-style` | 1 | disconnect, delete, revoke confirmations (replaces `confirm()`) |
| Sheet | Dialog with `side`; the phone sidebar | 0.5 | sidebar on phones, Add account, bulk schedule |
| Command palette | Dialog + input + filtered listbox, `Ctrl/Cmd+K`, no animation | 2 | navigation, posts, accounts, actions |
| Tabs | `role="tablist"`, arrow keys, sliding indicator | 1 | per-network copies in Compose, History filters, Settings sections |
| Toast | signal of toasts, same-edge enter/exit, pause on hover, `role="status"` | 1 | schedule, publish, connect, errors |
| Sidebar (provider, collapsible icon rail, rail toggle, trigger, groups, badges, footer) | context + `localStorage` + `Ctrl/Cmd+B` + Sheet below `md` | 2 | the shell |
| Kbd | classes | 0.1 | shortcut hints |
| Date and time | keep `<input type="datetime-local">`; a "quick times" popover (next hour, tomorrow 09:00, next Monday) | 1 | Compose, bulk schedule |

Total about 14 half-days, seven working days, spread over the phases in `plan.md`. Each component ships with its usage, not ahead of it.

### Rules for the port

- Keep shadcn's `data-slot` names, so its docs and shadcn-solid's registry read as documentation for ours.
- Props: `splitProps` once at the top (Solid 2 keeps `splitProps`; `omit` is the new name for the rest). Never destructure props.
- No `transition: all`; transforms and opacity only; `prefers-reduced-motion` in the same file as the animation.
- Every anchored surface sets `transform-origin` from floating-ui's placement.
- No component owns server data; pages pass it in.
