J-Post scores 7.6 overall, ahead of Buffer (7.3) and Postiz (5.9), on what each product's images show. The automated checks found no problems in round 18: no contrast failures, no overflow, no tap targets under 44px, no cut-off essential text and no overlap. What holds it back now is layout and hierarchy, not correctness.

Some reference categories are scored from very little evidence: neither reference shows phone screens, and Postiz has no light theme.

## 1. Category scores

| Category | J-Post | Postiz (dark, marketing shots) | Buffer (light, marketing shots) |
|---|---|---|---|
| Visual hierarchy | 7.4 | 5.8 | 7.6 |
| Typography | 8.2 | 6.0 | 7.4 |
| Color and contrast | 8.3 | 5.6 (purple and pink compete; grey-on-dark rows are faint) | 7.8 |
| Spacing and layout | 7.0 | 6.2 | 7.8 |
| Consistency | 7.6 | 6.0 | 7.5 |
| Iconography | 7.8 | 6.4 | 7.6 |
| Clarity of state | 8.0 | 4.8 (calendar cards show no state; the network is a tiny badge on a face) | 6.6 (queue and approval are visible; failed is not shown) |
| Mobile | 8.0 | Not shown | Not shown |
| **Overall** | **7.6** | **5.9** | **7.3** |

## 2. Per-screen scores

| Screen | Desktop | What holds it back | Phone | What holds it back |
|---|---|---|---|---|
| calendar-week | 7.3 | Scheduled and Published are a 6px corner dot on ~110px cards. "+1 · 11:30" overflow pills fill the gaps. The empty Mon/Tue mornings use space the cards need. | 8.2 | The week strip dots are all the same blue, so they don't show how many posts a day has. Clamped text ends in "story...." (sentence period plus ellipsis). |
| agenda | 7.7 | The text column is ~806px wide but long posts still stop at 3 lines, with no way to open them in place. | 7.9 | Each row's header and footer take as much height as its text, so you see about 3.5 posts per screen. |
| composer | 7.0 | Media floats on the dotted canvas below the editor with no label, so its link to the post is unclear. The zoom control ("45%") is the most visible thing top-right, yet it is the least-used control. | 7.6 | The editor in flow works; the Schedule action sits below the fold. |
| history | 7.6 | The rows are good. The page is a long uniform list with no per-day count or outcome summary at the top. | 7.6 | Same as desktop. |
| accounts | 7.4 | The header's "Add account" sits at the far right edge while the content stops at 816px, about 300px short. The meta line squeezes 4–5 facts into one t-meta line. | 7.8 | "Add an account" lists every network as a full row, which pushes Groups and the add list below the fold. |
| settings | 7.5 | The tab underline runs to ~820px but the cards stop at ~690px. Name has no Edit action. More than half the screen is empty sand. | 7.8 | The tabs are fine. Danger zone is the visual end of a short page and gets more weight than Profile. |
| review | 8.0 | The logo (x≈115) is not aligned with the content (x≈165). The badge and the subtitle both say "pending approval". The tall photo sits in a wide preview with ~100px gutters. | 7.9 | Name, comment and both buttons come after a full-height preview. The decision is two screens down. |

## 3. Problems, ranked by impact

### Quick wins

1. **Calendar week cards: Scheduled and Published are hard to tell apart (desktop).**
   - **What's wrong:** On cards under 170px the state is a ~6px dot top-right, and its only partner is the left edge color. Green edge plus green dot (Published) against blue edge plus blue dot (Scheduled) is the commonest question on this screen ("did 08:00 go out?"). Today it needs color vision and close looking.
   - **Fix:** Keep the DESIGN.md exception, but make the second signal visible as well as colored. For Published, set the card to 70% text opacity, or show a 12px check glyph in place of the dot. For Scheduled, keep the full-ink card with the open dot. Raise the dot to 8px.
   - **File:** `Event` in `apps/web/src/pages/Calendar.tsx` (around line 457) and `edge()`. Better still in `Badge` `small`, so month cells get the same fix.

2. **Header and content widths don't line up (Accounts, Settings, Agenda).**
   - **What's wrong:** `PageBody narrow` limits the body (`md:max-w-[816px]` in Accounts, `page-narrow` elsewhere), but `PageHeader` spans the full width. The primary action ("Add account", the List/Board toggle) ends up ~300px right of the content it acts on. The eye has to cross empty sand to find it.
   - **Fix:** Give `PageHeader` the same template or max-width as the `PageBody` it sits over. Pass `template` through, or render the header inside `PageBody`. Then the actions' right edge matches the cards' right edge.
   - **File:** `apps/web/src/components/PageHeader.tsx` (`PageBody`, line 54) and `pages/Accounts.tsx:462`.

3. **Settings: tab underline and card widths don't match.**
   - **What's wrong:** The tab rule runs ~130px past the cards (`md:max-w-[720px]` on the stack, but not on the tab list).
   - **Fix:** Put the tab list inside the same `max-w-[720px]` wrapper.
   - **File:** `pages/Settings.tsx:280`.

4. **Review: the header repeats itself and the logo is misaligned.**
   - **What's wrong:** The "Awaiting approval" badge is followed by "…13:00 UTC, pending approval". The logo starts left of the content column, which reads as a layout bug on the one screen a client sees.
   - **Fix:** Drop ", pending approval" from the subtitle. Put the logo row in the same `lg:max-w-[980px] mx-auto` container as the content.
   - **File:** `pages/Review.tsx:334` and `:440–443`.

5. **Review on a phone: the decision sits two screens below the preview.**
   - **What's wrong:** A client opening the link on a phone sees a full-height image first and has to scroll to find the buttons.
   - **Fix:** At 390px, cap the preview image at `max-h-[320px]` with `object-cover` and keep "View full image". You could also add a 44px "Approve or request changes ↓" link under the title that jumps to the form.
   - **File:** `pages/Review.tsx` preview column; `components/previews/PreviewMedia.tsx`.

6. **The calendar summary line gives a failure too little weight (both widths).**
   - **What's wrong:** "1 failed" is rust ink, but it sits in t-meta among five other facts and "Times in UTC". At 13px it is easy to read past.
   - **Fix:** When a failure exists, list it first ("1 failed · 14 posts this week · …"). Give the failed fact the `Badge` failed treatment, a dot plus the word. This keeps rust for failures only and uses the existing state rule.
   - **File:** `Facts.tsx` (`tone: "bad"`, line 23) and the fact order in `Calendar.tsx:302–311`.

7. **Clamped excerpts end in a doubled period.**
   - **What's wrong:** "has a story...." (phone calendar, Next scheduled post card) looks like a typo.
   - **Fix:** Where text is cut in code (the sidebar's next-post card), trim trailing `.…` before adding "…". Anywhere else, rely on `line-clamp` alone, as DESIGN.md says.
   - **File:** `components/Sidebar.tsx` (`next-departure`), plus whichever `excerpt()` call feeds it.

8. **Agenda is a sidebar item and also a tab of Calendar.**
   - **What's wrong:** The sidebar has Calendar and Agenda, and the calendar's view switch has Month, Week and Agenda. Two routes to one view make people wonder whether they differ. The sidebar's Agenda also carries the "2" attention badge, so it reads as an inbox.
   - **Fix:** Pick one meaning. Either rename the sidebar item "Needs attention" or "Queue" and keep Agenda only as a view, or drop Agenda from the view switch.
   - **File:** `components/Sidebar.tsx:21`, `components/ViewSwitch.tsx:9`.

### Larger changes

9. **The composer canvas: media below the editor reads as unrelated.**
   - **What's wrong:** At 45% zoom, four media cards float under the editor with no caption. The attached image already appears in the editor and in the X preview, so the strip shows it a third time. Plus "Compare all", zoom and "Fit", the desktop composer has the most competing elements in the app.
   - **Fix:** Label the strip "Media library · drag onto the post". Move it to the side of the editor rather than 150px below. Make the zoom control `t-micro` ghost buttons, or hide it until the canvas is panned.
   - **File:** `components/canvas/MediaStrip.tsx`, `canvas/Stage.tsx`.

10. **The week grid wastes height on empty hours and squeezes cards.**
    - **What's wrong:** At 1440 the 07:00–18:00 range leaves Mon/Tue mostly empty, while Wed/Thu need "+1" pills. Cards clamp after 3–4 lines of 13px text in ~110px. Ten cards are measured as clamped on this screen alone (checks.json).
    - **Fix:** Start the grid one hour before the first post of the week and end one hour after the last. Let hour height grow (min 52px) when the range shrinks. This shows more of each card and cuts the "+N" pills.
    - **File:** The hour-range and row-height logic in `pages/Calendar.tsx` (the week grid near line 800).

11. **Account rows pack too many facts into one meta line.**
    - **What's wrong:** "Instagram · Jordan Makes Studio · 2 failed this week · 3 scheduled" puts a failure in the middle of a 5-item line. The handle rule is respected, but the problem is buried.
    - **Fix:** In the `Account` row, put needs-attention facts (failed, reconnect) at the start of the second line, with the failed `Badge` treatment. Move "Last post" to a tooltip or the board view.
    - **File:** `components/Account.tsx`.

12. **Settings: the profile can't be edited and the page feels empty.**
    - **What's wrong:** Name shows as plain text with no Edit action, while Email has one. The page looks half-finished at 1440.
    - **Fix:** Add a row action "Edit" on Name, matching "Change password" (DESIGN.md: each row has its own action). Keep the 720px width; the fix for the empty look is item 3, not wider cards.
    - **File:** `pages/Settings.tsx`.

## 4. What J-Post already does better (keep it)

- **States are a dot plus a word, and rust means failure only.** Neither reference draws Failed on a calendar card. J-Post's rust "Failed" card, "+2 · 1 failed" overflow and red week-strip dot on a phone are the best state handling in the set.
- **Network logos at every width (`AccountSet`).** Postiz relies on a ~7px badge over a face. J-Post's separate 20px logos plus the first handle answer "where does this go?" at a glance.
- **The phone calendar.** The week strip, the "Earlier this week · 2 days · 3 posts · 1 failed" fold and day-grouped cards make a better phone calendar than either reference publishes. Neither shows a phone screen at all.
- **Recipients as wrapping chips, with groups at the top of the picker** ("Launch channels 3 of 3 selected"). This is clearer than Buffer's row of avatars.
- **The review page as one decision form.** Name, comment, a note saying which networks it applies to, then Approve and Request changes, with the thread above. Buffer's approval shot is less explicit about what a decision applies to.
- **Type discipline.** Every screen has 4–6 type pairs, there are no contrast failures, and Fraunces titles over Work Sans give clear page identity. Postiz's dark UI mixes weights and sizes freely.
- **No time filled in by default, and "Times in UTC" stated on the calendar.** These are small trust signals the references don't show.
