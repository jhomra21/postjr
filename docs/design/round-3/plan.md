# Round 3 plan: fixes and next features

Date 2026-11-10. Sources, all checked by the parent against code and screenshots at `cf67981`:
- `audit-1.md` Compose: 32 findings (8 broken, 11 ugly, 13 rough)
- `audit-2.md` Calendar, Agenda, History: 25 (7 broken, 7 ugly, 11 rough)
- `audit-3.md` Shell, Accounts, Settings, consent: 22 (7 broken, 8 ugly, 7 rough)
- `../../research/postiz-gaps-and-bugs.md` server features Postiz has and PostJr lacks
- In progress separately: overlay exit animations (`../../research/shadcn-overlay-motion.md`)

Order: lost or wrong data first, then unreachable actions, then layout, then polish and motion. Each batch ships with e2e specs that reproduce the finding first.

## Batch A: data loss and wrong actions (do first)

| ID | Fix |
| --- | --- |
| 1-01 | Flush autosave on `pagehide` and `visibilitychange: hidden` with `keepalive`, so a reload or closed tab keeps the last edit. |
| 1-02 | Save draft keeps the chosen time (store it on the draft), so a reopened draft never turns into "Publish now". |
| 2-04 | Cancel on a calendar block cancels that block's copies only; confirm when it cancels more than one. |
| 2-21 | Hide Retry on a failed copy once a newer copy exists for that account, so a second click cannot publish again. |
| 2-02, 2-03 | A drop keeps the block's local time of day across DST (build the date from hours and minutes). |
| 1-03 | Canvas actions target the item touched, not the first item with the same asset. |
| 1-26, 1-24 | Autosave retries with back-off and on `online`; a refused publish does not mark the autosave failed. |
| 3-08, 3-09 | Create key cannot double-submit; Revoke confirms and reports failure. |
| 3-11, 3-12 | Delete group confirms; a blanked group name resets to the saved one. |
| 1-16 | No autosave of `/command` text while the slash menu is open. |

## Batch B: failures and unreachable controls

| ID | Fix |
| --- | --- |
| 3-04, 3-06 | One error boundary for pages and the consent screen: plain message, Retry, skeleton stops. |
| 3-16 | One friendly network error ("Can't reach PostJr. Check your connection.") in place of "Failed to fetch". |
| 3-05 | Signed-in 404 page with a link to Agenda. |
| 2-13, 2-14, 3-01, 3-02, 3-03, 1-04, 1-12, 1-14, 3-14, 3-15 | Long handles, URLs and emails wrap or truncate inside their card on phones (`minmax(0,1fr)` grid, `min-w-0`, `overflow-wrap:anywhere`); Revoke, Remove and the unconfirmed resolver stay on screen. |
| 3-07, 1-15, 1-29 | Popovers get a max height inside the visual viewport; the slash menu pins to the caret and stays on screen. |
| 1-05, 1-06, 1-08, 1-09, 1-11 | Canvas: Fit includes notes and fits the area above the previews, zoom floor 0.1, items clamp inside the stage, previews let pointer events through. |
| 2-05, 2-01 | Week view: lanes for posts at the same time with a "+N" past three; header and columns share `minmax(0,1fr)` tracks. |
| 2-16, 2-15, 2-23 | Failed posts not listed as drafts; attention list and sidebar badge agree; History search says when more pages exist. |

## Batch C: polish, keyboard and phone

Copy tabs scroll on phones and take arrow keys (1-13, 1-19); notes move with arrow keys and close on Escape (1-10, 1-20); note editor `maxlength` (1-21); attach notes with four images (1-22); schedule picker refuses past times inline and shows the date (1-23, 1-25, 2-19); one preview open at a time on phones (1-27); 44 px touch targets (1-29); a new API key in a dialog with Copy (3-10); Settings section navigation; passkey button hidden without WebAuthn (3-18); stale errors clear on input and on month change (3-19, 2-10); shift+click selects the range (2-18); palette action for Create API key (3-20); "Accounts" in the data-deletion page (3-21); page-shaped skeletons (3-22); zoom readout not `aria-live` per tick (1-31).

## Batch D: motion (after exit animations land)

From the audits, run through `improve-animations` and the `remove-animations` gate:
- Reduced motion keeps 120 ms opacity fades on dialogs, sheets and tooltips instead of 0 s (3-M2; also part of the exit-animation work).
- Buttons use `var(--ease-out)` instead of Tailwind's built-in `ease-out` (3-M1).
- Skeleton pulse stops on error (3-M4, with 3-04).
- Error and Retry states fade in, 150 ms `--ease-out`, opacity and 4 px translate (3-A1).
- Toast: CSS transition with `@starting-style` instead of keyframes so a second toast retargets (1-M2, LOW).
- Nothing to remove: no keyboard-triggered motion found; the departure toast, ferry and marks pass the gate.

## Server features to beat Postiz (from the Postiz report, owner picks)

Status on 2026-11-13: items 1 to 3 are built (`review-links.md`, `recurring-posts.md` and `rss-to-drafts.md` in this folder); items 4 to 6 are still open.

1. Client review links with comments and approval state.
2. Recurring posts (store an IANA time zone; Postiz's DST bug #1145 is the trap).
3. RSS to drafts.
4. Media library search, tags and reuse.
5. CSV import with a validation preview.
6. Analytics per post and account.
7. Signed outbound webhooks with retries.
8. Signatures and saved templates ("sets").
Also: test GIFs on each network (Postiz #825).
