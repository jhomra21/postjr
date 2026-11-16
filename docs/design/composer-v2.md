# Composer v2

Status: built. Batch 1 is `8316a04`, batch 2 (media per reply) is `b60a2c5`, and the follow-ups are `0cb999e` and `132211d`. DESIGN.md carries the rules from section 4.5. Written 2026-11-15 for a Sonnet worker to build in two batches.

Sources: the owner's brief (quoted in section 0), the three screenshots attached to it, and the code as it stands at `8d92d8c`. Line numbers are from that commit. The hill-climb render was not run for this spec; batch 1 starts by rendering the "before" shots (`HILL_LABEL=composer-before`).

## 0. The brief, in short

The owner's words, grouped by what they ask for:

- "it looks like we have two different designs, one for smaller screens and one for normal screens"
- "The composer is for the text ... for the media ... I think account selections should move out of it. Also, stuff like shared copy, customize per account"
- "when we press add to thread, it should add another composer ... with some visual like line or something connecting them ... the reply can also include its own media"
- "We schedule the time on the left button, and then the right button repeats the same thing. Why not just make it one button?"
- "save draft can also move out of the composer because it's for the post itself and maybe we add an icon like a floppy disk"
- "a quick option to post it now" and "the preset times ... as easily accessible as post now"
- "Choosing a time and the schedule button should be one, not two separate interactions or buttons."

## 1. Diagnosis

### 1.1 There are two composers, chosen by window width, not by the room the composer has

`narrow()` is `useNarrow()` (`apps/web/src/viewport.ts:8`): true when the window is under 768px. `Composer.tsx` branches on it six times and `AccountPicker.tsx` twice. Each branch draws a different control in a different place:

| What | Window 768px and up | Window under 768px | Code |
|---|---|---|---|
| Save state ("Saving…", "Saved") | In the card's footer, beside Save draft | On a 44px line of its own above the card | `Composer.tsx:127`, `:389` |
| Save draft | Left end of the card's footer | Left end of a fixed bar at the foot of the screen | `:388`, `:453` |
| Time | A pill in the card's footer, with no label | A "When" label and a pill under the card, in the page | `:391`, `:408` |
| Primary action | Right end of the card's footer | Fixed bar, filling the rest of the row | `:392`, `:454` |
| "To" row | Chips with a remove button each, then a dashed add button | The whole row is one button; removal only in the menu; the menu has a "Done" footer | `AccountPicker.tsx:114`, `:140`, `:186` |
| "Customize per account" | Label and chevron | Label only, tighter padding | `CopyTabs.tsx:49-52` |
| Title and Drafts | An overlay on the canvas corner | A row in the page | `pages/Compose.tsx:138`, `:153` |

The second screenshot shows the result: the footer is gone from the card, and a lone "When / No time set" sits under it while the button that uses that time is 400px lower in a fixed bar. Time and send are two controls in two places.

The switch is also not tied to the composer's width. The desktop dock is `clamp(420px, …, 680px)` (`pages/Compose.tsx:29`), so the "wide" layout can run in a 420px box, while the "narrow" layout runs in a box up to 727px wide (a 767px window less the page padding). The narrower box gets the layout made for more room.

### 1.2 The card holds things that are not content

Top to bottom, the card (`Composer.tsx:132-396`) holds:

1. Recipients: `AccountPicker` and the group's starting-text offer (`:157-169`).
2. `CopyHeading`: "Shared copy", "Customize per account", and the post's "…" menu with "Ask a client to approve…" and Delete (`:170-190`).
3. `CopyTabs`, once any account has its own text or settings (`:191-193`).
4. The text, or `ChannelCopy`, which also holds "Use different media", the per-account reply timing, the X Community field and the TikTok panel (`CopyTabs.tsx:262-322`).
5. Media and notes (`MediaRow`), then the thread parts, then the issues list.
6. The message bar: attach, "Add to thread", "Shorten links", counter (`:344-366`).
7. The links block of a sent post (`:369-383`).
8. The send footer (`:386-395`).

Items 1 to 3, half of 4, and 8 are about who gets the post and when. The owner's question, "is that part of the composer?", has a plain answer in the code: no, they were put in the card because the card was the only surface.

### 1.3 A thread is rows in one card, and only part 1 can hold media

`ThreadParts.tsx:148-170` draws each later part as an `<li class="border-t">` inside the same card, labelled "Part 2", "Part 3". The media row is drawn before the parts (`Composer.tsx:278-301`) and belongs to part 1. The card is one drop target, `data-drop="post"` (`:137`), so a dropped file always goes to part 1.

The API already stores media per part (`ThreadPart`, `packages/domain/src/api.ts:156`). The composer carries those refs through untouched: `draft.ts:56` says "Their media is kept as the post has it; the composer writes their text". The previews draw media for part 0 only (`NetworkMock.tsx:194`, `:220`, `:238`, `:264`). So a reply with an image can be made by the API and the CLI but not seen or edited in the web composer.

"Add to thread" names the container, not the act. Nothing on screen says the new field is a reply to the one above.

### 1.4 The time is chosen in one control and used in another

`PublishButton.tsx` exports two controls that share the draft's `when` and `at`:

- `WhenField` (`:50`), the pill. Its label is "No time set", "Now", or "Sun Nov 15, 10:01 UTC−06:00" (`whenLabel`, `:34`).
- `PublishButton` (`:141`). Its label is "Choose a time", "Publish now", or "Schedule · Sun 10:01".

With a time chosen both show it (third screenshot). The footer then needs Save draft (about 118px), the save state, the pill (about 320px) and the button (about 230px) in the 648px the 680px dock leaves, so it wraps: `flex-wrap` on `Composer.tsx:387` drops the right-hand group to a second line. This happens at the dock's widest, with any chosen time.

With no time chosen the primary button says "Choose a time" and, when pressed, opens the other control's popover through `openRef` (`Composer.tsx:80-106`). A primary button that only opens its neighbour is a sign the two are one control.

Clicks today:

- Post now: open the pill, pick the "Post now" radio, close the popover, press "Publish now". Four.
- A quick time: open the pill, press the chip, close the popover, press "Schedule · …". Four.

The quick times exist (`QUICK_TIMES`, `format.ts:338`) but sit inside the popover, under two radios (`PublishButton.tsx:88-111`).

## 2. The design

One layout at every width. Nothing in the composer branches on window width except three things that are not layout choices: the canvas exists only from 768px, the previews are a column beside the composer where the canvas exists and a fold in the page where it does not, and the send zone is fixed to the screen's foot where the page scrolls as a whole. Everything else adapts by container width (`@container`), wrapping and label length only.

### 2.1 Page structure

Five zones, in this order, at every width:

1. **Title row.** The page title, the post's saved state, and the post's own actions.
2. **Recipients.** "To", and under it the version tabs.
3. **Thread.** The writing card, and one more connected card per reply.
4. **Notices.** Issues, account settings for the selected version, links of a sent post.
5. **Send zone.** One control.

Zones 2 to 5 sit in one container, the **tray** (`data-composer`). Where the canvas exists the tray is a panel: `rounded-card`, `border-border`, the ground colour (`bg-background`), and the shadow the card has today, so it reads over the dot grid. Where there is no canvas the tray has no border or fill; it is the page. The writing cards inside it are `bg-card` with `border-border` and `rounded-card`. So the eye sees a tray that holds the post, and cards that hold the words.

Alignment: one left edge for the "To" label, the tab labels, the card's text, the "Add reply" glyph and the first quick time. In the panel that is 28px from the tray's edge (12px tray padding plus the card's 16px inset); rows outside a card take `px-4` to match. One right edge for the counter, the remove buttons and the send button, 28px from the tray's right edge. The tray has one divider, above the send zone.

#### Title row

`New post` (or `Edit draft`, `Edit post`), the wave, then the state line. At the right end of the same row: **Save draft**, the **"…" menu** ("Post actions"), **Drafts**.

- The row is as wide as the tray, so its right-hand group ends on the tray's right edge. On the canvas it stays an overlay (`pointer-events-none`, its controls `pointer-events-auto`).
- Save draft is `variant="outline"`, a new `save` icon (a floppy disk) and the words "Save draft". In a row narrower than 30rem the words become `sr-only` and the tooltip carries them; the accessible name stays "Save draft" at every width.
- The state line holds both facts that are split today: `draft-state` ("Draft", "Saved 2 min ago", "Scheduled", "Publishing · 2 of 3 sent") and, after a "·", `save-state` ("Saving…", "Saved", "Could not save", in `text-rust-ink` only for failed and conflict). "Waiting for files to finish uploading…" takes the same place.
- The "…" menu keeps its two items, "Ask a client to approve…" and Delete, and still appears only once the post has a row (`session.revision() !== null`). Approval stays here: it is a step for the post, it needs a saved post, and it does not change when the post goes out.

Why here: saving, approval and deletion act on the post as a whole. The title row is the one place that names the post and says whether it is saved.

#### Recipients

Row 1 is the "To" row, unchanged in anatomy (label column, chips that wrap, the dashed add control after the last chip, "+N" past six). It becomes one implementation: chips with a remove button at every width. The two things the phone row did are kept and keyed on `(pointer: coarse)`, not on width: the chips freeze while the menu is open, and the menu has the "Done · N selected" footer. The group's starting-text offer stays under the row.

Row 2 is the **version tabs**, shown once two accounts are chosen, or one account that has settings of its own (TikTok, an X Community, its own text, media or reply timing):

```
Shared    [X] X · custom    [T] Threads    [♪] TikTok · needs choices
```

- `Shared` first, then one tab per chosen account, always. This replaces both "Shared copy / Customize per account" (`CopyHeading`) and the tabs that appeared only after customizing (`CopyTabs`). There is no popover: every account is one click away.
- A tab is the network logo, the network name, and the handle only where two tabs share a network (as today). An account with its own text or media adds " · custom" in words after the ochre dot; TikTok with choices missing adds " · needs choices" after the rust dot. Words, so no state rests on a dot.
- The row scrolls sideways with the edge fade and the touch "+N" chip, as `CopyTabs` does today.
- Under the tabs, while an account's tab is selected, one `t-meta` line says what that account posts and holds the two switches that used to sit in the card:
  - Not customized: "Posts the shared text and media." then links "Customize text" and "Use different media".
  - Custom text: "Has its own text." then "Use shared text"; then the media half ("Posts the shared media." with "Use different media", or "Has its own media." with "Use shared media" and "Use for all accounts").

The selected tab says which text the first card holds. The card has no heading of its own.

#### Notices (under the thread)

In this order, each only when it has something to show:

1. **Issues** (`data-testid="issues"`), unchanged in content, renamed per 2.3 ("Reply 1: …").
2. **Account settings**, while an account's tab is selected: a block headed `{Network} settings · {handle}` in `t-head`, holding what `ChannelCopy` drew under its text: the reply timing for this account ("Send the replies on X"), the X Community field, the TikTok panel. Required TikTok choices sit right above the send zone, where a disabled send button sends the eye.
3. `ActionError`, the "Publishing…" status, `MarkDeleted` rows.
4. **Links** of a sent post (`data-testid="short-links"`), which leaves the card.

### 2.2 The writing card

Only content. Three rows at rest, no divider:

1. The text (`t-input`, `field-sizing: content`, same minimum heights as today).
2. Media tiles and note tiles, 12px under the text.
3. The message bar: **Attach media** (paperclip icon button) at the left, the **counter** at the right.

That is all. Recipients, the copy heading, the tabs, account settings, "Add to thread", "Shorten links", issues, links and the send footer leave the card.

When an account's tab is selected and the account has no text of its own, the card shows the shared text read-only in `text-muted-foreground` (today's `ChannelCopy` fallback, without its button; "Customize text" is in the line under the tabs). With its own text, the card is that account's editor and media.

The card is the drop and paste target for its own media (`data-drop="post"`, `data-part="0"`). The focus ring and the drag ring are drawn on the card that will take the file.

### 2.3 Replies

Rename: **"Add reply"** replaces "Add to thread". The control is a ghost button with the plus icon on its own row under the last card, on the shared left edge. It hides at `LIMITS.threadParts` replies.

Each reply is its own writing card, the same component as the first, under the one it replies to. Between two cards is a **connector row**, 36px tall (44px on touch):

```
└──┬───────────────────────────────────┘
   │  Right away ▾
┌──┴───────────────────────────────────┐
│ Reply 1                            ✕ │
```

- The line is 2px, `bg-border`, 28px in from the card's left edge, and runs from the upper card's bottom border to the lower card's top border.
- Beside the line sits the reply's **timing**, the existing `PartWhen` select with its extra field: "Right away", "After 5 minutes" … "Custom" with minutes, "When it reaches likes" with a count, "When it gets comments" with a count. Its accessible name becomes "When to post reply 1". The wait is drawn on the link between the two posts, which is what it is: how long after the post above this one goes.
- A reply card has one more row than the first card, at its top: the label "Reply 1" (`t-meta`, 500, muted) and, at the right edge, a ghost icon button "Remove reply 1". The first card gets no label; issues call it "Post".
- A reply has its own text ("Write a reply" as placeholder), its own media row, its own Attach button ("Attach media to reply 1") and its own counter, which counts that reply for the accounts whose network sends replies. Its tiles follow the tile rules (visible Remove, "Remove image 1 from reply 1").
- Each reply card is its own drop and paste target (`data-drop="post"`, `data-part="1"`…). A file dragged from the desktop or from the canvas lands in the card under the pointer, and only that card shows the ring. The canvas hint "drag onto the post" stays.
- Removing a reply removes its card and the connector above it. A reply added by the person takes the cursor, as today.

Under the last card, the **thread foot row**, one line that wraps:

- "Add reply".
- "Send all replies" with the `SendRest` select, once there are two or more replies (with one reply the connector's own select is the whole choice).
- "Shorten links" with its switch, only while any text of the post holds a link. It applies to the whole post, so it sits under the thread, not in one card.

Under that row, the two notes that exist today, reworded: "LinkedIn cannot take replies. Only the first post goes there." (`parts-left-out`) and the count-wait note, "…It does not send the reply if the count is not reached." (`count-wait-note`).

Per-account reply timing ("Send the replies on X: As set for the post") is an account setting and sits in the Account settings block (2.1).

Instagram sends replies as comments, text only. A reply card with media, while an Instagram account is chosen, lists the existing issue ("Instagram comments are text only.") against "Reply N".

### 2.4 The send control

One component, `SendControl`, in the send zone. It has two states, set by one fact: whether the post has a time (`draft.at` parses to a date).

**No time chosen.** Quick times at the left, the primary button at the right:

```
[In 1 hour] [Tomorrow 9:00] [Next Monday 9:00] [▦ Pick a time…]            [ Post now ]
```

- **Post now** is the primary button. One press publishes. It is disabled, with its reason, while no account is chosen or a version cannot be sent, as the publish button is today.
- The three **quick times** are outline buttons (`role="group"`, "Quick times"). One press sets that time; nothing is sent.
- **Pick a time…** (calendar icon and words; the ellipsis is right, it opens a step) opens the time panel.
- In a send zone narrower than 34rem the group wraps over the button: the quick times on the first line, Post now filling the second. Under 26rem "Next Monday 9:00" reads "Mon 9:00" (the weekday it lands on) and "Pick a time…" keeps only its icon; both keep their full accessible names. Same controls, same order.

**Time chosen.** The quick times go, and the button is the time:

```
                                              [ ◷ Schedule · Tomorrow 9:00  UTC−06:00 │ ▾ ]
```

- A split button. The main part reads "Schedule · " and the slot ("Today 17:00", "Tomorrow 9:00", "Sat 1 Jun 9:00", from the existing `slot()`), then the zone once, in regular weight inside the button. A repeating post shows the repeat icon in place of the clock. Pressing it schedules.
- The chevron part ("Change time") opens the time panel. On a phone the split button fills the bar.
- There is no time pill. The time appears once, on the button that uses it, with its zone.
- It is disabled for the same reasons as today: a passed time, a repeat rule with a problem, no account, a version that cannot be sent.

**The time panel** (popover, "When to post") holds, top to bottom: the three quick times again, the date and time field ("Publish at"), the passed-time or skipped-hour note, one line "Times are in America/Chicago · UTC−06:00", the Repeat control, and at the foot two text buttons: "Post now instead" (publishes at once) and "Clear time" (back to the first state). The "Post now" and "Schedule…" radios are deleted: picking any time is the choice to schedule.

**Clicks.** Post now: one. A quick time: one to set, one to schedule. A custom time: open, fill, schedule.

**The rule that the composer never fills in a time still holds, and is stricter than before.** A new post has no time. "Post now" is a button the person presses, not a time put in for them, and nothing is sent or scheduled by a default. "Choose a time" as a disabled label goes away because the control no longer has a state that can do nothing: with no time it offers every way to choose one, beside the one action that needs none. To keep that true, the "armed now" state is removed from the model: `Draft.when` is deleted, and a post either has a time or has none.

**Keyboard.** Ctrl or Cmd + Enter schedules when a time is chosen. With no time it opens the time panel and sends nothing, so a keystroke can never publish. The button's title says which ("Ctrl or Cmd + Enter schedules for Tomorrow 9:00"). See open question 2.

**Approval and repeats.** Repeat stays in the time panel, since it needs a time; its summary shows on the button as the repeat icon and in the button's title. "Ask a client to approve…" stays in the title row's "…" menu (2.1).

### 2.5 Phone

The same five zones in the same order, in the page. Differences are density only:

- The tray has no border or fill.
- Touch targets are 44px (chips, tabs, selects, connector rows, the bar's buttons).
- The previews are the "Preview N versions" fold, after the notices.
- The send zone is fixed to the foot of the screen (`data-testid="send-control"`), with the measured spacer under the page as today. It is the same `SendControl`: with no time, two lines (quick times, then Post now across the bar); with a time, one line, the split button across the bar. Save draft is not in the bar; it is in the title row.
- Keyboard: unchanged. While a text field has focus or the keyboard is up, the bar is `invisible` (iOS keeps fixed elements in the layout viewport, so a bar docked to the keyboard floats over the editor). It returns on blur. The focused field is scrolled above the keyboard (`revealFocusedField`).
- The canvas strip (`MediaStrip`) stays where there is no canvas, under the first card.

### 2.6 Desktop canvas

The tray docks where the card docks today: `md:absolute md:top-24 md:left-4`, width `dockWidth(previews)`, `max-h-[calc(100dvh-8rem)]`, scrolling inside. The send zone is `sticky bottom-0` in the tray with the tray's fill, so it stays in reach while a long thread scrolls under it. The title row above it takes the tray's width. The previews column sits beside the tray with the same top, as today. `free()` and Fit keep using the row's box, so nothing in `Stage` changes.

In a 420px dock the send control wraps exactly as on a phone, because it reads its container.

### 2.7 States

| State | Title row | Recipients | Thread | Send control |
|---|---|---|---|---|
| Empty, new | "New post", "Draft". Save draft enabled, no "…" yet | "To" with "Choose accounts"; no tabs | One card, placeholder, no counter (no account) | Quick times enabled. Post now disabled, reason "Choose an account to post to." |
| Typing | "Draft · Saving…", then "Draft · Saved" | Chips; tabs from two accounts | Counter live; issues list under the thread once a version has words or media | Post now enabled once no issue blocks |
| Time chosen | same | same | same | "Schedule · Tomorrow 9:00 UTC−06:00" |
| Editing a scheduled post | "Edit post", "Scheduled" | The scheduled accounts chosen | As saved | Opens with its time on the button. "Clear time" then Save draft returns it to a draft, as clearing the field does today |
| Thread partly sent | "Edit post", "Publishing · 2 of 3 sent" | same | same | same |
| Editing a sent post | "Edit post" | same | As saved; Links block and "Mark deleted" rows in the notices | As for any post with no pending time |
| Send refused (422, plan) | "Could not save" only if the save itself failed | same | Issues list names each account and problem; the fix leads ("Add image or video") | `ActionError` sits last in the notices, right above the send zone; the button is enabled again |
| Files still uploading on send | "Waiting for files to finish uploading…" | same | Tiles show progress | Button pending |

Counter and limits: unchanged rules (`Counter.tsx`). One counter per card, right end of its message bar; the popover lists every account's limit for that card's text. In a card narrower than 26rem the counter drops its words, as today.

Slash commands stay in the first card's text. `/to`, `/group`, `/copy`, `/attach`, `/note`, `/draft` are unchanged (`/copy` selects the account's tab). `/schedule tomorrow 9am` sets the time; the button then reads "Schedule · Tomorrow 9:00". `/now` posts now, the same as pressing the button and under the same checks; it follows `/draft`, which already saves at once. `/reply` is new and adds a reply.

Type roles: `title`; `t-meta` for "To", chips, tabs, the version line, reply labels, connector selects, notes; `t-input` for text; `t-control` for buttons and quick times; `t-head` for the settings heading; `t-body` in popovers. Six pairs on screen.

## 3. Wireframes

### 3.1 Desktop 1440, docked on the canvas, empty

```
┌──────────┬───────────────────────────────────────────────────────────────────────────────────────────┐
│ PostJr   │  New post                                          [▣ Save draft] [Drafts]   ·  ·  ·  ·  · │
│          │  ~~~~~                                                                       ·  ·  ·  ·  · │
│ Calendar │  Draft                                                                       ·  ·  ·  ·  · │
│ Agenda   │ ┌──────────────────────────────────────────────────────────────────────┐    ·  ·  ·  ·  · │
│ New post │ │  To  ┌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┐                                           │    ·  ·  ·  ·  · │
│ History  │ │      ╎ + Choose accounts ╎                                           │    ·  ·  ·  ·  · │
│ Accounts │ │ ┌──────────────────────────────────────────────────────────────────┐ │    ·  ·  ·  ·  · │
│ Settings │ │ │ What do you want to share? Type / for commands                   │ │    ·  ·  ·  ·  · │
│          │ │ │                                                                  │ │    ·  ·  ·  ·  · │
│          │ │ │                                                                  │ │    ·  ·  ·  ·  · │
│          │ │ │                                                                  │ │    ·  ·  ·  ·  · │
│          │ │ │ 📎                                                               │ │    ·  ·  ·  ·  · │
│          │ │ └──────────────────────────────────────────────────────────────────┘ │    ·  ·  ·  ·  · │
│          │ │  + Add reply                                                         │    ·  ·  ·  ·  · │
│          │ ├──────────────────────────────────────────────────────────────────────┤    ·  ·  ·  ·  · │
│          │ │  [In 1 hour] [Tomorrow 9:00] [Next Monday 9:00] [▦ Pick a time…]     │    ·  ·  ·  ·  · │
│          │ │                                                         [ Post now ] │    ·  ·  ·  ·  · │
│ (you)    │ └──────────────────────────────────────────────────────────────────────┘    Canvas · drop │
└──────────┴───────────────────────────────────────────────────────────────────────────────────────────┘
```

Drawn at ASCII scale the quick times and Post now take two lines; at 680px they share one (about 582px of the 624px row). Post now is disabled (no account).

### 3.2 Desktop 1440, two replies, a chosen time

```
┌──────────┬───────────────────────────────────────────────────────────────────────────────────────────┐
│ PostJr   │  Edit draft                                   [▣ Save draft] [⋯] [Drafts]                  │
│          │  ~~~~~                                                                   Previews          │
│          │  Saved 2 min ago · Saved                                                ┌───────────────┐  │
│          │ ┌──────────────────────────────────────────────────────────────────────┐│ X  @jordan    │  │
│          │ │  To  [X jordanmakes ✕] [@ jordan.makes ✕] [in Jordan Lee ✕]          ││ We are open…  │  │
│          │ │      ┌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┐                                             ││ [image]       │  │
│          │ │      ╎ + Add recipient ╎                                             ││  │            │  │
│          │ │  [Shared]  X X   @ Threads · custom   in LinkedIn                    ││ Doors at 9…   │  │
│          │ │ ┌──────────────────────────────────────────────────────────────────┐ ││  │            │  │
│          │ │ │ We are open on Saturday. Come and see the new kiln.              │ │├───────────────┤  │
│          │ │ │ ┌──────┐ ┌──────┐                                                │ ││ Threads       │  │
│          │ │ │ │ img ✕│ │ img ✕│                                                │ ││ …             │  │
│          │ │ │ └──────┘ └──────┘                                                │ │└───────────────┘  │
│          │ │ │ 📎                                            X limit · 221 left │ │                   │
│          │ │ └──┬───────────────────────────────────────────────────────────────┘ │                   │
│          │ │    │  Right away ▾                                                   │                   │
│          │ │ ┌──┴───────────────────────────────────────────────────────────────┐ │                   │
│          │ │ │ Reply 1                                                        ✕ │ │                   │
│          │ │ │ Doors at 9. Parking is behind the workshop.                      │ │                   │
│          │ │ │ ┌──────┐                                                         │ │                   │
│          │ │ │ │ map ✕│                                                         │ │                   │
│          │ │ │ └──────┘                                                         │ │                   │
│          │ │ │ 📎                                            X limit · 236 left │ │                   │
│          │ │ └──┬───────────────────────────────────────────────────────────────┘ │                   │
│          │ │    │  After 30 minutes ▾                                             │                   │
│          │ │ ┌──┴───────────────────────────────────────────────────────────────┐ │                   │
│          │ │ │ Reply 2                                                        ✕ │ │                   │
│          │ │ │ Tickets: https://example.com/open-day                            │ │                   │
│          │ │ │ 📎                                            X limit · 257 left │ │                   │
│          │ │ └──────────────────────────────────────────────────────────────────┘ │                   │
│          │ │  + Add reply    Send all replies [Set one by one ▾]  Shorten links ◉ │                   │
│          │ │  LinkedIn cannot take replies. Only the first post goes there.       │                   │
│          │ ├──────────────────────────────────────────────────────────────────────┤                   │
│          │ │                     [ ◷ Schedule · Tomorrow 9:00  UTC−06:00  │  ▾ ]  │                   │
│          │ └──────────────────────────────────────────────────────────────────────┘                   │
└──────────┴───────────────────────────────────────────────────────────────────────────────────────────┘
```

The tray scrolls inside its own height; the send zone stays at its foot.

### 3.3 Phone 390, empty

```
┌──────────────────────────────────────┐
│ ☰  PostJr                    🔍  ✎   │
├──────────────────────────────────────┤
│ New post              [▣] [Drafts 6] │
│ ~~~~~                                │
│ Draft                                │
│                                      │
│ To  ┌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┐            │
│     ╎ + Choose accounts ╎            │
│ ┌──────────────────────────────────┐ │
│ │ What do you want to share?       │ │
│ │ Type / for commands              │ │
│ │                                  │ │
│ │ 📎                               │ │
│ └──────────────────────────────────┘ │
│  + Add reply                         │
│                                      │
├──────────────────────────────────────┤
│ [In 1 hour][Tomorrow 9:00][Mon 9:00][▦]│
│ [             Post now             ] │
└──────────────────────────────────────┘
```

### 3.4 Phone 390, two replies, a chosen time

```
┌──────────────────────────────────────┐
│ ☰  PostJr                    🔍  ✎   │
├──────────────────────────────────────┤
│ Edit draft        [▣] [⋯] [Drafts 6] │
│ ~~~~~                                │
│ Saved 2 min ago · Saved              │
│                                      │
│ To  [X jordanmakes ✕]                │
│     [@ jordan.makes ✕]               │
│     ┌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┐              │
│     ╎ + Add recipient ╎              │
│ [Shared]  X X   @ Threads · custom   │
│ ┌──────────────────────────────────┐ │
│ │ We are open on Saturday. Come    │ │
│ │ and see the new kiln.            │ │
│ │ ┌─────┐ ┌─────┐                  │ │
│ │ │img ✕│ │img ✕│                  │ │
│ │ └─────┘ └─────┘                  │ │
│ │ 📎                     X 221 left │ │
│ └──┬───────────────────────────────┘ │
│    │  Right away ▾                   │
│ ┌──┴───────────────────────────────┐ │
│ │ Reply 1                        ✕ │ │
│ │ Doors at 9. Parking is behind    │ │
│ │ the workshop.                    │ │
│ │ ┌─────┐                          │ │
│ │ │map ✕│                          │ │
│ │ └─────┘                          │ │
│ │ 📎                     X 236 left │ │
│ └──┬───────────────────────────────┘ │
│    │  After 30 minutes ▾             │
│ ┌──┴───────────────────────────────┐ │
│ │ Reply 2                        ✕ │ │
│ │ Tickets: https://example.com/…   │ │
│ │ 📎                     X 257 left │ │
│ └──────────────────────────────────┘ │
│  + Add reply                         │
│  Send all replies [Set one by one ▾] │
│  Shorten links ◉                     │
│ ┌──────────────────────────────────┐ │
│ │ Preview 2 versions             ▾ │ │
│ └──────────────────────────────────┘ │
├──────────────────────────────────────┤
│ [◷ Schedule · Tomorrow 9:00 UTC−06:00│▾]│
└──────────────────────────────────────┘
```

## 4. Component plan

### 4.1 Model changes (`apps/web/src/compose`)

- `draft.ts`: delete `Draft.when`. `timeChosen(at)` is `!Number.isNaN(Date.parse(at))`. `toContent` sets `plannedAt` from `at` alone. `thread[i].media` becomes `Array<DraftMedia>` (batch 2); `toContent` sends `settled(part.media)` as refs. `roomOf(draft, channel, part?)` returns one part's room when `part` is given. `issuesOf`'s `named()` writes "Post" and "Reply N" in place of "Part N".
- `session.ts`: `save(mode: "draft" | "now" | "schedule")`; "now" sends `dueAt: undefined`, "schedule" sends the parsed `at`. `shortcut` schedules when a time is chosen and otherwise asks the send control to open its panel (an `openTime` setter the control registers, as `openWhen` does today). `addPart`, `editPart`, `removePart`, `timePart`, `timeRest` keep their shape. Batch 2: `listOf(d, part)`, `openFilePicker(part)`, `addFiles(files, { part })`, `addToPost(assetId, part)`, `dropping` becomes `"canvas" | { part: number } | null`, and `onCanvasDrop` reads the part from the closest `[data-part]`.
- `composer-media.ts` (batch 2): the target of an attach is a part's list, not always the post's.
- `slash.ts`, `slash-menu.ts`: `/now` calls `save("now")`; `/schedule` sets `at` only; add `/reply` (calls `addPart`). `/draft` calls `save("draft")`.
- `pages/Compose.tsx` (batch 2): `EditPost` loads each part's media with `getMedia`, as it does for `variantMedia`.

### 4.2 Components

New, in `apps/web/src/components/compose/`:

| File | Holds | Replaces |
|---|---|---|
| `SendControl.tsx` | The two-state control, the split button, the time panel | `components/PublishButton.tsx` (`WhenField`, `PublishButton`), deleted |
| `PostActions.tsx` | Save draft, the "…" menu, `ReviewPanel`, `DeletePostDialog`, the save-state text | `saveDraft()`, `saveState()` and the menu in `Composer.tsx` |
| `PostCard.tsx` | One writing card: optional "Reply N" header, text slot, `MediaRow`, message bar (attach, counter), drop and paste handling | The card body in `Composer.tsx:132-366` |
| `Thread.tsx` | The first card, the connector rows with `PartWhen`, the reply cards, the thread foot row, the two notes | `ThreadParts.tsx`, deleted (`PartWhen`, `SendRest`, `CountField` move here) |
| `Versions.tsx` | The tab row and the line under it | `CopyHeading` and `CopyTabs` in `CopyTabs.tsx` |
| `AccountSettings.tsx` | Reply timing for one account, X Community, `TikTokPanel` | The lower half of `ChannelCopy` |

`CopyTabs.tsx` is deleted once `bodyClass`, `CustomMark` and the read-only shared text have moved (`PostCard.tsx`, `Versions.tsx`).

Changed:

- `Composer.tsx`: becomes the tray. It lays out Recipients, `Thread`, notices, `SendControl`, and keeps only the phone-only pieces behind `narrow()`: `MediaStrip`, the preview fold, the fixed position of the send zone with its spacer and keyboard hiding. Target: under 200 lines.
- `AccountPicker.tsx`: delete `phoneRow`; `windowRow` at every width; the frozen chips and the "Done" footer keyed on `(pointer: coarse)`. `useNarrow` goes from this file.
- `pages/Compose.tsx`: the title row takes the tray's width and renders `PostActions`; the tray gets the panel classes from md up.
- `Counter.tsx`: a `part` prop.
- `Icons.tsx`: add `save` (floppy disk, 16px line icon in the set's stroke).
- `previews/NetworkMock.tsx` (batch 2): draw each part's media (the four `part === 0` checks).
- `MediaRow.tsx` (batch 2): labels take the reply ("Remove image 1 from reply 1", "Media in reply 1").

Deleted labels and ids: "Choose a time", "No time set", "Now" (pill), "Publish now", the "Post now" and "Schedule…" radios, "Choose when to post", "Shared copy", "Customize per account", "custom copy" heading, "Add to thread", "Part N", "Continue the thread", `copy-heading`, `schedule-footer`, `send-bar`.

Kept ids: `to-row`, `save-state`, `draft-state`, `issues`, `thread-part` (on each reply card), `send-rest`, `parts-left-out`, `count-wait-note`, `variant-{id}`, `variant-media-{id}`, `later-{id}`, `x-community-{id}`, `short-links`, `limits-trigger`, `counter`, `data-composer`. New ids: `send-control` (the zone), `time-trigger` (whichever control opens the time panel), `send-time` (the slot text inside the split button; same id as the old pill so its readers keep a target).

### 4.3 E2E specs to update

Counts are matches in `e2e/` at `8d92d8c`. Start with `e2e/support.ts`: most specs reach the send controls through its helpers.

- `support.ts`: `scheduleAt` clicks `time-trigger`, fills "Publish at", presses Escape (no radio). `postNow` presses "Post now" (or "Post now instead" in the panel) and so publishes; every caller drops the "Publish now" click that followed it. Add `customizeFor(page, handle)`: select the account's tab, press "Customize text".

| Label or id | Matches | Specs | Becomes |
|---|---|---|---|
| "Choose a time" | 20 | compose-phone (5), choose-time (3), compose-when (3), picker-frames (3), compose-layout (2), agenda-actions, canvas, canvas-phone, demo-video | Assert the quick times and a disabled or enabled "Post now"; open the panel with `time-trigger` |
| "No time set" | 4 | compose-when (3), compose-layout | Assert `send-time` is absent |
| `send-time` | 18 | compose-when (8), compose-layout (4), compose-phone (3), choose-time, picker-frames, slash | Now inside the split button; text is the slot and zone ("Tomorrow 9:00 UTC…"), not "Sun Nov 15, 10:01" |
| "Choose when to post" | 12 | compose-when (5), support (2), canvas-phone (2), recurring (2), agenda-actions | `time-trigger` |
| "Schedule…" radio | 6 | compose-when (2), support, choose-time, agenda-actions, picker-frames | Deleted |
| "Publish now" | 17 | atomic-publish (5), latency (3), button-pending (2), compose-layout (2), compose-when (2), previews, shortlinks, slash | "Post now" |
| "Post now" | 6 | compose-when (3), support (2), agenda-actions | A button, not a radio; check agenda-actions is the composer's and not the agenda menu's |
| "Schedule ·" | 13 | compose-autosave (2), compose-when (2), agenda-actions (2), choose-time, compose-layout, compose-phone, demo-video, abuse-limits, recurring, toast | Prefix kept; update any match on the weekday form ("Schedule · Sun 10:01") to the slot form |
| `schedule-footer`, `send-bar` | 5 | compose-layout (3), compose-phone, canvas-phone | `send-control` |
| "Save draft" | 38 | compose-autosave (11), compose-layout (5), button-pending (4), media-background (4), attachments-row (3), 9 more | Name kept; only layout assertions (position in the footer or the bar) change: compose-layout, compose-phone, canvas-phone |
| `save-state` | 29 | 19 specs | Id kept; update only where a spec scopes it to the footer or the phone line |
| "Customize per account" | 10 | compose-layout (2), variant-media (2), canvas-phone, compose-autosave, limits, previews, publish, slash | `customizeFor` |
| "Shared copy", `copy-heading`, "custom copy" | 9 | previews (6), notes (2), review | The selected tab: `getByRole("tab", { selected: true })` named "Shared" or "Threads · custom" |
| "Add to thread" | 11 | compose-layout (4), thread-parts (3), thread-delay (2), thread-posts (2) | "Add reply" |
| "Part N", "Remove part", "When to post part" | 16 | thread-delay, thread-parts, thread-posts, shortlinks | "Reply N−1": "Part 2" is "Reply 1". Check which strings come from the server (leave those) and which from `named()` |
| "Post actions" | 7 | canvas-phone (3), batch, compose-layout, post-deletion, review | Name kept; it is in the title row, outside `[data-composer]`: fix locators scoped to the composer |
| `to-row` | 17 | 9 specs | Id kept; compose-phone's assertions about the one-button phone row change to chips with remove buttons |
| "Attach media" | 8 | compose-layout (4), attachments-row, carousel-composer, demo-video, slash | Name kept for the first card; with replies use `.first()` or the card |

Specs that measure the composer's layout and need a full pass: `compose-layout`, `compose-phone`, `compose-when`, `choose-time`, `picker-frames`, `canvas-phone`. `hill-climb.spec.ts` needs its composer ready check kept (the "Text" textbox in `[data-composer]`) and gains two states: `composer-replies` (two replies, one with media, a chosen time) and `composer-time-open`.

New end-to-end cases, written before the code they check, each with its failure modes listed first: (a) Post now from an empty time publishes in one press and a Ctrl+Enter with no time publishes nothing; (b) a quick time then Schedule produces a publication at that time, with the receipt; (c) a file dropped on reply 2 is saved on part 3 of the thread and is in the publication receipt for that part; (d) at 390, 768, 1024 and 1440 the send control has the same controls in the same order and never wraps the split button.

### 4.4 Batches

**Batch 1: structure.** `SendControl` and the `Draft.when` removal; `PostActions` in the title row; the tray; `Versions` and `AccountSettings`; `AccountPicker` as one row; `Thread` with connected reply cards holding text only (each reply's stored media refs are kept untouched, as today); the rename to replies; `support.ts` and the specs above. Render hill-climb at 1440 and 390 before and after.

**Batch 2: media per reply.** `DraftMedia` on replies, per-card attach, drop and paste, canvas drops by part, part media in the previews, `EditPost` loading, `/reply`, the new e2e case (c).

### 4.5 DESIGN.md changes

Replace "The composer card is at most five rows at rest…" with:

> **The composer is a tray of five zones in one order at every width: the title row with the post's own actions (Save draft with its save icon, the "…" menu, Drafts), the recipients ("To", then one tab per version), the thread, notices, and the send zone. A writing card holds only content: the text, its media, and a message bar with Attach media at the left and the counter at the right. It has no divider. The tray has one, above the send zone. Nothing in the composer changes place by window width; controls wrap or shorten their labels by the room their container has.**
> Why: recipients, versions and send controls inside the card made it a form with a text field in it, and a second layout under 768px moved the time away from the button that uses it.

Replace "The composer never fills in a send time. Schedule stays disabled, saying "Choose a time", until one is chosen." with:

> **The composer never fills in a send time, and a keystroke never publishes. With no time chosen the send control shows Post now and the quick times (In 1 hour, Tomorrow 9:00, Next Monday 9:00, Pick a time…); a quick time sets the time and sends nothing. With a time chosen the control is one split button, "Schedule · Tomorrow 9:00" with the zone, and the time is shown nowhere else.**
> Why: a default time publishes at a moment the person never chose; a time shown in a pill and again in the button wrapped the footer and read as two settings.

Add under Layout:

> **A reply is its own writing card under the post it answers, joined by a line that carries its timing ("Right away", "After 30 minutes"). Each card takes its own media, and a dropped file goes to the card under the pointer. The control is "Add reply"; cards are "Reply 1", "Reply 2".**
> Why: parts drawn as rows of one card did not read as posts, and "Add to thread" named a container, not the act.

Edit three existing rules:

- "The composer is one page…": add "The tray docks over the canvas; on a phone it is the page."
- "A set … In the composer "To", the chips and the add control are one left-aligned group at every width": add "and each chip has its remove button at every width."
- "Text fields start at 160–220px … before the thread's later parts and before any control": change the end to "inside its own card, before the message bar."

The phone rule "On a phone, New post is a 44px icon button… Nothing floats over the content" is unchanged: the send zone is a bar with a spacer under the page, not a control over content.

## 5. Open questions

1. **Does a quick time schedule at once, or set the time?** Recommended: it sets the time, and the button (now "Schedule · Tomorrow 9:00") schedules. Scheduling leaves the composer for the Agenda, so a one-press quick time would end the session for anyone who picks the time before they finish writing. Cost: two presses, down from four.
2. **What does Ctrl or Cmd + Enter do with no time chosen?** Recommended: open the time panel and send nothing. The other choice, post now, makes one keystroke publish to every chosen account.
3. **Should Post now ask to confirm?** Recommended: no. It is a labelled primary button, it is disabled until the post can be sent, and the toast already says "Departing now". A confirmation puts back the click this design removes. If the owner wants a guard, add it only when three or more accounts are chosen.
4. **One tab per chosen account, always, in place of "Customize per account"?** Recommended: yes. It removes a popover and a heading, and shows every version in one row. Cost: with eight accounts the row scrolls sideways (the "+N" chip already handles that), and the tabs appear as soon as two accounts are chosen, not only after customizing.
