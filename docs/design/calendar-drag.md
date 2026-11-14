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

- **Ghost**: a copy of the card follows the pointer at the card's size, lifted (shadow), slightly transparent. The card left behind stays at 40% opacity in its place.
- **Target day** (the cell in Month, the column in Week under the pointer):
  - today or later: tinted (`bg-sea-soft`), every other day plain;
  - before today: no tint, the pointer shows "not allowed" (`dropEffect = "none"`), and a drop there does nothing.
- **Where in the day it lands**:
  - Month: the drop keeps the post's clock time. A 2px sea line with the time ("14:15") is drawn between the cards of that day where the post would sort; above the first card, below the last, or alone in an empty day. If the day folds behind "+N more" and the slot is in the fold, the line sits above "+N more" and the label says the time.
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
