# Calendar drag: states

The owner asked for every state of dragging a post on the calendar to be mapped before it is built (2026-11-14). The calendar is desktop only for drag; a phone's day list has no drag.

## What is picked up

| Block (all its copies) | Can be picked up | A drop does |
| --- | --- | --- |
| All scheduled (incl. awaiting approval, changes requested) | yes | **Move**: reschedules the same copies at once (optimistic), as today |
| None waiting: published, failed, unconfirmed, cancelled, deleted, or a mix of these | yes | **Post again**: opens the Post again dialog; nothing changes until a choice is made |
| Any copy claimed, publishing or processing | no | — (default cursor; title "Publishing now, it can't be moved") |
| Some copies scheduled and some done | no | — (title: "Move the scheduled copies from Move to… in its menu") |
| A part of a thread waiting on an earlier part (`betweenParts`) | no | — |

The whole card is the handle: time, state, logos, words and picture. Only the "…" menu (and its quick buttons) is not. A press that does not travel still opens the post, as the words link does now. Text on a card cannot be selected (no blue selection when a drag starts on the words).

## While dragging

- **Ghost**: the native drag image is a transparent pixel (some webviews and Windows setups draw nothing for a clone). A fixed copy of the card (`data-testid="drag-ghost-card"`, 92% opacity, shadow, scale 1.02, 1.5° rotation) follows the pointer at the grab offset, moved with `translate3d` by capture-phase `dragover` events on the document, and removed on drop, dragend or Escape. The card left behind stays at 40% opacity in its place. Month and Week use the same ghost.
- **Hover**: a card shows a 1px sea outline at 45% on hover (mouse only, 120ms ease-out), not while a drag is on.
- **Target day** (the cell in Month, the column in Week under the pointer):
  - today or later: tinted (`bg-sea-soft`; in Month at half strength, since the dashed box carries the place), every other day plain;
  - before today: no tint, the pointer shows "not allowed" (`dropEffect = "none"`), and a drop there does nothing.
- **Where in the day it lands**:
  - Month: the drop keeps the post's clock time. A dashed outline the size of a month card, with the time ("14:15") inside, is drawn between the cards of that day where the post would sort; above the first card, below the last, or alone in an empty day. If the day folds behind "+N more" and the slot is in the fold, the outline sits under the last card drawn and the label says the time. The cell does not scroll during a drag, so the box never narrows the cards.
  - Week: a dashed outline the card's height is drawn at the snapped time (15 minutes) under the pointer, with its time; other posts in the column stay where they are.
  - Over the post's own day and time: no line, and a drop is a no-op.
- **Today, time already past** (Month keeps the clock time; it may be earlier than now): the line shows the time in muted text with "passed"; a drop of a scheduled post is refused with the existing toast; a drop of a done post opens Post again with the next 15-minute slot from now chosen and a note that the original time has passed.
- Leaving the grid or pressing Escape cancels: nothing tinted, no line, the card back at full opacity.

## Post again dialog

Opens on a drop of a done block on today or later. Title "Post again", the post's first line, and the chosen day and time (editable with the existing time picker). Two actions:

- **Post as is** (primary): creates a new post with the same body, media, thread, canvas, notes, variants, and schedules it at the chosen time on the accounts listed below. The old post stays as it was (history). Then the new block appears in the target day.
- **Make changes** (secondary): creates the same new post as a draft planned for the chosen time (`plannedAt`) and opens it in the composer. Nothing is scheduled.
- Cancel / Escape / outside click: nothing happens.

### What may be missing, said before the choice

The dialog lists the accounts the post went to, each with its state:

| Account | Shown as | Fix offered |
| --- | --- | --- |
| Connected | logo and handle | — |
| Needs reconnecting | ochre dot, "Needs reconnecting" | "Reconnect" link to Accounts; left out of "Post as is" |
| Disconnected or removed | muted, "No longer connected" | "Connect it again in Accounts"; left out |
| None left connected | "Post as is" disabled, the text says no account can receive it | "Make changes" to pick other accounts |

Media and content are checked by the server when the new post is saved (it answers 422 with problems). Each problem is shown in the dialog in plain words with its fix, and the dialog stays open:

| Problem | Shown as | Fix |
| --- | --- | --- |
| `Unknown media …` (an image or video PostJr no longer has) | "An image or video in this post is no longer in PostJr." | "Make changes" to add it again |
| Missing alt text | "Every image and video needs alt text." | "Make changes" |
| A network refuses the content (length, media type, size) | the network's reason in full | "Make changes" |
| Network error | "Could not reach PostJr. Try again." | Retry the same button |

## Moves (unchanged rules)

A drop of a scheduled block on a time already passed is refused with the toast "That time has already passed". The move is optimistic: the card sits in the new day with `data-pending` until the server confirms, and returns if the server refuses.

## Trash while dragging (2026-11-14)

The owner asked for a trash can to throw a dragged post into: "if the post has already been deleted from social media … it'll remove it from PostJr, and if it hasn't been removed from social media it'll show a dialog … delete it just from social media or from both … and the same for any posts that are scheduled".

**Where:** while a drag is in progress (desktop only), a trash target appears, fixed at the bottom centre of the calendar frame, 56px tall pill with a trash icon and "Drop to delete". It slides up 8px and fades in over 150ms (ease-out) when the drag starts, and back on drag end; reduced motion: fade only. Hovering it with a post: rust tint (the one rust use outside failures, since this is destructive), icon slightly larger (scale 1.1), label changes to what the drop will do ("Remove from PostJr", "Delete…", "Delete post"). No day is tinted and no insertion marker shows while over the trash.

**What a drop does, by block:**

| Block (all copies) | Label over the trash | Drop |
| --- | --- | --- |
| Every copy deleted from its network (`isDeleted`) | Remove from PostJr | Removes the post at once (`api.deletePost`); toast "Removed from PostJr" |
| Scheduled only (never sent) | Delete post | Deletes at once (`api.deletePosts([id])`); toast "Post deleted" with **Undo**, which recreates the post with the same content and schedule (content captured before the delete). |
| Failed / cancelled only, nothing live (a draft-like post) | Delete post | Same as scheduled, Undo recreates it as a draft |
| Some copy live on a network (`isLive` or `isMarkable`) | Delete… | Opens the dialog below; nothing happens until a choice |
| Any copy publishing now, or a thread part waiting | — | The trash shows "Can't delete while publishing" and refuses the drop (`dropEffect = "none"`) |

**Delete dialog for a live post:** title "Delete this post?", the post's first line, then two choices and Cancel:
- **Delete from social media** (secondary): today's Delete: removes the live copies from their networks, cancels any scheduled ones, and keeps the post in PostJr marked Deleted. Copies on networks that can't be deleted by apps are listed afterwards (`DeleteReport`).
- **Delete everywhere** (destructive): the same, and the post is then removed from PostJr once every copy is gone from its network. Network deletion runs in the background, so the server records the wish on the post and removes it when the last copy that keeps it is deleted or marked deleted. If a copy has to be deleted by hand (Instagram, TikTok), the dialog says the post leaves PostJr once that is done and marked. If a network deletion fails, the post stays, showing the failure, and the wish stays recorded.

Both choices say beforehand, per network, what happens (reuse `DeletePostDialog`'s sentence logic). The same dialog replaces the "…" menu's Delete for a live post, so the menu and the trash ask the same question.
