# Composer balance plan

Status: plan only, no code changed. Written 2026-11-14 for a cheaper worker to implement.

The owner's words (2026-11-14), with a screenshot of the desktop card:

> I think our composer doesn't look balanced ... all the rows on the bottom are kind of doing too much and could be combined. Move attachments to be where the text is so it feels like it's part of the message. There should visibly be a way to delete it, not just hidden in the three dots. On mobile, the "To" label and the dotted "Add recipient" button are super separate; it doesn't look balanced, things look randomly placed.

How this was measured: from the classes in `Composer.tsx`, `AccountPicker.tsx`, `MediaRow.tsx`, `ThreadParts.tsx`, `CopyTabs.tsx`, `PublishButton.tsx`, and from the owner's screenshot (an 848px capture of the 680px card, so 1.25x). Fresh hill-climb shots could not be rendered in this worktree: `bun run --cwd e2e test` fails with `bun: command not found: playwright` because dependencies are not installed here. Step 0 of the implementation list renders the "before" shots first.

## 1. Diagnosis

### Desktop (1440, card 680px wide)

Rows at rest, top to bottom, with a saved one-account draft:

| # | Row | Height | Divider above | Controls |
|---|-----|--------|---------------|----------|
| 1 | To, chip, "Add recipient" | 50 | no | 2 |
| 2 | "Shared copy", "Customize per account", "…" | 40 | no | 2 |
| 3 | Text | grows | no | 1 |
| 4 | "+ Add to thread" | 42 | no | 1 |
| 5 | Paperclip, "Shorten links", counter | 46 | yes | 3 |
| 6 | "Delivery details", "Ask a client to approve…" | 49 | yes | 2 |
| 7 | Save draft, time pill, zone, Schedule | 61 | yes | 3 and a label |

What makes it look unbalanced:

1. **Four rows of chrome under one line of text.** Rows 4 to 7 take 198px. Rows 5 to 7 alone are 156px, three bands of nearly equal height (46, 49, 61) stacked under a 200px message block. The lower 44% of the card is controls, and none of the three bands reads as more important than the others.
2. **Three dividers in 156px.** Each divider claims its row is a separate section. Only one of them is: the send footer.
3. **Five left edges.** "To", the heading, the text and the paperclip glyph start 16px in. The "+" of "Add to thread" starts about 26px in. "Delivery details" starts 20px in. The Save draft label starts 31px in (its border is at 16). The eye finds no column.
4. **Four right edges.** The "…" glyph ends 16px from the edge, the counter 20px, "Ask a client to approve…" 31px, the Schedule button 16px.
5. **Every row from 5 down is a left item and a right item with 300 to 400px of nothing between them.** Three "barbell" rows in a row make the middle of the card look empty and the corners busy.
6. **A hole in the message.** The block is 200px minimum; one line of text and "Add to thread" use 82px. The 118px gap sits between "Add to thread" and the first divider, so it reads as a missing row.
7. **Attachments are not with the text.** The order in the DOM is text, thread parts, "Add to thread", issues, media. With no thread the tiles start 54px under the text (12px padding plus the 42px "Add to thread" row), not the 12px DESIGN.md asks for. With a thread they sit under the last part, although they belong to part 1. The control that adds them is one divider further down.
8. **Remove is two steps away.** A tile shows no control. The first click opens the tools (alt text, crop, view), and Remove is the last button there. That Remove is also drawn in rust (`text-rust-ink`), which DESIGN.md keeps for failures.
9. **Row 6 is not what it says.** "Delivery details" opens two help lines: "Drafts save as you write." and the keyboard shortcuts. Neither is a delivery detail, and a 49px row with a divider is spent on them. Its other half, "Ask a client to approve…", is already a menu item on a phone and a ghost button on desktop: one feature built twice.
10. **"Shorten links" is always on show** although it does nothing until the text holds a link.
11. **The zone floats.** "UTC−06:00" is a loose label between the time pill and the Schedule button, a third thing in a group of two.

A reader scans 14 controls and 1 label; 9 of them are under the text.

### Phone (390, card about 356px wide)

Rows at rest, top to bottom: the "Preview N versions" link (above the card), To, heading, text, "Add to thread", [divider] paperclip row, [divider] "Delivery details" with the save state, then outside the card the When field, the preview fold and the fixed send bar.

1. **"To" and "Add recipient" sit at opposite edges.** `AccountPicker`'s phone row is `justify-between`: "To" at the left edge, the dashed button at the right edge, about 250px apart, and the chips on a second line below both. The label names the chips, yet the chips are the furthest thing from it. The add control looks like a header action, not the end of the list it adds to.
2. **Three shapes of row in the first 150px.** The To row is label-left and button-right, the chip line is left-aligned, the heading row is label-left and two controls right. Nothing shares an anchor.
3. **The same three stacked bands as desktop**, taller: 56px (44px targets) and 52px, with two dividers. On a 844px screen the card spends about 150px on "Add to thread", the paperclip row and "Delivery details" before the When field appears.
4. **The paperclip row wraps.** Paperclip (44) plus "Shorten links" (about 150) plus the counter (about 135) is close to the 338px available; with two networks near their limit the counter drops to a second line on its own.
5. **Tiles 54px under the text**, as on desktop, and no visible Remove.

## 2. Proposed anatomy

The card becomes four parts: who (To), what (the message, with its own bar), and one footer. One divider, above the footer.

### Desktop

```
┌──────────────────────────────────────────────────────────────┐
│ To  [🦋 handle ×] [+ Add recipient]                           │ 1
│ Shared copy                      Customize per account ⌄   … │ 2
│ Text of the post                                             │ 3
│ ┌──────×┐ ┌──────×┐                                          │   media, 12px under the text
│ │      │ │      │                                            │
│ └──────┘ └──────┘                                            │
│                                                              │
│ 📎  + Add to thread   ◯ Shorten links     🦋 Bluesky limit · 231 left │ 4
├──────────────────────────────────────────────────────────────┤
│ [Save draft] All changes saved   [🕒 Sat Nov 21, 10:30 UTC−06:00 ⌄] [Schedule · Sat 10:30] │ 5
└──────────────────────────────────────────────────────────────┘
```

| # | Row | Spacing | Change |
|---|-----|---------|--------|
| 1 | To | `px-4 pt-3 pb-1.5` (12 top, 32px chips, 6 bottom): 50px | "To" and the chips become two grid columns, so a wrapped line of chips starts under the first chip, not under "To". See section 3. |
| 2 | Copy heading | unchanged: 40px, `pl-4 pr-2` | "Ask a client to approve…" joins "Delete" in the "…" menu at every width. |
| 3 | Message | text `px-4 pt-4 pb-3`; block `min-h-[200px]` | The block holds, in this order: the text, the media tiles, the open tile's tools, the notes, the thread parts, the issues list. "Add to thread" leaves it. |
| 4 | Message bar | `py-1.5 pr-4 pl-[7px]`, `gap-x-1`, 34px controls: 46px. No border above. | New. Replaces rows 4, 5 and 6 of today. |
| 5 | Send footer | unchanged: `border-t px-4 py-3`, 61px | The zone moves inside the time pill. |

Card height at rest goes from 446px to 397px. Rows 7 to 5, dividers 3 to 1, chrome under the text 198px to 107px.

**Media in the message.** `MediaRow` moves up to sit directly after the editor panel and before `ThreadParts`. The text keeps `pb-3`, the tile list has no top padding, so the first tile starts exactly 12px under the last line of text. Tiles stay 96px with an 8px gap on the text's 16px inset (`mx-2 px-2`), 12px under them (`pb-3`). The open tile's tools panel stays where it is, under the tiles. In a thread the tiles now sit under part 1, above "Part 2".

**Attach.** The paperclip is the first control of the message bar: a 34px ghost icon button whose glyph starts on the 16px inset (`pl-[7px]` on the bar, as today), tooltip and label "Attach media". It is the only attach control; there is no "+" tile. Drop and paste on the card stay as they are.

**Remove on every tile.** One shared `RemoveButton` in `MediaRow.tsx`, used by media tiles and note tiles:

- Always visible, at every width. No hover reveal.
- Position: the tile's top right corner. The visible part is a 24px disc, 4px from the top and right edges: `bg-card`, 1px `border-border`, a 12px `close` icon in `text-foreground`. On hover `bg-accent`; on focus the standard ring.
- Hit area: 32 by 32px with a mouse (the button is `size-8` anchored to the corner, the disc `p-1` inside it). 44 by 44px on a coarse pointer (`[@media(pointer:coarse)]:size-11`), still anchored to the corner. The rest of the 96px tile keeps opening the tools.
- Label: `aria-label="Remove image 1"`, `"Remove video 2"`, `"Remove notes.md"`. No visible text.
- It is a `<button>` that is a sibling of the tile's `role="button"` div inside the `<li>`, never nested in it. `attachItemDrag` already ignores presses that start on a `<button>`, so the drag does not take the click. Its `onClick` calls `stopPropagation()` so the tile's toggle does not also fire.
- It paints above `WorkOverlay`, so a file that is uploading or has failed can be removed. `removeMedia` already discards the job.
- The "Remove" button in the tile's tools is deleted. One action, one control. This also removes the rust "Remove" that broke the rust-for-failures rule.

**Message bar, left to right:**

1. Attach media (icon button, 34px).
2. "+ Add to thread" (ghost button, default 34px height, shown while `thread.length < LIMITS.threadParts`). It moves out of `ThreadParts`; the parts list keeps everything else.
3. "Shorten links" switch and label, 12px after it, shown only while the post's text holds a link (the shared text, a part, or an account's own text) or while the switch is on. See "Decisions for the owner".
4. The counter, `ml-auto`, at the right. Unchanged inside.

The bar is `flex flex-wrap items-center gap-y-1`. At the dock's narrowest (420px) the counter wraps to a second line, right-aligned, as it does today.

**Delivery details: removed.** Its row and divider go. Its contents:

- "Drafts save as you write." is deleted. The save state beside Save draft says it.
- "Type / for commands" joins the placeholder: "What do you want to share? Type / for commands".
- "Ctrl or Cmd + Enter schedules" becomes the Schedule button's `title` when nothing is holding the post up (the `title` already carries the hold-up reason otherwise).

**Approval.** "Ask a client to approve…" is an item of the "…" Post actions menu at every width (today that is the phone's behaviour). The desktop ghost button and its `review-open` test id go.

**Zone.** The pill reads "Sat Nov 21, 10:30 UTC−06:00", the zone in `text-muted-foreground font-normal`. `whenLabel` already appends the zone for the phone's full-width pill; it now does so whenever a time is set. The loose `send-zone` span is deleted.

**Save draft and the save state.** Unchanged on desktop: the outline button at the footer's left with the state text beside it.

**Counter.** Unchanged, now at the right end of the message bar. `limits-trigger` and `counter` keep their test ids.

### Phone

```
 Preview 1 version                    All changes saved      (above the card, 44px)
┌────────────────────────────────────────────┐
│ To  [🦋 handle] [+ Add recipient]           │ 1  one button, 44px
│ Shared copy      Customize per account   … │ 2
│ Text of the post                           │ 3
│ ┌──────×┐ ┌──────×┐                        │    12px under the text
│ └──────┘ └──────┘                          │
│ 📎  + Add to thread     🦋 Bluesky limit · 231 left │ 4  56px
│ ◯ Shorten links                            │    only when the text holds a link
└────────────────────────────────────────────┘
 [🕒 Sat Nov 21, 10:30 UTC−06:00          ⌄]   When field, unchanged
 [Preview 1 version                       ⌄]   unchanged
 ───────────────────────────────────────────
 [Save draft] [      Schedule · Sat 10:30  ]   fixed send bar, unchanged
```

| # | Row | Spacing | Change |
|---|-----|---------|--------|
| 0 | Status line above the card | `min-h-11`, always present on a phone | The "Preview N versions" link at the left (once an account is chosen), the save state at the right. The row no longer appears when the first account is chosen, so the card stops moving down 44px at that moment. |
| 1 | To | wrapper `px-4 pt-3 pb-1.5`; the trigger is `min-h-11 py-1.5` | One aligned group. See section 3. |
| 2 | Copy heading | unchanged, 44px controls | Approval is already in the "…" menu. |
| 3 | Message | block `min-h-[160px]` | Same order as desktop: text, media 12px under it, tools, notes, parts, issues. |
| 4 | Message bar | `py-1.5 pr-4 pl-[2px]`, 44px controls: 56px. No border above. | Paperclip (44px, glyph on the 16px inset), "Add to thread" (44px tall), counter at the right. "Shorten links", when shown, takes a second line of its own, left, on the 16px inset (`max-md:order-last max-md:basis-full`). |

Widths at 390: 44 + 4 + about 132 ("Add to thread") + about 135 (counter) = 315 of the 338px available, so the first line holds with one network named. With two or more networks near their limit the counter wraps to its own right-aligned line, as today.

The card at rest has no dividers. The canvas strip (when the canvas holds items) and the "Links" list (after a copy has gone out) keep their `border-t`: each is a separate section.

Gone from the phone card: the "Add to thread" row (42px), the "Delivery details" row (52px), and two dividers.

Remove on a tile: the same shared button, 44px hit area in the top right corner, 24px disc.

## 3. The recipient row

One group, left-aligned, at every width: the label, then the chips, then the add control straight after the last chip.

Structure in `AccountPicker` (the shared part, both widths):

```
grid grid-cols-[auto_minmax(0,1fr)] gap-x-2
├─ "To"       t-meta, muted, h-8 inline-flex items-center  (level with the first line of chips)
└─ chips      flex flex-wrap items-center gap-2
              [chip] [chip] … [+N past 6] [+ Add recipient]
```

Rules:

- "To" is its own column, 8px from the chips. A wrapped line starts under the first chip, never under "To".
- Chips are 32px tall with an 8px gap in both directions, at both widths (the phone's 6px gap becomes 8px).
- The add control is the last item of the chip list: dashed border, 32px tall, `whitespace-nowrap`, so its icon and words wrap together as one item. It is never pushed to the right edge (`justify-between` goes).
- With no account chosen the row is "To [+ Choose accounts]" on one line, left.
- A handle is never cut: a chip keeps `max-w-full` and `wrap-anywhere`, so a handle longer than the column wraps inside its chip.
- Past 6 chips the rest fold into "+N" before the add control (unchanged).
- On a phone the whole row stays one `PopoverTrigger` button (`min-h-11`, `py-1.5`, so one line of chips is a 44px target), the chips have no "×", and removal stays in the menu's checkboxes. The row still freezes while the menu is open, so nothing behind the menu moves.
- On desktop each chip keeps its 24px "×" and the add control is its own button, as today.

At 390 the chip column is 299px wide. "To", one chip with a typical handle (about 130px) and "Add recipient" (about 128px) fit on one line, 44px tall, where today the same content takes two lines and 82px.

## 4. DESIGN.md and e2e

### DESIGN.md

No existing rule is broken. Three are extended and two are new.

**Layout, the composer rule.** Append:

> The card is at most five rows at rest: To, the copy heading, the message, the message bar, the send footer (a phone's send footer is its fixed bar). It has one divider, above the send footer. The message bar is the message's last line, with no divider above it: Attach media, "Add to thread", "Shorten links" (only while the text holds a link), and the counter at the right. Help text and rarely used actions ("Ask a client to approve…", Delete) live in the "…" menu, not in a row of their own. The time pill carries its zone.
> Why: three divided rows of controls under the text (attach and limits, delivery details, send) took as much room as the message and gave the eye three left edges and four right edges to scan.
> `<!-- 2026-11-14: "our composer doesn't look balanced ... all the rows on the bottom are kind of doing too much and could be combined" -->`

**Layout, the recipients rule ("A set appears in one control").** Append:

> In the composer "To", the chips and the add control are one left-aligned group at every width: the label in its own column, the chips wrapping beside it, the add control straight after the last chip. A wrapped line starts under the first chip.
> Why: on a phone the label sat at the left edge and "Add recipient" at the right, 250px apart, with the chips on a line below both, so the three parts of one control looked unrelated.
> `<!-- 2026-11-14: "On mobile, the 'To' label and the dotted 'Add recipient' button are super separate ... things look randomly placed" -->`

**Spacing, the text fields rule.** Replace "attached media sits 12px under the text" with:

> attached media sits 12px under the text it belongs to, inside the message: before the thread's later parts and before any control.
> Why (added): with "Add to thread" between them the tiles sat 54px under the text and read as a separate section.
> `<!-- 2026-11-14: "Move attachments to be where the text is so it feels like it's part of the message" -->`

**Interaction, new rule:**

> Every attachment tile (media and notes) shows its Remove button at all times: a 24px disc with a close icon, 4px inside the tile's top right corner, with a hit area of 32px for a mouse and 44px for touch, labelled "Remove image 1". Remove is not repeated in the tile's tools, and it is never drawn in rust.
> Why: Remove waited behind a tap on the tile, at the end of the alt-text and crop tools, so people could not see how to take a file off a post.
> `<!-- 2026-11-14: "There should visibly be a way to delete it, not just hidden in the three dots" -->`

**Copy, append to the labels rule:**

> A control appears only where it can act: "Shorten links" shows once the text holds a link.

The rules on the composer never filling a time, the fix leading on a refusal, recipient chips being logo and handle, and the type roles are untouched. Every new element uses an existing role (`t-meta`, `t-control`, `t-input`); no new size pair is added.

### e2e

Assertions that must change:

| Spec | Lines | Today | After |
|------|-------|-------|-------|
| `e2e/specs/attach-tools.spec.ts` | header, 26, 35, 43 | Remove is absent until the thumbnail is tapped, visible in the tools, absent after a second tap | Remove is visible as soon as the file is attached and stays visible; only "View image 1", Crop and the alt field wait for the tap. Update the failure-mode list at the top. Line 46 (click Remove, list empties) stays. |
| `e2e/specs/tooltip.spec.ts` | 17 to 25 | "a thumbnail's tools wait for a tap or Enter", proven with Remove | Prove it with "View image 1". |
| `e2e/specs/media-background.spec.ts` | 71, 93 | `tools.getByRole("button", { name: "Remove … 1" })` inside `media-tools` | Look it up on the page (it is on the tile). Rename the second test: a picture's tools are alt, crop and view. |
| `e2e/specs/canvas-phone.spec.ts` | 322 | View and Remove are each 44px tall inside the tools | Still true for both, but add "Remove image 1" to the `controls` list measured at 303 to 317 (a 44px square around its centre belongs to it) and keep only View in the tools check. |
| `e2e/specs/review.spec.ts` | 627 to 628 | menu item on a phone, button on desktop | Always open "Post actions" and choose the menu item. |
| `e2e/specs/slash.spec.ts` | 106 | Tab from the text lands on "Add to thread" | Tab lands on "Attach media", the bar's first control. |
| `e2e/specs/compose-phone.spec.ts` | 44 to 68 | the To row does not move while accounts are ticked | Keep. Add: after "Done", the right edge of "To" is within 12px of the first chip's left edge, the add control's left edge is within 12px of the last chip's right edge or it starts a new line at the first chip's left edge, and with one account the row is at most 48px tall. |
| `e2e/specs/compose-layout.spec.ts` | 113 to 118 and the phone test | footer checks | Keep. Add on desktop: the card has exactly one `border-t` row at rest (`schedule-footer`); with two images attached, the first tile's top is 12px (±1) under the text field's bottom; "Remove image 1" is visible without a click; the message bar holds "Attach media", "Add to thread" and `limits-trigger` on one line at 680px. Add on the phone: `save-state` is above the card, and "Attach media" and `limits-trigger` share a line. |

Specs that keep passing unchanged but should be re-run because they touch what moves: `attachments-row.spec.ts` (line 59 clicks "Remove image 2" by role, now on the tile), `canvas-drag.spec.ts` 83 and 94, `variant-media.spec.ts` 109, `limits.spec.ts` (test ids kept), `shortlinks.spec.ts` (line 31 writes a link before line 38 reads the switch, so the switch is shown), the thread specs (`thread-parts`, `thread-posts`, `thread-delay` click "Add to thread" by name), and the 30 or so specs that read `save-state` by test id (one element at each width, as today). Nothing in `e2e` pins "Delivery details", `send-zone`, `review-open`, the help lines, or the placeholder.

Screenshots: `HILL_LABEL=composer-after bun run --cwd e2e audit specs/hill-climb.spec.ts`, then compare `composer-1440`, `composer-390`, `composer-390-full`, `composer-media-view` and `composer-accounts-open` with the `composer-before` set, and look for overlaps: the Remove disc against the "No alt" pill (bottom left, so clear), the counter against "Add to thread" at 390, the zone inside the pill at the 420px dock.

## 5. Implementation order

Each step leaves the app working. All fixes are in shared parts; nothing is overridden per page.

0. **Before shots.** `bun install`, then in PowerShell: `$env:E2E_PORT_SHIFT='8500'; $env:E2E_WORKERS='2'; $env:HILL_LABEL='composer-before'; bun run --cwd e2e audit specs/hill-climb.spec.ts`.
1. **Remove on tiles.** `apps/web/src/components/compose/MediaRow.tsx`: restyle `RemoveButton` as specified (always visible, 24px disc, `size-8`, `[@media(pointer:coarse)]:size-11`, `Icon name="close"`, `stopPropagation`), render it in `Thumbnail` as a sibling of the `role="button"` div with `Remove ${kind} ${index + 1}`, pass `onRemove` to `Thumbnail`, and delete the Remove button from the tools panel. `NoteTile` picks up the new look through the same component.
2. **Media under the text.** `apps/web/src/components/compose/Composer.tsx`: move `<MediaRow>` (and the hidden file input) to directly after the editor panel, before `<ThreadParts>`. Check the tile list starts 12px under the text.
3. **Message bar.** `Composer.tsx`: replace the paperclip row and the "Delivery notes" block with one bar after the message block, with no border: Attach, "Add to thread", "Shorten links", `Counter`. `apps/web/src/components/compose/ThreadParts.tsx`: delete the "Add to thread" button and the `onAdd` prop; `Composer.tsx` renders the button and reads `LIMITS.threadParts` from `@postjr/domain/api`. Delete `detailsOpen`.
4. **Shorten links only with a link.** `packages/domain/src/text.ts`: export `hasLinks(text)` beside `withShortLinks`, on the same `URL_RE` (use `text.search(URL_RE) >= 0`; the regex is global, so `test` would keep state). `Composer.tsx`: show the switch while `draft.shortenLinks` is on or the body, a part or an override has a link.
5. **Help lines.** `Composer.tsx`: new placeholder. `apps/web/src/components/PublishButton.tsx`: `title` falls back to "Ctrl or Cmd + Enter" when `reason` is empty and the button is enabled.
6. **Approval in the menu.** `Composer.tsx`: drop the `narrow()` condition on the "Ask a client to approve…" action and delete the desktop button.
7. **Zone in the pill.** `PublishButton.tsx`: `WhenField` passes `zone` to `whenLabel` whenever `when === "later"`, draws the zone muted inside the label, and loses the `send-zone` span.
8. **Phone status line.** `Composer.tsx`: the narrow row above the card becomes `min-h-11` always, with `saveState()` at its right.
9. **Recipient row.** `apps/web/src/components/AccountPicker.tsx`: the two-column grid at both widths; in `phoneRow` drop `justify-between`, put "To" in the first column and the chips followed by the add control in the second, `gap-2`, `py-1.5` on the trigger.
10. **DESIGN.md.** Apply the rule text from section 4, with the dated comments.
11. **Specs.** Apply the table in section 4, then `bun run typecheck`, `bun run lint`, `bun run e2e`.
12. **After shots.** Render `composer-after`, read the PNGs at 1440 and 390, and fix any overlap before reporting.

## Decisions for the owner

Each has a default the plan already follows; say so if you want the other.

1. **"Shorten links" only while the text holds a link** (default), or always in the bar. Always-on adds a fourth control to the bar and a second bar line on a phone for every post.
2. **"Ask a client to approve…" only in the "…" menu on desktop** (default, already so on a phone), or kept as a visible button in the message bar.
3. **Keyboard hints in the placeholder and the Schedule button's tooltip** (default), or dropped entirely.
