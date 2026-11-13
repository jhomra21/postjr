# Round 17 design review: J-Post vs Postiz and Buffer

J-Post scores 7.9 overall, ahead of Buffer (7.6) and Postiz (6.4). The biggest problem is in the calendar. On both desktop and phone, it draws a post's accounts as overlapping profile photos with tiny network badges. DESIGN.md forbids this, and the cause is one component: `Calendar.tsx` uses `AccountStack` where it should use `AccountSet`.

The measured checks are clean on every screen: no contrast failures, no overflow, no small tap targets, nothing essential cut off, and at most 6 type pairs. The remaining problems are judgement problems the checks cannot see.

## 1. Scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 8.0 | 6.0 | 7.5 |
| Typography | 8.3 | 6.0 | 7.5 |
| Color and contrast | 8.4 | 6.5 (dark, low-contrast greys) | 8.0 |
| Spacing and layout | 7.6 | 6.0 (dense) | 8.0 |
| Consistency | 7.2 | 6.5 | 8.0 |
| Iconography | 7.4 | 7.0 | 7.8 |
| Clarity of state | 8.4 | 6.0 (previews only, no failure states shown) | 6.5 (queue only, no failure states shown) |
| Mobile | 7.8 | not visible | not visible |
| **Overall** | **7.9** | **6.4** | **7.6** |

The reference scores cover only what their marketing images show. Neither shows phone screens, and neither shows a failed post.

## 2. Per-screen scores

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 7.2 | 7.4 | Overlapping photo stacks instead of network logos. On desktop, the "+1 · 09:00 Mastodon" fold is cut off. The Published row on the phone is greyed out. |
| agenda | 8.4 | 8.0 | Desktop is strong. On the phone, Needs attention collapses to one card with "View all 2 issues", and footers on multi-account rows show logos with no handle. |
| composer | 7.3 | 7.5 | The desktop canvas is mostly empty dotted space, and the editor sits low with its media far from it. On the phone, the fixed send bar covers the preview panel. |
| history | 8.0 | 7.9 | Rows are solid. The long post is clamped at 3 lines with no "more" control. |
| accounts | 8.1 | 8.0 | Clean. The no-picture account's initial is a weaker identity than the photo avatars. |
| settings | 7.9 | 8.0 | Correct but sparse. At 1440, short rows stretch across a very wide column. |
| review | 7.8 | 8.1 | At 1440 there is about 180px of dead gap between the post and the decision column. Two grey hint lines sit between the comment box and the buttons. |

## 3. Problems, ranked by impact

### Quick wins

1. **The calendar uses overlapping photo stacks for recipients (desktop and phone).**
   - **What's wrong:** Calendar cards and phone rows draw `AccountStack`: photos overlapping by 6px, with a network badge of about 10px. Every account belongs to the same person, so all the faces look alike and the badge is the only clue to the network. DESIGN.md requires separate 20px logos, 4px apart, with the first handle and one "+N". The agenda already does this correctly, so the calendar and the agenda disagree about the same post.
   - **Fix:** Replace `AccountStack` with `AccountSet` at [Calendar.tsx:437](C:\Users\jhonr\Documents\j-post\apps\web\src\pages\Calendar.tsx:437), [Calendar.tsx:442](C:\Users\jhonr\Documents\j-post\apps\web\src\pages\Calendar.tsx:442), [Calendar.tsx:467](C:\Users\jhonr\Documents\j-post\apps\web\src\pages\Calendar.tsx:467) and [Calendar.tsx:704](C:\Users\jhonr\Documents\j-post\apps\web\src\pages\Calendar.tsx:704).
     - On cards narrower than 170px, show logos only, up to 2 plus "+N".
     - Then delete `AccountStack` from [Account.tsx:129](C:\Users\jhonr\Documents\j-post\apps\web\src\components\Account.tsx:129) if nothing else uses it.
2. **The calendar's "+N" fold is cut off (desktop).**
   - **What's wrong:** The `calendar-lane-more` label "+1 · 09:00 Mastodon" is truncated (129px of text in a 117px box). Text that says what a fold hides must not be cut.
   - **Fix:** Drop the network word and let the logos carry it ("+1 · 09:00" plus the logo), or let the label wrap onto two lines. See [Calendar.tsx:686](C:\Users\jhonr\Documents\j-post\apps\web\src\pages\Calendar.tsx:686).
3. **Sidebar labels are cut off (every desktop screen).**
   - **What's wrong:** "Connected accounts · 5" is truncated by 3px and shows "Connected accounts …", which hides the count. The email "jordan@example.com" is also truncated.
   - **Fix:** Shorten the label to "Accounts · 5", or give the label `shrink-0` and let the chevron sit closer. See [Sidebar.tsx:124](C:\Users\jhonr\Documents\j-post\apps\web\src\components\Sidebar.tsx:124). The email is a secondary line, so truncating it is fine, but add a `title` attribute.
4. **The Published row on the phone calendar is greyed out.**
   - **What's wrong:** The Published post's words are muted, so a successful post reads as disabled or skipped.
   - **Fix:** Keep `t-post` in foreground color. The green left edge and the Published badge already mark it as done.
5. **The review screen has a dead gap and the decision buttons are pushed down (1440).**
   - **What's wrong:** The post card is 560px wide, followed by an empty gutter of about 180px before the decision column. The two hint lines ("Required to request changes…", "Applies to X, Bluesky and Instagram") push the buttons down.
   - **Fix:**
     - Use a centred `grid-cols-[minmax(0,640px)_360px]` with `gap-12`.
     - Merge the two hints into one line under the Comment label: "Required to request changes · 0/2000".
     - Move "Applies to…" under the preview tabs, where the networks already appear.

### Larger changes

6. **The desktop composer is mostly empty canvas.**
   - **What's wrong:** The media sits at the top and the editor docks about 380px below it, so the image attached to the post and the canvas items look unrelated. At first glance the user sees scattered thumbnails, not a post being written.
   - **Fix:** Dock the editor at the top of the canvas (top: 24px), not the vertical centre. Lay canvas media out in a row under the editor's 12px media slot, and shrink the canvas to its content until the user pans.
7. **The phone composer's fixed send bar covers content.**
   - **What's wrong:** The `fixed inset-x-0` bar at [Composer.tsx:385](C:\Users\jhonr\Documents\j-post\apps\web\src\components\compose\Composer.tsx:385) sits over "Preview 4 versions" and the X preview while the page scrolls. This conflicts with DESIGN.md's "nothing floats over the content".
   - **Fix:** Add `padding-bottom` equal to the bar's height (about 68px plus the safe area) to the page body, so the last content can scroll clear of the bar. Or make it a `sticky bottom-0` bar inside the editor card, as on desktop.
8. **The phone agenda's Needs attention card shows only one failure.**
   - **What's wrong:** Two Instagram failures with the same reason collapse to one item plus "View all 2 issues", so the second post is unseen until the user taps.
   - **Fix:** Show both rows, compact, with one shared reason line as on desktop. Keep one filled Fix button and make the others outlined. Two rows fit in about 140px.
9. **The phone calendar repeats the week strip and a fold.**
   - **What's wrong:** The day strip (Mon–Sun with dots), the "Earlier this week · 2 days · 3 posts · 1 failed" fold and the summary line "14 posts · 3 published · 1 failed…" give three overviews before the first post.
   - **Fix:** Drop the summary line on phones, because the fold and the strip's rust dot already show the failure. That brings the first post up about 40px.
10. **Long-post clamps have no way to expand (agenda, history, calendar).**
    - **What's wrong:** The 308px-tall post is clamped to 66px with no "Show more" control. The user must open the post to read it.
    - **Fix:** In `PostEntry`, when the text overflows the clamp, add a `t-control` "Show all" link on the footer line.
11. **The settings layout is too wide at 1440.**
    - **What's wrong:** Rows span about 900px with a label on the left and a control far right, so the eye travels a long way.
    - **Fix:** Use `max-w-[720px]` for the settings section body in `PageBody`, which applies to every settings section.
12. **The no-picture account is weak in accounts and pickers.**
    - **What's wrong:** The initial "J" on a tinted circle is low-contrast next to the photos.
    - **Fix:** Raise the tint at [Account.tsx:65](C:\Users\jhonr\Documents\j-post\apps\web\src\components\Account.tsx:65) from 18% to 28%, and set the initial in semibold foreground color.

## 4. What J-Post already does better than the references

- **Failures lead with the fix.** Needs attention groups identical failures under one shared reason ("Instagram rejected the image: aspect ratio must be between 4:5 and 1.91:1"), with "Fix image" first and Retry second. Neither reference shows anything like it.
- **Every state is a dot plus a word.** Published, Publishing (solid), Scheduled (tint), Awaiting approval and Failed (rust only) are clearer than Buffer's coloured channel chips or Postiz's preview tiles.
- **Times are plain about their time zone and recurrence.** "Times in UTC" and "↻ Every day at 07:30" sit in the rows.
- **The composer has honest copy and limits.** "X limit · 150 left", "Estimated X cost: 2¢ per post", recipient chips with network badges, and per-network previews that can be compared.
- **The client review page is one form.** Name, comment, then two buttons, with the comment thread above. It is simpler than Buffer's collaboration panel.
- **The phone layouts are real.** Every page starts with its title, New post is in the top bar, rows follow one anatomy, and no tap target is smaller than 44px. Neither reference shows a phone design.
- **The type system is tight.** 4 to 6 size pairs per screen and a calm sand-and-sea palette with one accent. Postiz's dark UI mixes many greys and sizes.

The reference images were dark marketing captures for Postiz and light ones for Buffer. Both are cropped, so their state and mobile scores are partial.
