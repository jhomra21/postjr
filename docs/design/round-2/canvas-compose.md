# Canvas compose: the New post page as an infinite canvas

Design notes and implementation record. The canvas composer, saved media, previews, and notes are built. Companion to `plan.md` (round 2) and `tabs.md` (copy tabs, concept C). Written 2026-11-08 against this checkout (branch `t3/f5cb3a24`); every external file was read that day.

## Text files and notes

Dropping or pasting `.txt` and `.md` files creates a note tile in the composer or an editable note card on the canvas. Notes save with the draft, remain editable on the canvas, and can be attached in a chosen order. Each account's published copy appends its attached notes after its own text, separated by a blank line. Previews show the appended text with its source filename, while counters and publication validation use the combined copy. PDFs and other unsupported document formats are refused with a filename-specific message.

## The idea, restated

The New post page becomes a pannable, zoomable canvas. A composer card sits docked at the bottom of the viewport, over the canvas. The canvas is scratch space for the draft's media: drop or paste many images and videos, move them around, drag the ones to publish into the composer. Media on the canvas but not in the post is uploaded and saved with the draft, so it survives a reload and shows on another device. Right above the composer, one live preview per selected account renders the post the way that network shows it, and its text is editable in place: editing a preview edits that account's copy (today's `overrides[channelId]`), the same data the copy tabs edit. Editing a post opens the same page. The sidebar "Canvas" page (`apps/web/src/pages/Canvas.tsx`, a placeholder today) moves into Accounts as a Board view; that move is noted at the end and not planned here.

## What was studied

### Diffusion Studio

Three repositories were asked for. What each is:

- `diffusionstudio/core` (MPL-2.0, Exhibit B "Incompatible With Secondary Licenses"): https://github.com/diffusionstudio/core. The v4 source is not in the repository; it holds a README, a playground that imports the npm package `@diffusionstudio/core-v4`, and docs. The engine draws compositions on a 2D `<canvas>` with WebCodecs. Nothing in it is about an editor canvas with pan and zoom, so it does not inform this plan beyond "the stage is a `<canvas>`".
- `diffusionstudio/editor` (MPL-2.0): https://github.com/diffusionstudio/editor. Public, Solid, and the one with a stage camera. Read in a shallow clone of `main` (826 commits, last 2026-10-18).
- `diffusionstudio/monorepo-new`: private. The anonymous GitHub API answers 404; the local git credentials on this machine can clone it, so it was read. It is the backend for their generative features (tRPC and a REST `v1` under `apps/api`, job workers, Supabase migrations, a published `api-contract` package). It has no canvas or editor code. Not relevant here beyond confirming the editor repository is where the stage lives.

How the editor's stage works, with the files:

- **Rendering: one `<canvas>`, an ECS, a fixed tick.** `EngineCanvas` mounts a canvas that fills its container ([apps/web/src/engine/canvas.tsx](https://github.com/diffusionstudio/editor/blob/main/apps/web/src/engine/canvas.tsx)). `create-engine.ts` runs `requestAnimationFrame` continuously and each tick runs the systems in order: input, shortcuts, assets, playback, motion, transform, render, HUD, timeline ([create-engine.ts, `loop` and `runSystems`](https://github.com/diffusionstudio/editor/blob/main/apps/web/src/engine/create-engine.ts)). `resize` sets the canvas to `devicePixelRatio` pixels and stores the ratio as `RenderSurface.resolution`. The document is an ECS world (`koota`); every node is an entity with traits.
- **Camera: a 2D affine matrix on the root entity.** `Camera` is six numbers `a b c d e f`, the same order CSS `matrix()` and `ctx.setTransform` take, mapping document space to canvas CSS pixels; the render path multiplies it by `resolution` to reach device pixels ([packages/runtime/src/queries/camera.ts](https://github.com/diffusionstudio/editor/blob/main/packages/runtime/src/queries/camera.ts)). `screenToWorld` inverts the matrix; a determinant under 1e-12 is treated as singular. Writes go through a small action module, never by mutating the record: `panCamera(dx, dy)` subtracts screen deltas from `e, f` (zoom-independent, because the offset is already in screen pixels); `zoomCameraAt(screenX, screenY, factor)` keeps the document point under the pointer fixed with `M' = T(anchor) · S(s) · T(-anchor) · M`, clamping the resulting scale to `[0.01, 10]` and resolving the factor against the clamped scale so zooming past the limit does not drift the pinned point; `focusRect` fits a rect with 80 px of padding and never zooms past 100% ([packages/runtime/src/actions/camera.ts](https://github.com/diffusionstudio/editor/blob/main/packages/runtime/src/actions/camera.ts), [constants.ts](https://github.com/diffusionstudio/editor/blob/main/packages/runtime/src/constants.ts)). The camera is part of the document: every move is reported to the document editor so the file remembers the view ([apps/web/src/engine/camera.ts](https://github.com/diffusionstudio/editor/blob/main/apps/web/src/engine/camera.ts)).
- **Wheel and pinch.** One non-passive `wheel` listener on the canvas calls `preventDefault` so the page never scrolls and the browser never runs its own Ctrl+wheel zoom. `deltaMode` is normalised (`[1, 16, 600]` for pixels, lines, pages), a notch is clamped to 50 px, Ctrl or Meta means zoom at the pointer with `Math.exp(-dy * 0.01)`, otherwise the deltas pan. A trackpad pinch arrives as a Ctrl+wheel, so one path serves both ([camera-controller.tsx](https://github.com/diffusionstudio/editor/blob/main/apps/web/src/engine/camera-controller.tsx)).
- **Pan gesture and pointer capture.** Middle button, or left button while Space is held or the Hand tool is active, starts a pan; the canvas takes `setPointerCapture`, the move handler sets the camera to `start + (pointer - pointerStart)` (absolute offset from the drag origin, so a long drag accumulates no rounding), `pointerup` and `pointercancel` end it, `window blur` releases Space and ends the pan because the key-up never arrives when focus leaves (same file). A hidden rule in `interactions.ts`: a pointer that moved under 4 px between press and release is a click.
- **Hit testing and selection.** The render and HUD systems push "hit regions" each frame (an entity's quad, or a named handle); the input system tests the queued pointer events against the regions in reverse draw order and dispatches `pointerenter`, `pointerleave`, `dragstart`, `drag`, `dragend` to the region's handler. A press arms a drag on whatever it landed on, and every move until release goes to that region wherever the pointer travels ([apps/web/src/engine/input/input-system.ts](https://github.com/diffusionstudio/editor/blob/main/apps/web/src/engine/input/input-system.ts), [interactions.ts](https://github.com/diffusionstudio/editor/blob/main/apps/web/src/engine/input/interactions.ts)). Pointer events are queued by the DOM listeners and consumed once per frame (`addEvent`, `PointerEvents.queue`), which is their rAF batching.
- **UI state apart from document state.** `Selected`, `Hovering`, `Dragging`, `Tool`, `Timeline` (scroll and zoom) are traits that never reach the file ([packages/runtime/src/traits/interaction.ts](https://github.com/diffusionstudio/editor/blob/main/packages/runtime/src/traits/interaction.ts)). Document writes go through `DocumentEditor.editProperty` so a drag writes `x` and `y` back to the source element the way the inspector would. Drag origins are stored as traits (`ClipDragOrigin`) so each frame places the clip at `origin + delta` rather than nudging it by the last frame's movement.
- **Drag between surfaces.** The asset panel starts an HTML drag with `dataTransfer.setData("application/x-asset-id", ids)`; the canvas `drop` handler converts the pointer to document space with `screenToWorld`, finds the scene under it, and inserts the asset centred on the point; external files dropped from the OS are imported into the library first and then placed the same way ([apps/web/src/components/canvas/canvas.tsx](https://github.com/diffusionstudio/editor/blob/main/apps/web/src/components/canvas/canvas.tsx), [folder-item.tsx](https://github.com/diffusionstudio/editor/blob/main/apps/web/src/components/sidebar-left/folder-item.tsx)). A document-level `paste` handler imports pasted media unless the target is an input, textarea or `contentEditable` (create-engine.ts, `onPaste`).
- **Drag inside DOM panels** is a plain hook: `setPointerCapture` on the target, `pointermove` and `pointerup` on `window`, `select-none` on the body during the drag ([apps/web/src/hooks/use-drag.ts](https://github.com/diffusionstudio/editor/blob/main/apps/web/src/hooks/use-drag.ts)).
- **Performance.** No `will-change` anywhere on the stage; the canvas is repainted each tick. Panel layout changes keep the picture still by moving the camera back by the panel's shift, measured before and after the toggle (canvas.tsx, the `uiVisible` effect).

What to take: the camera as a small pure module with `screenToWorld`, `pan`, `zoomAt` (anchor-preserving, clamped against the clamped scale), `fit`; absolute-from-origin drags; pointer capture with `pointercancel` and `blur` cleanup; one non-passive wheel listener with `deltaMode` normalisation; drops converted through `screenToWorld`; a document-level paste that yields to editable targets; UI state kept out of the saved record. What not to take: the `<canvas>` renderer and the ECS. Their items are rasterised clips; ours are images, video frames and HTML text that must stay selectable and editable.

### Camera math references

- **tldraw** (https://github.com/tldraw/tldraw; its own license since v3, not MIT, with a watermark or paid key for production, so read for the math only): the camera is `{x, y, z}` with `page = screen / z - camera` and `screen = (page + camera) * z` ([Editor.ts, `screenToPage`, `pageToScreen`](https://github.com/tldraw/tldraw/blob/main/packages/editor/src/lib/editor/Editor.ts)). Shapes are DOM nodes inside one `div.tl-html-layer` whose transform is `scale(z) translate(x, y)` with a sub-pixel offset that keeps layers registered ([getHtmlLayerTransform.ts](https://github.com/tldraw/tldraw/blob/main/packages/editor/src/lib/utils/getHtmlLayerTransform.ts), [DefaultCanvas.tsx](https://github.com/tldraw/tldraw/blob/main/packages/editor/src/lib/components/default-components/DefaultCanvas.tsx)). Their pinch handler keeps a `pinchState` of `not sure`, `zooming`, `panning` for two-finger touch, because a two-finger gesture on a phone is a pan until the fingers' distance changes enough ([useGestureEvents.ts](https://github.com/tldraw/tldraw/blob/main/packages/editor/src/lib/hooks/useGestureEvents.ts)). Their canvas events take `setPointerCapture` on down and release on up ([useCanvasEvents.ts](https://github.com/tldraw/tldraw/blob/main/packages/editor/src/lib/hooks/useCanvasEvents.ts)).
- **Excalidraw** (MIT): `scene = (client - offset) / zoom - scroll` and back ([packages/common/src/utils.ts, `viewportCoordsToSceneCoords`](https://github.com/excalidraw/excalidraw/blob/master/packages/common/src/utils.ts)). It draws on `<canvas>` because its content is freehand strokes, and edits text through a `<textarea>` positioned over the drawn text. That is the trade a `<canvas>` forces and the reason not to take it here.
- **Solid Primitives** (MIT): `@solid-primitives/pointer` offers `createPointerListeners` and `createPerPointerListeners` (follow one pointer from down to up) and `@solid-primitives/resize-observer` offers `createResizeObserver` ([pointer/src/index.ts](https://github.com/solidjs-community/solid-primitives/blob/main/packages/pointer/src/index.ts), [resize-observer/src/index.ts](https://github.com/solidjs-community/solid-primitives/blob/main/packages/resize-observer/src/index.ts)). The Solid 2 builds are the `next` prereleases (`components.md`), a second prerelease train. Together they save about forty lines over the hand-written listeners this app already has (`Calendar.tsx` drag, `viewport.ts` media query). Do not add them; copy the shape: listeners added in setup, removed in `onCleanup`, one pointer id followed.

Both tldraw's `{x, y, z}` and Diffusion Studio's six-number matrix describe the same thing. We never rotate or skew the view, so three numbers are enough and read better in a store.

## Recommendation: DOM items under one transformed world layer

Build the canvas as ordinary DOM: a viewport `div` that clips, one child `div` (the world layer) with `transform: translate(x px, y px) scale(z)` and `transform-origin: 0 0`, and each item an absolutely positioned child of the world layer at its world coordinates. No `<canvas>`, no WebGL, no new dependency.

Why:

- The items are `<img>`, `<video>` and HTML previews with text the user edits in place. The browser already does their hit testing, focus, text selection, caret, IME, scrolling inside a long preview, `alt` for screen readers and `:focus-visible`. On a `<canvas>` every one of those is re-implemented or overlaid (Excalidraw's textarea overlay is the proof).
- Images and videos under a `transform` are composited by the GPU; panning and zooming cost one style write per frame. A dozen media items and up to seven previews are far below the point where a `<canvas>` wins.
- Playwright can find and read DOM items by role and label, the way every spec in `e2e/specs` already works. A `<canvas>` would need image comparison.
- The owner's rules: no heavy dependency, no `@floating-ui`. Everything here is pointer events, one wheel listener, one transform, and a small camera module.

Costs to accept: text inside the world layer scales with `z`, so at 50% a preview's text renders at half size (fine; that is what Figma does). Blurry text at non-integer scale is avoided by snapping `z` to 2 decimals and the translation to device pixels. Keyboard focus into a scaled `<textarea>` works; the caret scales with it.

### Camera and gestures

One module, pure functions, no DOM:

```ts
// apps/web/src/canvas/camera.ts (sketch)
export interface Camera { readonly x: number; readonly y: number; readonly z: number }
export const ZOOM = { min: 0.25, max: 4 } as const
export const toWorld = (c: Camera, sx: number, sy: number) => ({ x: (sx - c.x) / c.z, y: (sy - c.y) / c.z })
export const toScreen = (c: Camera, wx: number, wy: number) => ({ x: wx * c.z + c.x, y: wy * c.z + c.y })
export const pan = (c: Camera, dx: number, dy: number): Camera => ({ ...c, x: c.x + dx, y: c.y + dy })
/** Zooms by `factor` keeping the world point under (sx, sy) still; the factor is resolved against the clamped scale. */
export const zoomAt = (c: Camera, sx: number, sy: number, factor: number): Camera => {
  const z = Math.min(ZOOM.max, Math.max(ZOOM.min, c.z * factor))
  const s = z / c.z
  return { z, x: sx - (sx - c.x) * s, y: sy - (sy - c.y) * s }
}
export const fit = (viewport: { width: number; height: number }, bounds: Rect, padding = 48): Camera => { /* min of the two ratios, never above 1, centred */ }
```

`sx, sy` are pointer coordinates relative to the viewport's `getBoundingClientRect()`. The world layer's style is written from a Solid effect over a `createStore<Camera>`; writes that happen several times in one frame (wheel bursts) are coalesced by setting the store inside one `requestAnimationFrame` callback that is cancelled and rescheduled on each event, justified in a comment as the plan requires. The handlers are a second module, `apps/web/src/canvas/gestures.ts`, exporting one `attachCanvasGestures(viewport, camera, setCamera)` that returns a cleanup:

- `wheel` (non-passive, `preventDefault`): `deltaMode` scaled by `[1, 16, 600]`, `deltaY` clamped to 50; Ctrl or Meta zooms at the pointer with `Math.exp(-dy * 0.01)`; otherwise pans. Over the composer and over a preview's text box the event is not handled: the composer stops propagation, so its own scrolling works.
- `pointerdown` on empty canvas (the viewport itself or the dotted background, not an item): capture the pointer, record `start`; `pointermove` sets `camera = start + (pointer - pointerStart)`; `pointerup`, `pointercancel`, `lostpointercapture` and `window blur` end it. Middle button pans anywhere. Space-to-pan is not needed: there is no drawing tool competing for the left button.
- Two-finger touch: track two pointer ids; the camera pans by the midpoint delta and zooms at the midpoint by the distance ratio, with tldraw's rule that the gesture is a pan until the fingers' distance has changed enough to call it a zoom. `touch-action: none` on the viewport.
- Double-click on empty canvas: zoom to fit all items (`fit`). A `1:1` button and `Fit` button in a small corner control do the same for the keyboard.
- Items: a `pointerdown` on an item captures the pointer and moves the item in world units (`delta / z`), origin plus delta, writing `x, y` into the draft store on each move and marking the draft dirty on `pointerup` only (one autosave per gesture). Under 4 px of travel is a click, which selects. Arrow keys move the focused item by 8 world px, Shift for 64 (plan principle 6: every drag has a visible, keyboard equivalent).

### Drag between surfaces

Three kinds of movement, two mechanisms:

| Movement | Mechanism | Why |
| --- | --- | --- |
| OS files onto the canvas or the composer | HTML5 `dragover` and `drop` on the viewport (`DataTransfer.files`), plus `paste` on the document that yields to editable targets | Only HTML5 DnD sees external files; `paste` is how screenshots arrive |
| Canvas item to the composer's media row, and back | The same pointer drag that moves items. On each move, `document.elementFromPoint` finds whether the pointer is over the media row (`data-drop="post"`) or over the canvas; the row highlights; on `pointerup` the item is added to `draft.media` (and removed from `draft.canvas`, or kept, see open question 3) | Pointer events give a smooth ghost under one coordinate system and work on touch; HTML5 DnD has no pointer position on `drag` events in Firefox and does not fire on touch |
| Keyboard | "Add to post" and "Back to canvas" buttons on each item and each composer thumbnail | Power paths are additive |

### Where state lives

- `Draft` (today in `Compose.tsx`) moves to `apps/web/src/compose/draft.ts` and gains `canvas: Array<CanvasItem>` (`assetId, x, y, w, h, z`). It is saved content.
- Camera, selection, hover, the dragging item and its ghost are UI state in the page, never saved. The camera is per tab: keep it in memory only (reopening a post fits to content). Not `localStorage`: a second device has another viewport.
- Autosave (owner decision 2 in `plan.md`): a save is scheduled when the draft is dirty and the user is idle for 800 ms, or at once on `pointerup` after a canvas move, on blur of the page, and on `visibilitychange` to hidden (with `keepalive`, as `api.ts` already does for small bodies). The first save of a new post happens on the first change (text, media or canvas), through `createPost` with the ULID the page already mints, so a dropped file has a post row to belong to. A save in flight blocks the next; the next carries the newest draft.

## Data model and API

### Where canvas media is stored

Two options were weighed.

**A. JSON column on `post`** (`canvas_json TEXT NOT NULL DEFAULT '[]'`), mirroring `media_json`. Replaced whole on every save by the same `UPDATE post ... WHERE revision = ?` that already fences concurrent writers with `mutation_token`. No extra statement in the batch, no extra read in `hydrate`, the same replay semantics (`mutationKey` hashes it). Deleting a post deletes it with the row.

**B. Table `post_canvas_item`** (`post_id, asset_id, x, y, w, h, z, position`, fenced like `post_variant` with `EXISTS (SELECT 1 FROM post WHERE id = ?1 AND mutation_token = ?2)`). Two more statements per save and one more query per `hydrate`, as variants cost today. It would pay off only if items were updated one at a time through their own endpoint.

Recommendation: **A**. The one-API rule and autosave both replace the whole draft on each save, and the Free plan's 10 ms CPU budget argues for fewer statements. SQLite's `json_each` still answers "which posts reference asset X" when a cleanup needs it, as it would for `media_json`.

Migration **`0014_post_canvas.sql`** (the last is `0013_channel_group.sql`):

```sql
-- Media kept with a draft but not in the post: where each sits on the compose canvas.
-- [{assetId, x, y, w, h, z}] in world pixels; replaced whole on every save like media_json.
ALTER TABLE post ADD COLUMN canvas_json TEXT NOT NULL DEFAULT '[]';
```

`e2e/check-migrations.ts` (run by `migrations.spec.ts`) applies it over seeded data, which an `ADD COLUMN ... DEFAULT` passes.

### Contract (`packages/domain/src/api.ts`)

```ts
/** A piece of media on the compose canvas, kept with the draft and not published. World pixels; z orders overlaps. */
export const CanvasItem = Schema.Struct({ assetId: Schema.String, x: Schema.Finite, y: Schema.Finite, w: Schema.Finite, h: Schema.Finite, z: Schema.Int })
export const MAX_CANVAS_ITEMS = 24

Post      gains  canvas: Schema.Array(CanvasItem)
PostInput gains  canvas: Schema.optional(Schema.Array(CanvasItem))
```

The `create` and `update` descriptions gain one sentence: "`canvas` lists media kept with the draft but not posted, with where each sits on the compose canvas (up to 24); omitted means none." No new endpoint, so `SURFACES` in `e2e/specs/parity.spec.ts` does not change and the contract-coverage test keeps passing. The MCP `create_post` and `update_post` tools spread `CreatePostInput.fields` and `UpdatePostInput.fields`, so they take `canvas` with no change to `mcp.ts`. The CLI's `posts update` reads the post and sends `media` and `variants` back unchanged; it must now send `canvas` back too (`apps/cli/src/main.ts`, the one line near `c.posts.update`), or every CLI edit would clear the canvas.

### Server (`apps/worker/src/posts.ts`)

- `checkMedia` already loads the post's assets in one `findAssets` query. Extend it to load `media ∪ canvas` asset ids in that same query, refuse an unknown or foreign asset with `Invalid` (`problems.canvas`), refuse more than `MAX_CANVAS_ITEMS`, and skip the alt-text requirement for canvas-only items (alt text is for what gets published; it is written when the item enters the post, by the existing describe path). Items also in `media` are allowed on the canvas: the canvas is a scratch space, the post is the selection.
- `createPost` and `updatePost` write `canvas_json` beside `media_json`; `hydrate` reads it; `mutationKey` includes it (sorted by `assetId`, so moving an item changes the key, which is right: a moved item is an edit).
- `planPublications` and `snapshotMedia` do not change: publication snapshots only ever name `post.media`. Canvas media is never published.
- Deleting a post deletes the column with the row. Media assets are untouched, as today: `media_asset` rows and R2 objects are removed only when the account is deleted (`accounts.ts`, `removeFiles`). Images are deduplicated per workspace by SHA-256, so one asset can belong to several posts and cannot be deleted with one of them. A canvas of 24 items is at most 24 × 976 KB of images or a few videos; the canvas adds no new leak, it makes the existing one (assets outlive their posts) a little more visible. See open question 5 for a sweep.
- Publishing a post leaves its canvas alone. Editing a published post still shows the scratch media.
- CPU: the added work per save is a JSON parse of up to 24 small objects and a sort; the asset check rides the query `checkMedia` already runs. Under 0.2 ms. No new request type.

### Limits

- Count: `MAX_CANVAS_ITEMS = 24`, checked by the server and shown by the web app ("The canvas holds 24 items").
- Bytes: unchanged from upload (`MAX_IMAGE_BYTES` 20 MB, `VIDEO_TARGET.maxBytes` 95 MB). The composer already encodes images to at most 976 KB before upload.
- The saved body: 24 items is about 2 KB of JSON, inside the 60 KB `keepalive` limit `api.ts` checks.

## Previews per network

One component per network under `apps/web/src/components/previews/`, each a pure render of `{ channel, text, media, rules }` with no fetches. All derive the counter and problems from `rulesFor(channel.network, channel.limits)` and `validateVariant`, which `ChannelCard` uses today, so a preview and the composer tab can never disagree.

| Network | Header | Text | Media | Notes |
| --- | --- | --- | --- | --- |
| Mastodon | avatar, display name, `@handle@instance` | full text up to `limits.maxChars`; links count as `urlLength` (23) | 1 full width; 2 side by side; 3 one tall left, two stacked right; 4 in a 2×2 grid; one video with controls | Content warning not modelled; no link card (no server fetch) |
| Bluesky | avatar, display name, `@handle` | 300 graphemes; over the limit shown in `--destructive` from the 301st | same grid as Mastodon | Link text shown as is; Bluesky's own card needs a server fetch, skipped |
| Threads | avatar, handle | 500 graphemes | 1 image; 2 or more as a horizontal carousel strip | JPEG and PNG only, the rule already says so |
| Instagram | avatar, handle | caption under the media, 125 characters then "more" (click expands) | square-ish frame: first image shown at the 4:5 to 1.91:1 aspect the rule allows, dots for a carousel; video as a Reel frame 9:16 | `requiresMedia`: the preview shows an empty frame with the rule's message |
| TikTok | handle | caption over a 9:16 frame, 2200 characters | the one video, poster frame; no images (`maxImages: 0`) | Privacy and disclosures from `TikTokPanel` shown as small labels under the frame |
| X | avatar, display name, `@handle` | 280 weighted (`xLength`), the credits note (`xCostCents`) in the footer | same grid as Mastodon | One `$cashtag` rule shown as a problem, from `validateVariant` |
| Test network | handle | 500 graphemes | grid | Used by the e2e suite |

Media in a preview is `draft.media` filtered by what the network takes (a video-only network shows the video, a TikTok preview with four images shows the rule's problem and no grid), using the facts already on `DraftMedia`. Alt text is not drawn (networks do not show it) but is in the `alt` attribute.

### Editing in a preview

Use a `<textarea>` styled as the preview's text (transparent background, inherited font, no border, `field-sizing: content` where supported and a hidden mirror `div` for height elsewhere), not `contentEditable`. Reasons: plain text only is guaranteed, `plaintext-only` is uneven across browsers, paste never brings markup, `value` binds to the store like every other field, and Playwright's `fill` works. The textarea's `aria-label` is "Text for {handle}" as `ChannelCard` names it today, so `publish.spec.ts` and `x.spec.ts` keep finding it.

Binding: the preview's textarea reads `draft.overrides[channel.id] ?? draft.body`. On input, if the channel has no override, the keystroke edits `draft.body` (every preview without an override follows); a "Customize this copy" button in the preview header creates the override, after which input edits `draft.overrides[channel.id]` and "Use shared text" removes it. Both are exactly `ChannelCard`'s `onOverride` today, so the copy tabs of `plan.md` phase 3 and the previews are two views of one store path. A small label in the preview header says "Shared text" or "Custom copy" so the user knows which they are editing. Open question 2 asks the owner to confirm the first-keystroke rule.

The preview that is being edited stays in place: previews are laid out in a row above the composer in world coordinates, re-laid when the selection changes, and the camera does not move while a textarea has focus.

## Phone

Below `md` (`useNarrow`, 767 px), the canvas is not a pan-and-zoom surface: dragging fights scrolling and a 390 px screen cannot show a composer, previews and scratch media at once.

- Layout: one scrolling column, `100dvh`, the composer docked at the bottom above the safe area with 44 px controls (`mobile-native` rules already in `plan.md`).
- Canvas media: a horizontal strip with `scroll-snap-type: x mandatory`, each item a 96 px thumbnail with "Add to post" on tap and a remove button; drop and paste still work; no free positioning (items keep their desktop `x, y`, the strip orders them by `x`).
- Previews: stacked vertically above the strip, collapsed to the header and first two lines each, one expanded at a time; the expanded one is editable.
- The same `Draft` store, the same autosave, the same components for items and previews; only the `Stage` is replaced by the strip. A `useNarrow()` switch in the page, not media queries inside the stage.

## Component breakdown (`apps/web`)

Add:

- `src/canvas/camera.ts`: `Camera`, `toWorld`, `toScreen`, `pan`, `zoomAt`, `fit`, `ZOOM`. Pure.
- `src/canvas/gestures.ts`: `attachCanvasGestures(viewport, get, set)` for wheel, pan, two-finger touch, double-click fit; returns a cleanup. `attachItemDrag(el, { onMove, onEnd, dropTargets })` for items, shared with the composer's thumbnails.
- `src/compose/draft.ts`: `Draft` (moved from `Compose.tsx`), `CanvasItem`, `createDraft(post?)`, `toInput(draft)` (today's `input()`), `createAutosave(draft, { id, post })` with the idle, gesture-end, blur and hidden triggers and the resend-on-visibility loop that `save` has today.
- `src/components/canvas/Stage.tsx`: viewport `div` (`touch-action: none`, dotted background), the world layer, the zoom control; renders children in world space.
- `src/components/canvas/CanvasMedia.tsx`: one item: `<img>` or `<video preload="none" poster>` (poster from `videoFrame` in `media/video.ts` at drop time, in memory only), selection ring, "Add to post", remove, arrow-key moves.
- `src/components/compose/Composer.tsx`: the docked card: To chips (accounts and groups, replacing the "Publish to" card), copy tabs (phase 3 of `plan.md`), the text box, the media row (drop target, thumbnails with alt one-liners, reorder), the bottom bar (attach, counter of the tightest chosen network, Saved indicator, Save draft, the split Publish button with the When popover).
- `src/components/previews/Preview.tsx` and `Mastodon.tsx`, `Bluesky.tsx`, `Threads.tsx`, `Instagram.tsx`, `TikTok.tsx`, `X.tsx`, `Fake.tsx`; `MediaGrid.tsx` shared by the grid networks.
- `src/components/compose/MediaStrip.tsx` and `PreviewList.tsx` for phones.

Change:

- `src/pages/Compose.tsx`: becomes layout only: `Stage` full-bleed with `CanvasMedia` and `Preview` children, `Composer` docked; the phone branch. `EditPost` keeps its keyed mount and media loading, plus the canvas assets (`getMedia` per `canvas[].assetId`, the same way).
- `src/api.ts`: nothing; `createPost` and `updatePost` already take the whole input.
- `src/components/MediaEditor.tsx`: unchanged; it is opened from the composer's attach and from a canvas item's "Edit" when crop or trim is wanted before adding to the post.
- `src/components/Sidebar.tsx`, `src/router.ts`: the `/canvas` entry stays until the Board moves into Accounts (not in this plan).

Keep these labels, which existing specs use: "Text" (the shared text box), "Add media", "Use image", "Alt text", "Publish", "Save draft", "Customize" (a longer name such as "Customize this copy" still matches), `variant-{channelId}` test ids and `counter`, "Text for {handle}".

## Phased build

Each phase ships on its own and extends `e2e/specs`. Before each phase's spec, list its failure modes at the top of the file as the parity spec does.

1. **Canvas in the contract** (1 day). Migration 0014, `CanvasItem`, `Post.canvas`, `PostInput.canvas`, server checks and writes, CLI `posts update` passes it back, OpenAPI sentences. e2e: `contract.spec.ts` gains a round trip (create with two canvas items, get, update moving one, 422 for a foreign asset and for 25 items); `parity.spec.ts` flow creates its post with one canvas item and compares what REST, MCP and the CLI read back; `migrations.spec.ts` passes over seeded data.
2. **Stage and docked composer** (2 days). `camera.ts`, `gestures.ts`, `Stage`, `Composer` extracted with today's behaviour, drop and paste onto the canvas creating items (upload through `api.upload` as `attach` does), autosave. e2e: a `.png` dropped on the stage (a `DataTransfer` built in `page.evaluate`) appears as an item, a reload shows it in the same place, Ctrl+wheel at a point keeps the item under the pointer within 1 px (read `getBoundingClientRect` before and after), a pan by `page.mouse` moves it by the same delta, the existing `images.spec.ts` and `video.spec.ts` pass unchanged against the docked composer.
3. **Drag between surfaces** (1.5 days). Pointer drag from an item to the media row and back, the drop highlight, "Add to post" and "Back to canvas", arrow keys. e2e: drag with `page.mouse` adds the asset to `media` in the saved payload (watch the page's `fetch` as other specs do), the item leaves the canvas list, the reverse drag restores it, keyboard-only path does the same.
4. **Previews, read-only** (2 days). The seven components and `MediaGrid`, laid out above the composer, following the selection. e2e: selecting Bluesky and Mastodon shows two previews whose counters equal the tabs' counters, a 301-grapheme text marks the overflow in the Bluesky preview and the publish button is blocked, four images on a TikTok preview show the video-only problem; screenshots of each network's preview saved under `results/` as artifacts.
5. **Editable previews** (1 day). The textarea binding and the Shared/Custom label. e2e: typing in the Mastodon preview with no override changes the shared text in the composer and the Bluesky preview; after "Customize this copy", typing changes only that preview and the saved `variants` carries it (`publish.spec.ts`'s override assertion moves here and stays green).
6. **Phone** (1.5 days). `MediaStrip`, `PreviewList`, the column layout. e2e at 390×844: strip scrolls, "Add to post" works, the composer stays docked with the keyboard open (`visualViewport` resize), screenshots.
7. **Board into Accounts** (not sized here): `pages/Canvas.tsx` is replaced by a redirect to `/accounts?view=board`, the board itself reuses `Stage` and `camera.ts`.

About nine working days before phase 7.

## Risks

- **Autosave and revisions.** Two devices editing one draft will conflict (409) on the second save. Show "Edited elsewhere, reload to continue" and stop autosaving until reload; never merge. Today's manual save has the same conflict, only rarer.
- **A dropped file before the post exists.** The first drop on a new post creates the post with an empty body. `createPost` allows that (only scheduling validates text). The Agenda will list an empty draft; the composer's Saved indicator makes the cause visible, and `deletePost` cleans up.
- **Scratch media outlives posts.** Already true for `media_json`; the canvas makes it more common. Open question 5.
- **Wheel capture.** The stage must call `preventDefault` to stop page scroll and browser zoom, which also disables scrolling in a long preview under the pointer. The preview's textarea and the composer stop propagation, so the browser scrolls them. Test on a trackpad: Safari sends pinch as Ctrl+wheel with fractional deltas.
- **Video items.** A `<video preload="metadata">` per item would open up to 24 range requests on load. Items render a poster made at drop time (`videoFrame`) and, after a reload, a static frame fetched once by `preload="metadata"` only for items inside the viewport (an `IntersectionObserver` on the stage). Keep the cap at 24.
- **Zoomed text rendering.** Non-integer scales blur text in some browsers; snap `z` to steps (0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4) on wheel release and round the translation to device pixels.
- **Playwright and pointer capture.** `page.mouse` drives pointer events through Chromium's input pipeline, so `setPointerCapture` and `elementFromPoint` behave as in a real session; drops of files need a `DataTransfer` built inside `page.evaluate` (the Calendar specs already drag with `page.mouse`).
- **CPU on the Worker.** The new work rides existing queries. The one thing to watch is `mutationKey` hashing a longer JSON; 2 KB is nothing. Read `$workers.cpuTimeMs` for `PATCH /v1/posts/:id` after the deploy as the one-API doc did.
- **The copy tabs and the previews must not drift.** Both read the same store path and the same `rulesFor`; a shared `copyOf(draft, channel)` helper in `draft.ts` is the one place that resolves override-or-shared.

## Owner decisions (Nov 8)

- **Canvas items in the post stay on the canvas** with a tick that marks them as in the post. Dragging into the composer adds the asset to `media` and keeps the canvas item; removing it from the post clears the tick. No "Back to canvas".
- **Every account has its own copy from the start.** Each selected account's copy exists the moment it is selected, seeded from the composer text, so the first keystroke in a preview edits that copy with no extra work. Typing in the composer updates every copy not yet edited in its preview; editing a preview makes that copy the account's own. No "Customize this copy" button.
- **Orphan media cleanup:** a weekly cron deletes `media_asset` rows and R2 objects older than 7 days that no `post.media_json`, `post.canvas_json` or publication snapshot names.
- **Order:** round-2 shell and command palette first, then this plan.
- Defaults kept: camera fits to content on open, 24 items, phone strip plus stacked previews.

## Open questions for the owner

1. Canvas items also in the post: when an item is dragged into the composer, does it leave the canvas (the canvas is "not yet posted" media) or stay (the canvas is "all media of this draft", with a tick on the ones posted)? The plan assumes it leaves and "Back to canvas" returns it.
2. Editing a preview that shows shared text: edit the shared text (every preview follows) until "Customize this copy" is pressed, as planned, or make the first keystroke create the override for that account?
3. Should the canvas remember the camera per post (saved with the draft, like Diffusion Studio does) or always fit to content on open (planned)?
4. 24 items and no byte cap beyond today's upload limits: acceptable, or lower?
5. Orphan media: assets outlive their posts today and the canvas adds to that. Plan a weekly cron that deletes `media_asset` rows (and R2 objects) older than 7 days that no `post.media_json`, `post.canvas_json` or publication snapshot names, or leave it until storage shows a cost?
6. Phone: is the horizontal strip plus stacked previews acceptable, or should phones get a plain list without previews until a later round?
7. Order of work against `plan.md`: phase 2 here extracts the composer; `plan.md` phase 3 (copy tabs) and phase 6 (drafts rail) touch the same component. Build the tabs inside the docked composer in the same pass, or finish `plan.md` phase 3 first?
