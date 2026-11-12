| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.3 | 7.3 | 8.8 |
| Typography | 8.5 | 7.2 | 8.5 |
| Color and contrast | 8.7 | 7.6 | 8.5 |
| Spacing and layout | 7.9 | 7.2 | 8.7 |
| Consistency | 8.7 | 7.6 | 8.7 |
| Iconography | 7.7 | 7.7 | 8.3 |
| Clarity of state and information | 8.4 | 7.1 | 8.0 |
| Mobile | 7.9 | Not visible | Not visible |
| **Overall** | **8.3** | **7.4** | **8.5** |

Scores judge the supplied images, not unobserved functionality. Reference overall scores exclude mobile. Their images do not establish failure recovery, settings quality, or touch usability. Postiz’s captures also span different UI generations.

J-Post is close to Buffer’s visual quality and substantially clearer than Postiz’s denser captures. Its remaining weaknesses concern identifying destinations and checking a post before scheduling, not its visual identity.

## J-Post screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| calendar-week | 7.8 | Narrow cards cut most longer posts; destinations and state compete with the excerpt. | 8.3 | The summary and navigation take substantial space, but the day list itself scans well. |
| agenda | 8.5 | Recipient overflow conceals a network even for three-account posts. | 7.9 | The attention panel and tall row anatomy leave little upcoming content in the first screen. |
| composer | 8.3 | Small delivery controls and folded previews make final verification less immediate than writing. | 7.4 | Four recipients occupy five lines before the time field; preview access falls below the first viewport. |
| history | 8.4 | “Account states” adds repeated interface weight; some destinations remain behind “+1.” | 8.0 | Filters and spacious post rows limit the number of deliveries visible together. |
| accounts | 8.6 | Recent activity is useful, but not equivalent to an explicit connection-health result. | 8.5 | Scheduled counts look useful but require the overflow menu to navigate. |
| settings | 8.5 | Clear and restrained, though routine account information receives considerable card space. | 8.4 | The section selector hides the available settings categories until opened. |
| review | 8.2 | Identical copy is repeated across three network previews, pushing the decision down. | 8.0 | Merging identical versions saves space but presents an X-shaped preview for three different networks. |

**Measured evidence:** Across 19 supplied captures, `checks.json` reports zero detected contrast failures, horizontal overflow, overlap, undersized phone targets, or essential-text truncations. It records 73 text truncations, including repeated open-state captures, and 4–6 typography pairs per screen. Those results support the implementation’s discipline; they do not establish that every excerpt or destination is sufficiently informative.

## Ranked problems

Ranks are global. **Quick wins** are local component changes; **larger changes** need interaction or layout work. Source paths below are relative to `apps/web/src/`.

### Larger changes

**1. Recipients disappear too early in shared post rows.**  
**Screens/element:** Agenda and History, account stacks.

A three-account post shows two overlapping avatars and “+1.” The hidden item can be an entirely different network. Users must expand the row merely to answer where the post goes. Identical profile pictures make the visible stack harder to distinguish, too.

**Fix:** In the shared compact stack, show network-only marks for all recipients up to six, with 4px gaps rather than overlapping faces. Keep handles in the expanded account details. Retain a single recipient control, not an additional network text line.

**Source:** `components/Account.tsx`; `components/PublicationItem.tsx`, particularly `PostEntry` and `AccountsToggle`, both using `max={2}`.

**2. Phone recipient selection consumes the composer’s first screen.**  
**Screens/element:** Composer, “To” control.

Four accounts plus “Add account” occupy five lines. The editor starts roughly halfway down the screen, and the preview control is below the fold. Destination identity is valuable, but this presentation makes managing recipients dominate writing.

**Fix:** Give the recipient control the full content width. Put “To” and the add action on a 44px header row, then let the existing 32px handle chips wrap beneath it. Move post actions beside the page’s existing Drafts control rather than reserving a right-hand column next to the chips. Keep every handle intact and retain all six chips before collapsing overflow.

**Source:** `components/AccountPicker.tsx`; `components/compose/Composer.tsx`.

**4. Shared copy and network appearance are conflated on the review page.**  
**Screens/element:** Public Review, preview grouping.

Desktop repeats identical text and imagery across three cards. Phone fixes that repetition by merging X, Bluesky, and Instagram into one X preview. “Same text and image” does not mean the same presentation, particularly for Instagram.

**Fix:** Group the shared words once, with all destination marks visible. Within that group, provide 44px network selectors for checking each rendered appearance. Keep distinct custom copy as a separate version. Approval wording should explicitly cover the destination set, for example “Approve for 3 accounts.”

**Source:** `pages/Review.tsx`, `versions()` and preview rendering; `components/previews/Preview.tsx`.

**5. Desktop calendar excerpts are too costly to inspect.**  
**Screens/element:** Week calendar, post cards.

The measurements show 12 truncated text elements, predominantly card excerpts with only 131px of text width. Several posts become similar fragments. Opening an editor to identify a post interrupts planning.

**Fix:** Preserve compact calendar cards, but give every card the same read-only inspection popover used for overflow items: approximately 360px wide, full text, destinations, exact time and state, followed by an explicit “Edit post” action. Support click and keyboard activation, not hover alone. Keep the existing time-grid alignment.

**Source:** `pages/Calendar.tsx`, card rendering and `ExpandableText`.

### Quick wins

**3. The phone’s final scheduling action omits the date.**  
**Screens/element:** Composer, fixed send bar.

“Schedule · Thu 09:00” cannot distinguish this Thursday from a later Thursday. The complete date is above the editor and can be offscreen when the user commits.

**Fix:** Use “Schedule · Mar 13, 09:00” in the button, with the timezone shown beside it or in a compact line above. Derive both from the existing chosen time. Do not introduce a default time.

**Source:** `components/PublishButton.tsx`, `scheduled()`; `components/compose/Composer.tsx`, send bar.

**6. Phone post rows spend too much height on surrounding controls.**  
**Screens/element:** Agenda and History, shared row anatomy.

Time/account metadata, two text lines, then a largely separate state-and-recipient footer make ordinary rows tall. Agenda’s first screen reaches only partway through Today after its attention summary. This reduces comparison across scheduled posts.

**Fix:** Tighten the shared anatomy, not individual pages: use 4px between header and text, 4px between text and footer, and 8px vertical row padding. Preserve 44px interactive hit areas and the existing full-width text alignment. Start with Agenda’s `py-2.5` and History’s `py-3`; do not shrink the typography.

**Source:** `components/PublicationItem.tsx`; shared entry rules in `styles.css`; row wrappers in `pages/Agenda.tsx`.

**7. Scheduled account counts lose their direct action on phone.**  
**Screens/element:** Accounts, “7 scheduled,” “8 scheduled,” etc.

Desktop exposes these counts as calendar links. Phone turns them into plain text and moves “Show on calendar” into the menu. The most useful drill-down becomes less discoverable precisely where navigation costs more.

**Fix:** Make the existing scheduled-count text a 44px-high inline link in the account’s metadata area. Keep it on the health/count line where it fits; wrap the whole item when necessary. Do not add another button row.

**Source:** `pages/Accounts.tsx`, `scheduledLink()` and the narrow-layout branch.

**8. “Last post” can be mistaken for connection health.**  
**Screens/element:** Accounts, activity metadata.

“Last post 3 d ago” tells users about activity, not whether credentials were checked recently. The Instagram row says “Checked 5 min ago,” while others show publishing recency, so the same location communicates different things.

**Fix:** Label activity consistently as “Last published …”. Expose “Connection checked …” separately in expanded details or the account menu. Keep disconnection warnings prominent; do not add five redundant Connected pills.

**Source:** `pages/Accounts.tsx`, `health()`.

**9. The review context starts a wrapped line with a separator.**  
**Screens/element:** Phone Review, sender and planned-time metadata.

The second line begins “· Goes out Thu Mar 13…”. This looks like a continuation error rather than two deliberate facts, weakening an otherwise polished public-facing header.

**Fix:** On phone, render sender and planned time as two block lines with a 2px gap and no separator. Keep the inline separator on desktop.

**Source:** `pages/Review.tsx`, review context; `.dot-list` in `styles.css`.

## Keep-list

- **Keep the Ferry identity.** Fraunces headings, Work Sans, sand backgrounds and sea blue feel authored. Postiz is denser and more generic; Buffer is cleaner but less distinctive.
- **Keep the explicit state vocabulary.** Solid Publishing, quiet Scheduled, green Published and rust Failed distinguish important states better than the supplied reference calendars.
- **Keep failure-first recovery.** A full rejection reason followed by “Fix image,” with Retry secondary, is more useful than a generic error indicator. The reference images do not demonstrate comparable recovery clarity.
- **Keep the phone calendar’s day-list adaptation.** It is genuinely designed for a narrow screen rather than squeezing seven desktop columns together.
- **Keep intact account handles and the missing-photo fallback.** Both support identification without depending on photographs.
- **Keep the single client decision form.** Name, comment guidance and approval/change actions form a coherent task.
- **Keep the restrained type system and touch sizing.** Improve density through layout, not smaller text or smaller targets.

This was a read-only review of both contact sheets, detailed J-Post captures, all 16 reference PNGs, supplied checks and relevant source. No files were changed.
