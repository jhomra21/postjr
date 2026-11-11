I scored J-Post 7.4 overall, Postiz 6.2 and Buffer 7.6 (reference images only). J-Post's main advantage is how clearly it shows what is scheduled, published, failed or waiting for approval. Neither reference shows post status at all, apart from Buffer's approval card. J-Post loses points on the phone composer, on calendar edge cases, and on small layout gaps in History, Review and Settings.

One caveat on method: I could only keep about 10 images open at a time. Some scores rest on notes I wrote while viewing, not on a final side-by-side look.

## Scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.4 | 6.8 | 7.8 |
| Typography | 7.8 | 6.5 | 7.5 |
| Color and contrast | 7.8 | 6.0 | 7.0 |
| Spacing and layout | 7.1 | 6.8 | 8.0 |
| Consistency | 7.0 | 6.0 | 8.0 |
| Iconography | 6.6 | 7.5 | 8.5 |
| Clarity of state and information | 8.6 | 4.0 | 5.5 |
| Mobile | 7.0 | not visible | not visible |
| **Overall** | **7.4** | **6.2** | **7.6** |

Notes on the reference scores:
- **Postiz:**
  - Calendar cards show only a time and an avatar, with no status anywhere.
  - Titles are cut off ("Launch Tea…").
  - The time axis jumps from "11:00 am" to "12:00 am", which is a bug.
  - Purple "Create Post" and pink buttons compete for attention.
  - Channel names are dim gray on near-black.
  - Its strong points are avatars with network badges and a labeled icon rail.
- **Buffer:**
  - Cards lead with the image, network icons are clear, and it has good filters (Channels, Tags, timezone) plus a Calendar/List toggle.
  - It shows no post status except on the approval card ("Approve post" and "Reject").
  - "Schedule Posts" is white text on pale green, which is low contrast.
- **Neither:** the images show no phone screens, and the agents and teams images are marketing art.

## J-Post problems, ranked by impact

### Quick wins

1. **History, phone: row meta lines wrap badly.**
   - **What's wrong:** "Published 2/2 · Mar 12, 2031, 08:00" wraps mid-phrase, every row repeats the year, and the account name on the failed row is cut off. This is the screen people scan to answer "did it go out?", and wrapped lines slow that down.
   - **Fix:** In `format.ts`, add a same-year format without the year (`{ month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }`) and use it when the date is in the current year. In `components/PublicationItem.tsx` (around line 178), put the status and the time on separate lines (`flex flex-col`), and give the account name `min-w-0 truncate` with a `title` holding the full name.
2. **Calendar week, desktop: today's column is barely marked.**
   - **What's wrong:** Only the date number turns primary (`Calendar.tsx:571`), plus the now-line dot. Postiz and Buffer both mark today more clearly.
   - **Fix:** Give today's column `bg-primary/[.04]` next to the `bg-weekend` class at line 592. Render the date as a filled chip: `rounded-full bg-primary px-1.5 text-primary-foreground`.
3. **Calendar week: the day-header post count sits away from its date.**
   - **What's wrong:** `ml-auto` (line 572) pushes "1 post" toward the add button, so it reads as part of the action rather than the day.
   - **Fix:** Keep the count right after the date number, and leave `ml-auto` only on `AddOnDay`.
4. **Two "New post" buttons on desktop**, one in the sidebar and one in the calendar toolbar.
   - **What's wrong:** Two equal primary buttons weaken the hierarchy.
   - **Fix:** Keep the sidebar one. Make the toolbar one a secondary button, or remove it. Files: `components/Sidebar.tsx` and the toolbar in `pages/Calendar.tsx` (around line 665).
5. **Accounts, phone: the group switch is 20px tall.** checks.json flags `li[data-testid=group] … input.h-[18px]` at 168×20.
   - **Fix:** Give the wrapping `<label>` in `pages/Accounts.tsx` (the group card near line 232) `min-h-11 items-center`, so the whole row is the tap target. Leave `ui/switch.tsx` alone.
6. **Calendar list and Agenda, phone: the "…" menu sits in its own column or line outside the card.**
   - **What's wrong:** It looks detached from the post it acts on, and it wastes width on a 390px screen.
   - **Fix:** Place it inside the card's top-right corner (`absolute top-2 right-2`, 44×44 hit area, 20px icon). Files: `components/PostActions.tsx` and `components/ActionMenu.tsx`.
7. **History, phone: the Status filter is an unstyled native select** that doesn't match the other controls.
   - **Fix:** Reuse the `ViewSwitch` or `SelectToggle` pattern, or at least style the select with the input height, radius and border. File: `pages/History.tsx`.
8. **Settings, phone: input placeholders are cut off.**
   - **Fix:** Shorten them to fit 32 characters, or move the hint into helper text under the field (`t-meta text-muted-foreground`). File: `pages/Settings.tsx`.
9. **Composer, phone: the character counter wraps under the field.**
   - **Fix:** Use `tabular-nums whitespace-nowrap` and put it on the same row as the attach control. File: `components/compose/Composer.tsx`.

### Larger changes

10. **Composer, phone: the per-network tabs run off the right edge with no hint that they scroll.** The "+ Add" button doesn't say what it adds, and the paperclip floats alone.
    - **Why it matters:** This is where people set up each network's version. Hidden tabs mean versions nobody checked.
    - **Fix:**
      - Make the tabs scroll sideways with `snap-x` and a 24px fade on the right edge, or collapse them into a "X · Bluesky · +3" select.
      - Rename "+ Add" to say exactly what it adds ("Add account" or "Add version").
      - Group the paperclip, the counter and other field tools into one toolbar row, as Buffer does.
    - **Files:** `components/compose/CopyTabs.tsx`, `MediaRow.tsx` and `Composer.tsx`.
11. **Calendar week: there is a "+N later" row but no "earlier" equivalent.**
    - **What's wrong:** Posts before the first visible hour have no sign that they exist, so an early failure can go unseen.
    - **Fix:** Mirror the later row (`Calendar.tsx:466–626`) with an "+N earlier" row above the grid, or scroll the grid so it opens at the earliest post of the week.
12. **Calendar week, desktop: card titles are cut after about 2 lines** and the cards are text-only.
    - **What's wrong:** Several posts at nearby times are hard to tell apart.
    - **Fix:** Add a small thumbnail (24px `PostThumb`) and network marks on one meta line, so the title can keep its 2 lines with less competing text. Do not drop the status pills.
13. **Review, desktop: the preview cards have ragged heights and inconsistent headers.**
    - **What's wrong:** X and Bluesky show a name and a handle, but Instagram shows only the handle. A client reading three versions side by side has to work harder.
    - **Fix:** Use one header for every network (avatar, display name, handle) and align the grid to the top in matching columns. Files: `components/previews/Preview.tsx` and `PreviewColumn.tsx`.
14. **Review: there are two separate ways to give feedback, and the decision sits far from the comment.**
    - **What's wrong:** "Request changes" is in the sticky bar while "Send comment" is in the form below, so a client can ask for changes without saying what to change.
    - **Fix:** In `pages/Review.tsx` (around line 198), make "Request changes" focus the comment field and send the decision together with the comment.
    - **Leave as is:** The "Approve all 3 versions" confirmation step for unopened versions (lines 102 and 194–208) is already good.
    - **Not a bug:** On the phone, the bar appearing over the form is an artifact of the full-page capture. The spacer at line 180 handles it.
15. **Phone: the floating New post button covers the status pill of a card while scrolling** (the 11:30 "Scheduled" card in the phone calendar).
    - **What's wrong:** `fab-clear` only protects the last item.
    - **Fix:** Hide the button while scrolling down and show it again on scroll up, using the scroll event the page already listens to rather than a timer. Or move it into the bottom navigation. File: `components/PageHeader.tsx:40`.

## Keep-list: what J-Post already does better

- **Status at a glance:**
  - Status pills on the calendar (pink for failed, amber for publishing, outlined for "Needs approval").
  - The summary line "13 posts · 3 published · 1 failed · 1 publishing", where "failed" is a red link.
  - Neither reference shows any of this.
- **The Agenda's "Needs attention" panel** puts failed posts first, with a Retry button on each. Drafts are collapsed below it.
- **Publication receipts in History** ("Published 2/2") answer "did it go out?" directly.
- **The "Next departure" card** in the sidebar, and the "times in UTC" note on each page. Buffer only offers a timezone picker, and Postiz shows no zone at all.
- **Accessibility basics:** zero contrast failures and zero horizontal overflow across all 14 captures, and only one tap target under 44px. Buffer's own Schedule button wouldn't pass the contrast check.
- **Reviewer safety:** the "Viewed 1 of 3 versions" count, the confirmation before approving unopened versions, and the "Approve all N versions" label that states what the button covers.
- **Phone composer bar:** the fixed date / Save draft / Schedule bar works well. Keep it while reworking the tabs above it.
- **Typography:** the serif display headings and warm palette give J-Post more character than Postiz's generic dark UI. A redesign should not flatten them into Buffer's look.
