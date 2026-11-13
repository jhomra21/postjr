I reviewed both contact sheets, the screenshots for each screen, all of the reference images and `checks.json`, and read the source that draws the weak spots. J-Post scores ahead of Buffer and well ahead of Postiz. Its weakest areas are the desktop week calendar and two phone flows. The measured checks are clean (0 contrast failures, 0 overflow, 0 small tap targets, 0 cut-off essential text), so every problem below is one of judgment, not measurement.

## Scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 8.0 | 6.0 | 7.8 |
| Typography | 8.3 | 5.8 | 7.5 |
| Color and contrast | 8.5 | 5.5 (dark grey on grey, purple fighting with the network colors) | 7.8 |
| Spacing and layout | 7.6 | 6.0 | 8.0 |
| Consistency | 7.7 | 6.5 | 8.0 |
| Iconography | 7.6 | 6.8 | 7.8 |
| Clarity of state | 8.6 | 5.5 (cards show a preview only, no state word) | 7.0 (approval states yes, failures not shown) |
| Mobile | 7.9 | not visible | not visible |
| **Overall** | **8.0** | **6.0** | **7.7** |

## Per-screen scores

| Screen | Desktop | What holds it back | Phone | What holds it back |
|---|---|---|---|---|
| calendar-week | 7.2 | Five "+1 more" links in a 14-post week, and the live Publishing post is one of the hidden ones. | 7.9 | Three metadata lines sit before the first post; the Publishing card has an empty gap. |
| agenda | 8.4 | "Failed" in Needs attention is plain grey text, not a Badge. | 8.0 | The time takes its own line above every row. |
| composer | 7.4 | The media library on the canvas takes about 40% of the screen at 60% zoom, and the markdown card's text can't be read. | 7.8 | "When" comes before "To" and the words, the reverse of the desktop order. |
| history | 8.2 | Tabs count deliveries (18) while rows show posts (10); a "Cancelled 0" tab is pure noise. | 7.4 | Each row is 4 to 5 lines, so only about 2.5 rows fit on the first screen. |
| accounts | 8.3 | Little: the two columns work. | 8.4 | Little. |
| settings | 8.0 | The section is narrow, with a wide empty area to its right. | 7.8 | Name has its label above the value, Email has its label beside it. |
| review | 8.0 | Solid; it follows the one-form decision rule. | 7.3 | The bottom-bar buttons say "Approve post" but approve nothing. |

## Problems ranked by impact

### Larger changes

1. **The week calendar hides posts that matter, and folds even on empty days.** Screen: calendar-week at 1440. Wed shows "+1 more · 09:55", and the hidden post is the one currently Publishing. Thu, Fri and Sun also fold. That is 5 overflow links for 14 posts, on a grid that is mostly empty.
   - Why it matters: the live post is the one a user most wants to see.
   - Cause: week cards are as tall as their content (time and state, logos, handle, 2-line title, about 90px), so a 08:00 card collides with 09:55.
   - Fix:
     - Never fold a block whose state is publishing, failed or awaiting approval; fold scheduled or published blocks first.
     - When two blocks collide, place them side by side in lanes (2 lanes at 50% each) instead of folding.
     - Cap a card's height at its time slot plus 1 line of title, and put the handle line only on cards 56px or taller.
   - Source: [Calendar.tsx:471-483](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx:471) (the card) and the lane and fold logic around `MoreOnDay` at [Calendar.tsx:688](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx:688).

2. **The composer's canvas competes with the editor on desktop.** Screen: composer at 1440. Below the 480px editor, the "Media library · drag onto the post" label is small grey text, the photos are drawn larger than the post's own image, and the launch-notes.md card's text renders at about 6px.
   - Why it matters: the eye lands on the library, not on the post being written.
   - Fix:
     - Draw the library at most 160px tall at 100% when it opens.
     - Promote the label to `t-head`, "Media library", with "drag onto the post" as `t-meta` after it.
     - Draw note cards at their reading size (scale `1/camera.z`, the way the label already is).
   - Source: [Compose.tsx:93-95](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Compose.tsx:93), `components/canvas/*`.

3. **On a phone, the review bar's buttons don't do what they say.** Screen: review at 390. The fixed bar says "Approve post" and "Request changes", but both only scroll to the decision form.
   - Why it matters: a client taps Approve, sees the page move, and leaves believing they approved.
   - Fix: label the buttons "Approve…" and "Request changes…". The ellipsis is DESIGN.md's own mark for a button that asks for more. Better still, when the name is already filled in, let the bar submit the decision directly.
   - Source: [Review.tsx:433-436](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx:433).

4. **History counts one thing in its tabs and lists another.** Screen: history at both widths. The tabs count deliveries ("All deliveries 18"), but the rows are posts with a "+N" account set (10 rows).
   - Why it matters: a user counting rows against the tab number won't find 18, so the page looks like it is missing posts.
   - Fix:
     - Count posts in the tabs, with deliveries in the subtitle: "10 posts · 18 deliveries".
     - Hide tabs whose count is 0, or grey them out without a count.
   - Source: [History.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/History.tsx) (tabs near line 99).

5. **History rows on a phone are too tall.** Screen: history at 390. Each row runs words, then state, then logos, then the handle on its own line, then the date on its own line, plus the chevron.
   - Fix: on a phone, put the date on the state line ("Published · Mar 12, 08:00"), then the logos and handle on the next line. Each row loses one line, about 20px, so roughly 3.5 rows fit on the first screen instead of 2.5. Make this change in `PostEntry` or `PublicationItem`, not in the History page.
   - Source: [PublicationItem.tsx:94-116](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx:94).

### Quick wins

6. **"Failed" in Needs attention is plain text, not a Badge.** Screen: agenda at both widths. The rows read "jordan.makes.studio · Failed Mar 11, 12:51" in grey. History shows the same state as a rust Badge.
   - Why it matters: it breaks the rule that every state is a dot plus a word, and it is the one place where failure is the topic.
   - Fix: draw it with `<Badge state="failed">`, then the time.
   - Source: [Agenda.tsx:119-121](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Agenda.tsx:119) and the row near line 202.

7. **The phone calendar stacks three metadata lines before the first post.** Screen: calendar-week at 390. The lines are "14 posts", then "1 failed · 1 awaiting approval", then "Times in UTC".
   - Fix: merge them into one wrapping line, "14 posts · 1 failed · 1 awaiting approval · UTC", using the `Facts` component, which already keeps separators together when it wraps. This saves about 40px.
   - Source: [Calendar.tsx:870](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx:870), [Facts.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Facts.tsx).

8. **The phone Publishing card has dead space.** Screen: calendar-week at 390. On the 09:55 card there is a blank line between "Posting our weekly roundup now." and the accounts.
   - Cause: the title link reserves 44px (`[@media(pointer:coarse)]:min-h-11`) even when the title is one line.
   - Fix: put the tap target on the whole card, or use padding instead of `min-h-11`.
   - Source: [Calendar.tsx:458](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx:458).

9. **The phone composer asks for the time first.** Screen: composer at 390. The order is When, then "Preview 4 versions", then To, then the words. On desktop the time sits beside Schedule at the bottom.
   - Why it matters: people write first; asking for the time first also contradicts the desktop layout.
   - Fix: move the When row into the bottom bar, as a second line above Save draft and Schedule, or directly above it.
   - Source: [Composer.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/Composer.tsx) (the narrow layout).

10. **Settings on a phone mixes two field layouts.** Screen: settings at 390. Name has its label above the value; Email has its label beside the value.
    - Fix: one row anatomy for every field, label above value on a phone, with the action on the right.
    - Source: [Settings.tsx:161](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Settings.tsx:161) and [Settings.tsx:331](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Settings.tsx:331).

11. **"Alt text" and "View image" look different.** Screen: composer at both widths. "Alt text" is a tinted chip and "View image" is a link, yet they are equal actions under the same thumbnail. The chip reads like a state.
    - Fix: draw both as links. Show the alt state as a small dot before "Alt text": sea blue when written, ochre when missing.
    - Source: [MediaRow.tsx:82](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/MediaRow.tsx:82).

12. **The sidebar card can contradict the page.** Screen: every desktop screen. "Next scheduled post · 11:30 today" sits beside a calendar whose live item is the 09:55 post that is Publishing, and its title is cut ("…11…").
    - Fix: when something is publishing, the card says "Publishing now" with that post. Clamp the title to 2 full lines. The card is 172px wide; either widen its text or show only the first line.
    - Source: [Sidebar.tsx:173-179](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Sidebar.tsx:173).

## What J-Post already does better (keep it)

- **State is always a dot plus a word.** Publishing is solid, Scheduled is a quiet tint, and Failed is the only use of rust. Postiz cards have no state word at all, and Buffer only shows approval states.
- **Failures come with their fix.** The full reason is shown, "Fix image" comes before Retry, and only the first of identical failures gets a solid button (Agenda's Needs attention). Neither reference shows failure handling at all.
- **Every post shows where it is going, at every width,** as 20px network logos, the handle and "+N". Postiz relies on avatars only.
- **Folds and overflows say what they hide,** for example "Earlier this week · 2 days · 3 posts · 1 failed" and "+N · 1 failed".
- **The composer never fills in a send time,** and the Schedule button names the time it will use ("Schedule · Thu 09:00").
- **Recipients are chips with the network logo and the handle.** Buffer's picker of round avatars makes the network harder to read.
- **The type scale is disciplined:** at most 6 size and line-height pairs per screen, and the Fraunces titles give each page a clear start.
- **Contrast is clean:** 0 failures across 21 screens, and the neutral slate for metadata lets the sea-blue links stand out.
- **The phone is designed as a real layout,** not squeezed: a 44px New post button in the top bar, nothing floating over content, a day strip with dots, and a sticky Save/Schedule bar.
- **Accounts on desktop uses two columns,** with a "View 2 failed posts" link right on the account's row.
