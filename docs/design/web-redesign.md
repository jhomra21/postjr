# Web redesign exploration

Mockups and a plan for the Ferrydeck web app (PostJr today). Nothing is built; the owner picks a canvas concept and a style first. `bun docs/design/mockups/render.ts` rebuilds the images from `mockups/src/`; `record.ts` re-records the clip.

## What exists today

Five flat pages in one 1024px column under a top nav: Queue, Compose, History, Channels, Settings. White cards on stone grey, Tailwind defaults, no mark, no calendar. Queue lists publications by day under "Needs review", "Failed", "Published in the last hour" and "Drafts". The reconnect warning is an orange banner under the nav.

No live screenshot: the e2e stack booted, but the browser's API calls answered empty here and copying the harness into docs was not worth it.

## References

- Buffer, calendar and queue: https://buffer.com/publish
- Later, visual scheduler: https://later.com/social-media-scheduler/
- Typefully, queue and agenda: https://typefully.com/
- Hypefury, scheduling: https://hypefury.com/
- Notion Calendar, calm month and week: https://www.notion.com/product/calendar
- Linear, restraint and density: https://linear.app/
- Raycast, dark pro tool: https://www.raycast.com/
- tldraw, infinite board: https://tldraw.dev/
- React Flow and Svelte Flow, node graphs: https://reactflow.dev/ and https://svelteflow.dev/
- Excalidraw, dotted board with groups: https://excalidraw.com/

All resolved with 200 on 7 Nov 2026.

## Canvas concepts

One neutral style, one post (today's timelapse: Mastodon out, Bluesky at 17:00, one TikTok copy waiting, one failed).

**A. Node graph** (`canvas-a-graph.png`). The post in the middle, one edge per copy in that copy's state, accounts clustered by network, not-connected networks as dashed nodes. Answers "where did this go, what broke" in one look. Build: hand-rolled SVG edges, `d3-zoom` 3.0.1 (framework-free), a fixed per-network layout; two to three days. Phone risk medium: labels crowd below 768px, so the phone shows the agenda row.

**B. Infinite board** (`canvas-b-board.png`). Account cards in named groups on a zoomable dotted board; a group with its toggle on is a publish target, so Compose offers "Personal" as one checkbox. This is the account-organising job. Build: no Solid 2 library exists. `@neodrag/solid` 2.3.1 and `@thisbeyond/solid-dnd` 0.7.5 peer on `solid-js` 1.x; tldraw 5.6 and `@xyflow/react` 12 are React-only; `@xyflow/system` 0.0.84 is framework-free but undocumented. So hand-rolled pointer events and one CSS transform (or `panzoom` 9.4.4). Three to five days, plus a `groups` table and `/v1/groups`, since Channel has no group or position. Phone risk high: dragging fights scrolling; the phone lists groups with the same toggles.

**C. Both** (`canvas-c-both.png`, `canvas-c-fanout.gif`). B's groups stay; picking a post in a tray fans it out, one trunk per group, one branch per account in its state. Build: A plus B, about a week. Phone risk highest; the fan-out renders from 1024px up only.

## Style directions

Same month screen, three skins.

**1. Calm** (`style-1-calm.png`). Instrument Sans throughout, Instrument Serif italic for the month title only. Paper ground `#f6f5f1`, white panels, lines `#e6e3dc` and `#eeece6`, ink `#1c1b18`, muted `#625e56`. One hue, teal `#1f6f78`, on today and scheduled bars; near-black primary. Status `#247b50`, `#b42318`, `#b45309`. Flat 1px cards, radius 8, no shadows, grey pill for the active nav item.

**2. Pro** (`style-2-pro.png`). IBM Plex Sans 13px, IBM Plex Mono for every time and date. Ground `#0f0f10`, surface `#161618`, lines `#27272b`, text `#ececef`, muted `#a0a0a9`. Blue `#4f9cf9` on today only; white primary. Status `#3fc07a`, `#ef6a7a`, `#e0a63a`. Ruled T-frame: 220px sidebar, 44px title bar, square corners, 28px rows.

**3. Ferry** (`style-3-ferry.png`). Fraunces for wordmark, title and day numbers; Work Sans for text. Sand `#f4ecdd`, cream `#fffbf2` panels, lines `#e2d6bf`, navy ink `#1f2a37`, muted `#5a6473`. Sea blue `#2b6c9c` is the one hue, also on the primary; red `#c7482c` only on the funnel and failures. Status green `#2e7d4f`, amber `#b7791f`. Radius 14, pill controls, a wave rule under the title, a ferry mark, and a "Next departure" strip where a mascot could sit.

## Views in the calm style

- `view-calendar-week.png`: 07:00 to 21:00, posts as blocks at their time, account marks ringed in their state, the now line at 11:40, the failed post flagged "1 of 4 failed · Retry".
- `view-agenda.png`: "Needs attention" first, then days with per-account chips; a rail with 14-day counts, copies per account, drafts.
- `view-shell.png`: sidebar nav, New post button, accounts with a reconnect dot, and the warning as a card above the user row instead of a banner.

## Information architecture

Sidebar: Calendar, Agenda, Canvas, Compose, History, Settings. Routes: `/` is Calendar (month), `/week` and `/agenda` its other views behind one toolbar; `/canvas`; `/compose` and `/posts/:id` unchanged; `/history`; `/settings`. Queue merges into Agenda. Channels becomes the sidebar Accounts group plus `/accounts` for the connect forms.

## Drag to reschedule and the API

The calendar reads `GET /v1/publications?from&to` (up to 500) and groups rows by `postId`; live updates come over the existing events socket. A drop sends `PATCH /v1/posts/:id` with `expectedRevision` and `schedule: { channelIds, dueAt }`, where `channelIds` are the post's still-scheduled copies; the contract says an explicit schedule replaces scheduled targets, which is what a move means. `POST /v1/posts/:id/schedule` has no revision guard, so it stays for Compose. A 409 snaps the block back and refetches. Only scheduled copies move; a post with none is not draggable.

## Out of v1

Moving one copy to its own time (ScheduleInput takes one time for all channels). Canvas persistence beyond groups and positions. Recurring posts. Phone drag on the board. Team workspaces.

## Owner decisions (2026-11-07)

1. Canvas C: groups on a board, and a selected post fans out to its groups and accounts.
2. Style 3, Ferry: Fraunces and Work Sans, sand ground, sea blue, the ferry mark.
3. Groups live on the server, so the API, CLI and MCP see them. A publish target still schedules to channel ids; a group is a saved set of them.
4. Weeks start on Monday.
5. Open: whether Retry on a failed copy reuses `POST /v1/publications/:id/resolve`. Decide during the build, from the contract.
6. Palette note (2026-11-13, round 20): Ferry's muted text moved from the blue-tinted `#556070` to a neutral slate, `#5b5f63`, so sea-blue links and actions stand out; `faint` is `#5f6367`. Both keep 4.5:1 on sand, cream and the active tint.

## Open questions (answered above, except 5)

1. Canvas A, B or C? B alone covers the organising job; C costs about a week more.
2. Style 1, 2 or 3? Re-skinning the views takes a day.
3. Does a publish-target group expand client-side into channel ids, or should the API learn groups?
4. Week start Sunday (as drawn) or Monday?
5. Should "Retry" on a failed copy reuse `POST /v1/publications/:id/resolve`, which today serves unconfirmed copies only?

## Phase 1 build (2026-11-07)

Built from the owner decisions above: the groups API, the Ferry shell and style, the calendar and the agenda. The canvas is phase 2 and shows a placeholder.

- Routes: `/` sends the browser to `/agenda`, since the agenda is what the old queue was at `/`: what needs attention first, then what is due. `/calendar` is the month, `/calendar/week` the week; the Month | Week | Agenda control sits on all three. `/channels` sends to `/accounts`, which the connect callbacks now target.
- Fonts: the latin subsets of Fraunces and Work Sans (SIL OFL) are served from `apps/web/public/fonts`, so the app and the e2e suite need no network for type.
- Groups: `apps/worker/migrations/0013_channel_group.sql`, the `groups` group in the contract, `apps/worker/src/groups.ts`, the MCP tools `list_groups`, `create_group`, `update_group`, and `postjr groups list|create|update|delete`. The Accounts page edits them; a group marked as a publish target is one checkbox in the composer, which checks its accounts. Scheduling still sends channel ids. A group also keeps optional starting text and per-member starting text (migration 0030, `startingText` and `startingVariants`; CLI `groups create|update --text --clear-text --variant channelId=text --community channelId=link-or-number --set-variants`; an X member can also hold an X Community, set on its posts when the group is chosen). Choosing a group in the composer fills them only into an empty draft; otherwise the composer offers "Use group's starting text".
- Drag to reschedule: a drop sends `POST /v1/posts/:id/schedule` with the block's still-scheduled channel ids and the new `dueAt`, which replaces those copies (the contract's documented behavior, and what `expectedRevision` on `PATCH` would also do, without a revision the calendar does not hold). The block shows at the drop until the refetch lands; a 409 or 422 puts it back and shows the API's message. Only blocks whose copies are all scheduled can be dragged. A drop on a day keeps the time of day; in the week, the drop's height sets the time to the nearest 15 minutes.
- Retry on a failed copy (open question 5): not built. The agenda's "Needs attention" links to the post and, for an account that needs reconnecting, to Accounts; an unconfirmed copy gets the same resolve choices as before.
