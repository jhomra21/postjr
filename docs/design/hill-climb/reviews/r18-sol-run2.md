## Comparative scores

| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.1 | 7.4 | 8.8 |
| Typography | 8.5 | 7.5 | 8.7 |
| Color and contrast | 8.6 | 7.4 | 8.7 |
| Spacing and layout | 7.9 | 7.3 | 8.6 |
| Consistency | 8.4 | 7.6 | 8.8 |
| Iconography | 8.2 | 7.8 | 8.5 |
| Clarity of state and information | 8.7 | 7.3 | 8.3 |
| Mobile | 8.1 | Not visible | Not visible |
| **Overall** | **8.3** | **7.5** | **8.6** |

These are screenshot-based design judgments, not usability-test results. Overall scores are rounded category means, excluding categories not visible.

I inspected both contact sheets, individual desktop and phone captures, full-page phone captures, open states, and every reference PNG. Postiz’s references mix product generations and include small marketing crops. Buffer’s are more curated. Neither establishes mobile quality or settings quality.

The supplied [checks](/C:/Users/jhonr/Documents/j-post/docs/design/hill-climb/round-18/checks.json) report **zero** contrast failures, horizontal overflows, undersized phone targets, essential-text truncations, or overlaps across 19 captures. Typography stays within four to six size/line-height pairs. The 53 truncation detections include repeated captures and intentional excerpts, not 53 distinct defects.

## J-Post screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | 7.8 | Narrow columns make post text expensive to scan; routine states become dots while exceptions occupy more lines. | 8.3 | Useful day list, but its timezone sits after the posts rather than beside the dates. |
| Agenda | 8.6 | Clear priorities, but the broad main column falls into stacked-row layouts despite substantial available width. | 8.2 | Two failures consume most of the first screen before the upcoming schedule. |
| Composer | 8.0 | The dotted canvas and scattered assets compete with the editor and previews. | 8.2 | Recipients and supporting controls take substantial space; the attached image is too small for meaningful inspection. |
| History | 8.3 | Good grouping, but content, account summaries, and delivery state could form a tighter scanning structure. | 7.9 | Account summaries wrap below state pills, making otherwise short records surprisingly tall. |
| Accounts | 8.6 | Strong identity hierarchy; activity summaries compete slightly with account-management information. | 8.7 | Clear and readable, though groups begin below the first screen. |
| Settings | 8.5 | Clean sectioning; “On” is weak language for a sign-in method. | 8.4 | Sign-in rows split labels, status, and actions across more vertical space than necessary. |
| Review | 8.7 | Strong separation of preview and decision; supporting metadata remains visually quiet. | 8.0 | The portrait preview dominates the first screen; comments and decision require substantial scrolling. |

## Ranked problems

Ranks indicate impact across both groups. Values below are concrete starting points, not claims that screenshots establish a universal optimum.

### Quick wins

**1. Put the calendar timezone where scheduling decisions happen.**  
**Screen/element:** Phone calendar, date and summary header.  
**Problem:** The first screen shows several times without “UTC.” Unlike Agenda, the calendar places its timezone after the day list. A user should not scroll to interpret 11:30 correctly.  
**Fix:** Add `Times in UTC` immediately below the summary, using the existing phone metadata role, 14/20. Keep it visible before the day strip.  
**Source:** [Calendar.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx), `facts()` and `DayList`.

**3. Make History’s footer compact without sacrificing handles.**  
**Screen/element:** Phone History, state and account summary.  
**Problem:** “Published” occupies one line while the account summary drops to a separate, right-aligned line. Repeating that shape reduces the number of deliveries visible and makes the reader’s eye zigzag.  
**Fix:** In the shared row anatomy, switch to an intentional two-column footer when both items cannot fit: state at left, a left-aligned account block at right, with the handle allowed its own line. Use an 8px column gap and 4px row gap. Never truncate the handle.  
**Source:** [styles.css:338](/C:/Users/jhonr/Documents/j-post/apps/web/src/styles.css:338), [PublicationItem.tsx:66](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx:66).

**5. Reduce the canvas background’s visual weight.**  
**Screen/element:** Desktop composer, dotted stage.  
**Problem:** The dense dot field remains conspicuous across almost the entire workspace. It makes the editor, preview cards, and loose assets feel less separated than their borders suggest. Buffer’s composer gives the content a quieter ground.  
**Fix:** Give canvas dots a dedicated low-contrast token rather than `--color-control`; start with the current dot color at 25–30% opacity. Preserve the canvas and its spatial behavior.  
**Source:** [Stage.tsx:122](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/canvas/Stage.tsx:122).

**7. Use explicit sign-in status and a tighter shared settings row.**  
**Screen/element:** Settings, Password and Passkeys rows.  
**Problem:** “Password / On” sounds like a toggle, not an explanation of how the user signs in. On phones, the label and status consume separate lines while the action sits beside the status.  
**Fix:** Use “Password set.” Group method name and status in one left-hand stack, with the action aligned alongside that stack. Keep 44px action targets and 16px vertical row padding.  
**Source:** [Settings.tsx:212](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Settings.tsx:212).

### Larger changes

**2. Simplify the desktop week card before adding more density.**  
**Screen/element:** Calendar-week, post cards and overflow links.  
**Problem:** Time, state, network marks, post text, thumbnails, and menus compete inside roughly 150px-wide columns. The measured text clamps are mostly legitimate, but the result still makes identifying posts slower than reading their schedule.  
**Fix:** Establish a predictable compact card: time/state row, destination row, then two lines of 14/20 post text. Keep failed and review-state words visible. For coincident posts, prefer one readable card plus the existing descriptive overflow list over two very narrow cards. Do not reduce network marks below 20px.  
**Source:** [Calendar.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx), `stackBlocks`, `Event`, and `MoreOnDay`.

**4. Separate failure triage from the upcoming queue more efficiently on phones.**  
**Screen/element:** Agenda, Needs attention card.  
**Problem:** The shared error explanation and two repair rows occupy about 400px. The grouping is useful, but routine checking of today’s schedule begins near the bottom of the screen.  
**Fix:** Keep the complete error reason and first failed post expanded. Put subsequent posts with that same reason behind an explicit “1 more failed post” disclosure. Retain the total failure count and individual repair actions when expanded. Do not hide all failures by default.  
**Source:** [Agenda.tsx:388](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Agenda.tsx:388), attention-group rendering.

**6. Give attached media a clear inspection action.**  
**Screen/element:** Composer, 96px attachment tile.  
**Problem:** The tile confirms that an image exists, but it is too small to judge details or cropping. Its visible controls emphasize removing the image and editing alt text rather than inspecting it.  
**Fix:** Preserve the compact tile and its existing 44px controls. Add a clearly labeled “View image” action opening a large inspection view with dimensions and alt-text status. Avoid making the entire tile an ambiguous click target if dragging already owns that gesture.  
**Source:** [MediaRow.tsx:18](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/MediaRow.tsx:18).

**8. Shorten the phone review’s journey from preview to decision.**  
**Screen/element:** Public review, portrait media and decision navigation.  
**Problem:** The portrait image occupies much of the initial viewport. “Go to decision” already helps, but reviewers lose their navigation once they scroll into the preview.  
**Fix:** Keep the accurate network preview and full-image link. Add a small “Comments and decision” jump after the preview, before the thread. If offering a compact preview, cap its media at approximately 280px high with proportional scaling, explicitly retaining access to the full-size rendering. Do not move approval ahead of the comment form or remove the unviewed-version safeguard.  
**Source:** [Review.tsx:346](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx:346), [PreviewMedia.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/previews/PreviewMedia.tsx).

## Keep-list

- **More explicit operational states than the supplied references.** Publishing is unmistakably active; failures show reasons and repairs; approval has its own language.
- **Better failure handling.** “Fix image” leads, Retry is secondary, and identical reasons are grouped. Preserve that distinction.
- **A recognizable visual identity.** Fraunces, Work Sans, sand, and sea blue feel like a product rather than a generic dashboard.
- **Readable destination information.** Separate network marks and intact handles are more useful than overlapping profile photos.
- **A genuinely adapted phone calendar.** The day list is better than shrinking a seven-column grid.
- **A coherent public review flow.** Sender, pending-approval timing, network previews, comments, and one decision form belong together.
- **Strong basic accessibility in these captures.** Do not trade the clean measured results for higher density.
- **Low promotional noise.** J-Post gives scheduling and repair work priority over the AI, marketplace, and upsell surfaces visible in Postiz’s references.

Read-only review completed. No files changed or commands run.
