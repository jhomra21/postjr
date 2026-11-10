# Round 3, audit 1: Compose canvas, docked composer, previews, publish

Date 2026-11-10. Checkout `claude/keen-noether-1lmham`. Scope: canvas, docked composer, previews, publish split button, schedule popover, drafts rail, autosave, departure toast, phone layout. No app code was changed.

Evidence lives in `e2e/results/ui-audit-1/` (PNG plus a `.json` DOM snapshot with the same stem). Paths below are relative to that folder. Every row was reproduced with `e2e/specs/zz-audit-1.spec.ts` (deleted when this audit finished; the screenshots and JSON stay). Gap runs added by this pass carry the `g-` prefix.

Not reproduced, so not reported as findings: real iOS keyboard behaviour (the keyboard was simulated by shrinking `visualViewport`, see #29), touch-only hover behaviour, and 16 px input zoom on iOS (`ui/input.tsx` is `text-sm`, 14 px; this needs a phone).

## 1. Findings

Severity: **broken** = data lost, wrong data, or action unreachable. **ugly** = visibly wrong or misleading. **rough** = works but costs the user effort.

| # | Surface | Viewport | Sev | Steps | Happens vs expected | Screenshot | Likely cause | Fix |
|---|---|---|---|---|---|---|---|---|
| 1 | Autosave, reload | 1440 | broken | Type "Edited and closed within 800 ms" in a saved draft, reload at once. | Text is gone, the draft reopens as "Original". For a new draft, no post row exists at all (`posts: []`). Expected: the edit survives. The design doc promised a flush on blur and on `visibilitychange`. | `g-reload-edit-existing.png`, `g-reload-inside-debounce.png` | `compose/autosave.ts:7,173`: only an 800 ms timer; no `pagehide` or `visibilitychange` listener anywhere in `src` (grep). | On `pagehide` and `visibilitychange:hidden`, call `session.now()` with `keepalive: true`. |
| 2 | Schedule, Save draft | 1440 | broken | Choose Schedule, set a time, Save draft, reload. | The button reads "Publish" (post now) and the chosen time is gone. A user who returns and presses Ctrl+Enter publishes at once. Expected: the draft keeps its time, or the button says what it will do. | `draft-schedule-lost-on-reload-settled.png` | `compose/session.ts:72-73`: `when` starts as "now" unless a copy is already scheduled; a draft has no stored time. | Store `dueAt` on the draft, or reset the button to a visible "Publish now" state and warn when a time is dropped. |
| 3 | Canvas, duplicate media | 1440 | broken | One asset placed twice on the canvas. Drag the second copy. Then remove "image 2". | Dragging copy 2 moves copy 1 (`x:420,y:30`, copy 2 unchanged). Removing image 2 deletes copy 1. Expected: the copy you touched. | `duplicate-asset-drag.png`, `duplicate-asset-remove-second.png` | `pages/Compose.tsx:41` finds the index by `assetId`, so it always returns the first match. | Use `draft.canvas.indexOf(item)`, or give each canvas item its own id. |
| 4 | Selected accounts, long handle | 360, 390 | broken | Choose an account named `@bartholomew.fitzgerald@very.long.instance.social`. | Page scrolls sideways (`scrollWidth` 417 on a 360 and 390 screen). The chip's Remove button sits at x=412, off screen. | `many-selected-360.png`, `many-selected-390.json` | `AccountPicker.tsx:30-32` chip has no `max-w` or `truncate`; `CopyTabs.tsx:24-31` tab has no `min-w-0`. | `min-w-0 max-w-full` on the chip, `truncate` on the handle, `shrink-0` on Remove; same for the tab. |
| 5 | Canvas Fit with 24 items | 1024 | broken | Open a post with 24 items and three accounts, press Fit. | 4 items sit outside the stage and 12 sit under the preview cards (`outsideStage:4, underPreviews:12`). Zoom stays at 25%. Expected: everything visible. | `g-fit-1024.png`, `canvas-24-fit-1024.png`, `g-fit-metrics.json` | `canvas/camera.ts:19,60`: zoom floor 0.25 stops Fit. `Stage.tsx:43-53` subtracts the previews' height, but the previews span the stage's full width. | Lower `ZOOM.min` to 0.1, and fit into the area above the previews. |
| 6 | Canvas vs previews | 1024 | ugly | Open any post with a few images, two or more accounts. | Preview cards float over the canvas and block pointer events (`pointer-events-auto`), so images under them cannot be grabbed. | `canvas-preview-overlap-1024.png` | `Compose.tsx:77` previews row is a full-width interactive layer above the stage. | Let the row pass pointer events through except on cards, or stack previews beside the stage. |
| 7 | Layout, canvas width | 1024 | ugly | Open `/compose` at 1024 with the drafts rail open. | The stage is 496 px wide (x=528 to 1024): sidebar plus rail take 52%. | `g-fit-1024.png` | `Compose.tsx:194` plus `DraftsRail.tsx:119` (`w-[272px]`) plus the 16rem sidebar. | Fold the rail to its 44 px strip below 1280. |
| 8 | Canvas Fit ignores notes | 1024 | broken | Image at 0,0 and a note at x=1500. Press Fit. | Note stays off the stage (x=1421). Fit covers images only. | `canvas-fit-ignores-note-1024.png` | `Compose.tsx:33` passes `draft.canvas.filter(isCanvasMedia)` to the stage. | Pass every canvas item to `items`. |
| 9 | Note dropped at right edge | 1440 | broken | Drop `harbour-notes.md` at x=1390. Press Fit. | The 300 px note stays at x=1390 to 1690, mostly offscreen and unreachable (`hit:false`). | `note-only-fit-right-edge.png` | `Stage.tsx:125-127` clamps only y (`worldAtVisible`), not x; Fit has no items to fit (#8). | Clamp x inside the stage; fix #8. |
| 10 | Canvas note keyboard | 1440 | rough | Focus a note card, press ArrowLeft. | Nothing moves; notes cannot take focus. Images move with arrows. | `note-keyboard-no-move.png` | `CanvasNote.tsx:41-48`: no `tabindex`, no key handler. | Copy the key handling from `CanvasMedia.tsx:55-73`. |
| 11 | Canvas item under dock | 1440 | ugly | Drag an image down past the composer. | It drops behind the composer; only its bottom edge shows over the footnote (y=780 on a 900 screen). | `g-item-dragged-under-dock.png` | `CanvasMedia.tsx:40-41` applies no limit; only drops clamp. | Clamp y to the visible area while dragging. |
| 12 | Account picker, long handle | 360, 390 | ugly | Open "Account or group" with the long handle. | Handle and network label are cut off by the popover edge. | `accounts-menu-360.png`, `accounts-menu-390.png` | `AccountPicker.tsx:72-74` row has no `min-w-0`/`truncate`; `ui/popover.tsx:82` uses `w-max` with `overflow-y-auto`. | `min-w-0` and `truncate` on the handle, `shrink-0` on the network label. |
| 13 | Copy tabs on a phone | 390 | ugly | Choose four accounts. | Tabs wrap into three rows and push the text box down; plan.md said the strip scrolls. | `tiktok-settings-phone.png`, `many-selected-360.png` | `CopyTabs.tsx:24` `flex-wrap`. | `overflow-x-auto flex-nowrap`, `shrink-0` tabs, snap. |
| 14 | Slash menu rows | 360, 1024 | ugly | Type `/to ` with the long handle. | Label and detail collide or clip. | `slash-long-360.png`, `slash-long-1024.png` | `SlashMenu.tsx:64-65` no `min-w-0`, no `truncate`. | `min-w-0 truncate` on label, `shrink-0` on detail. |
| 15 | Slash menu, long text | 1024x420 | broken | Type 30 lines, then `/`. | Menu is at y=-433, fully off screen. Expected: visible. | `g-slash-long-text-1024x420.png` | `SlashMenu.tsx:21-27` pins to the top of the whole text box, not the caret, so it follows the scrolled dock off screen. | Pin to the caret line and clamp to the viewport. |
| 16 | Slash command text autosave | 1440 | rough | Type `Ready for tomorrow /to editor`, wait for Saved. | Server holds the command text (`body` includes `/to editor`) before Enter runs it; the rail title shows it. | `slash-command-saved-before-enter.png` | `Composer.tsx:101-104` writes the draft before `slashMenu.onInput`. | Skip autosave while a slash menu is open. |
| 17 | Slash menu and Tab | 1440 | rough | Type `/`, press Tab. | Focus goes to "Attach media" and the menu stays open. | `slash-menu-survives-tab.png` | No blur or focusout close (grep in `src`: only `tooltip.tsx`, `toast.tsx`). | Close on `focusout` of the text box. |
| 18 | `@` mentions | 1440 | rough | Type `@editor`. | Nothing. `audit.md` listed `@` account switching as a power path. | `at-mention-no-picker.png` | Not built (grep for `@` handlers in `compose/`: none). | Build it, or drop it from the plan. |
| 19 | Copy tabs keyboard | 1440 | rough | Focus "All accounts", press ArrowRight. | Selection stays on "All accounts"; tabs are `role=tab` with no roving focus. | `copy-tabs-arrow-key.png` | `CopyTabs.tsx:24-31` plain buttons. | Roving `tabindex` plus arrow, Home and End keys. |
| 20 | Note editor, Escape | 1440 | rough | Open a note tile's editor, press Escape. | Editor stays open and focused. The alt editor closes on Escape. | `note-editor-escape-does-not-close.png` | `MediaRow.tsx:151` has no `onKeyDown`; `:144` has it. | Reuse `closeOnEscape`. |
| 21 | Note editor length | 1440 | ugly | Paste 12,000 characters into a note tile. | Accepted, then the draft shows "Not saved" (limit 10,000). | `note-editor-exceeds-contract-limit.png` | `MediaRow.tsx:151` has no `maxlength`; `CanvasNote.tsx:47` has it. | Add `maxlength={10_000}`. |
| 22 | Attach with four images | 1440 | rough | Post with four images; try to attach a `.md`. | Attach is disabled, so notes cannot be added either. | `four-images-attach-disabled.png` | `Composer.tsx:141,168` use `full()` (`session.ts:109`) for all files. | Enable for text files; limit by type. |
| 23 | Schedule, past time | 1440 | ugly | Pick 2020-01-01 09:00 in the popover. | Picker accepts it with no message; the button says "Wed 09:00" (no date); the error shows only after Publish, below the composer. | `schedule-past-time-accepted-in-picker.png`, `schedule-past-submission.png` | `PublishButton.tsx:15` (weekday and time only), `:77` (no `min`). | Set `min`, show an inline error, include the date in the label. |
| 24 | Save status after a rejected publish | 1440 | ugly | Publish with the past time, then pick "Tomorrow 9:00". | Label stays "Not saved" though the draft saved; it never clears. | `schedule-past-submission.json`, `schedule-quick-time.json` | `session.ts:222` calls `session.fail` for a validation error; `when` and `at` are not in the autosave payload (`session.ts:237-243`). | Don't mark autosave failed for publish errors. |
| 25 | DST gap | 1440, New York | rough | Pick 2030-03-10 02:30. | Button silently reads "Sun 03:30". | `dst-nonexistent-0230.png` | `new Date(draft.at)` in `session.ts:172`; no check. | Detect the shift and say so. |
| 26 | Autosave failure | 1440 | ugly | Fail a save with 503, then restore the network. | "Not saved" stays for 4 s+ and later, with no retry and no button; the server keeps the old text. | `autosave-failed.png`, `g-failed-save-never-retries.png` | `autosave.ts:131-135` sets failed; nothing reschedules. | Retry with back-off and on `online`; add a Retry link. |
| 27 | Previews on a phone | 360 | ugly | Open the previews for two accounts. | Both stay open and push everything off screen; plan said one at a time. | `phone-two-expanded-previews.png` | `Preview.tsx:57` per-card `open` signal. | Hold one open id in the parent. |
| 28 | Notes strip on a phone | 360 | rough | Post with 1 image and 4 notes. | Notes (96 px tiles) push the image off the strip's first view. | `phone-notes-starve-images.png` | `MediaStrip.tsx` shows items in one scroller in canvas order. | Group images first, notes after a divider. |
| 29 | Phone touch targets and keyboard | 360, 390 | rough | Measure controls on a phone; open the schedule popover with the keyboard open (simulated). | Alt badge 26x15, canvas remove 24, tabs 28, Show drafts 28, Post actions 28, Publish 34 high; mobile-native wants 44. With a simulated 300 px visual viewport the popover opens at y=552, below the keyboard. | `g-phone-touch-targets.json`, `phone-keyboard-schedule.png` | `MediaRow.tsx:53,68`, `CopyTabs.tsx:11`, `ui/popover.tsx:82` (fixed, layout viewport). | Enlarge hit areas with padding; place popovers using `visualViewport`. |
| 30 | Alt text after a failed describe | 1440 | rough | Make `/describe` fail for an image. | Badge shows plain "ALT", the same as an empty alt; nothing says it failed. | `alt-describe-failed.png` | `MediaRow.tsx:67` has two states. | Add a failed state with Retry. |
| 31 | Zoom readout | 1440 | rough | Wheel-zoom over the canvas. | `aria-live="polite"` percentage announces every tick. | `g-wheel.json` | `Stage.tsx:137`. | Remove `aria-live`, or debounce. |
| 32 | Dot grid repaint | 1440 | rough | Pan or zoom. | The full-size dot background changes `background-size` and `-position` on every camera write. Not measured with a trace. | `g-wheel.json` | `Stage.tsx:107-110`. | Move the dots to a layer that transforms with the world, or make the grid a pattern in the world layer. |

Counts: broken 8 (#1, 2, 3, 4, 5, 8, 9, 15), ugly 11 (#6, 7, 11, 12, 13, 14, 21, 23, 24, 26, 27), rough 13 (#10, 16, 17, 18, 19, 20, 22, 25, 28, 29, 30, 31, 32). Total 32.

Held up (reproduced, nothing found): zoom with Ctrl+wheel keeps the point under the pointer (`g-wheel.json`); the 25th item is refused with an alert (`canvas-25-refused.png`); a double-click on Publish creates one post (`receipt-false.json`, one entry); all seven counters read "0 left" at the limit and "1 over" one past it (`limit-*-exact/over.png`); video with four images is refused (`video-with-four-images-refused.png`); keyboard reaches Post actions and the delete dialog (`delete-menu-keyboard.png`, `delete-dialog-focus.png`); the rail handles empty and mixed-script titles (`drafts-rail-many-empty-one-long.png`); multi-drop of images, video, note and a 6000x4000 PNG works and survives a reload (`multi-drop-reloaded.png`).

## 2. Motion

Tokens in `styles.css`: `--ease-out: cubic-bezier(0.23,1,0.32,1)`, `--ease-in-out: cubic-bezier(0.77,0,0.175,1)`, `--ease-drawer: cubic-bezier(0.32,0.72,0,1)`. Overlay exits (dialogs, sheets, popovers, menus, slash menu, palette) are out of scope.

### Existing motion

| # | Where | Today | Category / gate | Verdict |
|---|---|---|---|---|
| M1 | `ui/button.tsx:6` | `transition-[background-color,color,scale] 100ms ease-out`, `active:scale-[.97]`, `motion-reduce` off | Feedback, tens/day | Keep. Matches the 100 to 160 ms budget. |
| M2 | Departure toast, `styles.css` `[data-slot="toast"]` | `toast-in` 300 ms `--ease-out` from `translate: 0 100%`; exit 200 ms `--ease-in-out` | Spatial consistency, occasional | Keep. LOW: it uses keyframes, so a second toast restarts rather than retargets. A CSS transition with `@starting-style` would be interruptible. |
| M3 | Ferry, `toast-ferry` | `sail` 600 ms `--ease-in-out`, 400 ms delay, `translate: 14px 0` | Delight, rare enough; documented in round 2 | Keep. The 400 ms delay means the ferry moves after the toast has settled, which reads as one gesture. |
| M4 | Wave, `toast-wave` | `drift` 600 ms linear, animates `background-position` | Performance: paint, not composite | Keep, LOW. Tiny 10 px strip. Replace with `translate` on a wider pseudo-element if a frame drop shows up. |
| M5 | Marks, `toast-mark` | `tick` 200 ms `--ease-out`, delay `900ms + i*60ms`, `scale 0.9` to 1 | Choreograph: stagger 60 ms, total under 1.2 s | Keep. The wait for the ferry is meaningful (arrival, then ticks). |
| M6 | Reduced motion | Toast fades 200 ms `ease`; ferry, wave, marks `animation: none` | Accessibility | Keep. Gentle, not zero. |
| M7 | Canvas camera | No transition; 1:1 with pointer and wheel | Direct manipulation | Keep. |
| M8 | Item corner buttons, `CanvasMedia.tsx:8` | Instant `opacity` on hover and focus | Tens/day | Keep: instant is right at this frequency. |
| M9 | Drafts rail, `DraftsRail.tsx:119` | Width toggles with no transition | Documented in round 2 as layout, tens/day | Keep. |

Departure frames were captured at 0, 90, 180, 400, 600, 900, 1000 and 1200 ms with and without reduced motion (`departure-motion-*.png`, `departure-reduce-*.png`); I inspected the 600 ms frame. The reduced-motion CSS shows no ferry or tick motion.

Remove-animations gate on motion in scope: nothing needs deleting. No keyboard-triggered motion exists in the composer (slash menu opens instantly), and no `transition: all`.

### Additions (find-animation-opportunities)

| # | Where | Property, duration, easing | Trigger | Reduced motion | Gate |
|---|---|---|---|---|---|
| A1 | Fit, Zoom +/- and double-click on the canvas (`Stage.tsx:49-58`) | `transform` on the world layer, 180 ms, `--ease-out` | The buttons and double-click only, never wheel, drag or pinch | None (instant) | Frequency: tens/day, so near-imperceptible. Purpose: spatial consistency; today the whole canvas teleports. Eligible. Needs a feel check. |
| A2 | New thumbnail in the media row (`MediaRow.tsx:47`) | `opacity` 0 to 1 and `scale` 0.95 to 1, 150 ms, `--ease-out`, via `@starting-style` | Item added from canvas, drop, or attach | `opacity` only | Frequency: occasional. Purpose: preventing a jarring change; today the canvas item snaps back (`CanvasMedia.tsx:49`) while a tile appears elsewhere. Eligible. |

### Rejected

- Height animation when a phone preview opens (`Preview.tsx:57-58`): animates layout, and the real fix is #27.
- Slide indicator under the copy tabs (planned in round 2): tens of switches a day and keyboard-driven; and today's tabs have no indicator. Rejected.
- Crossfade for the Saved or Saving label: it changes on every typing pause. Rejected on frequency.
- Inertia after a canvas pan: the canvas is not a 100 times a day surface, and it adds main-thread work.
- Highlight ring fade on file drag (`Stage.tsx:105`): instant feedback is right at this frequency.

## 3. Top 10 to fix, in order

1. **#1** Reload inside the 800 ms window loses typed text. Silent data loss.
2. **#2** Draft schedule lost on reload; Ctrl+Enter then publishes at once.
3. **#3** Duplicate canvas items: dragging or removing the wrong one.
4. **#4** Long handle makes the whole page scroll sideways on a phone and hides Remove.
5. **#5, #8, #9** Fit and the canvas camera: 24 items hidden at 1024, notes ignored, off-edge notes unreachable. Fix them together in `camera.ts` and `Stage.tsx`.
6. **#26** Failed autosave never retries and offers no way to.
7. **#24** "Not saved" persists after a rejected publish, though the draft is saved.
8. **#15** Slash menu is off screen for long text.
9. **#20, #21** Note editor: no Escape, and no length limit so it fails to save.
10. **#23, #25** Schedule popover accepts past and non-existent times without saying so; the label hides the date.

## Parent verification (2026-11-10)

Checked at `cf67981` against code and PNGs: #1 (no `pagehide` or autosave `visibilitychange` flush; the only listeners are in `events.ts`, `publish.ts`, `MediaEditor.tsx`), #2 (`session.ts:72-73` restores "later" only from a scheduled copy or a `planned` URL), #3 (`Compose.tsx:41` `findIndex` by `assetId`; `duplicate-asset-drag.png` shows the first copy moved), #4 (`many-selected-360.png`: long handle tab cut at the edge), #5 and #6 (`g-fit-1024.png`: Fit stops at 25%, preview cards cover the third row), #8 (`Compose.tsx:33` passes only media to the stage; `canvas-fit-ignores-note-1024.png` shows no note after Fit), #15 (`g-slash-long-text-1024x420.png`: no menu on screen after `/`). All confirmed.
