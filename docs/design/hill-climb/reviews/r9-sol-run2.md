| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.0 | 7.4 | 8.8 |
| Typography | 8.3 | 7.3 | 8.6 |
| Color and contrast | 8.7 | 7.7 | 8.5 |
| Spacing and layout | 7.9 | 7.2 | 8.7 |
| Consistency | 8.5 | 7.8 | 8.8 |
| Iconography | 8.1 | 7.7 | 8.5 |
| Clarity of state and information | 8.7 | 7.3 | 8.3 |
| Mobile | 8.0 | Not visible | Not visible |
| **Overall** | **8.3** | **7.5** | **8.6** |

Scores describe the supplied images, not complete products or tested interactions. Overall scores are rounded averages of visible categories. Postiz’s small, sometimes soft marketing captures limit typography assessment. Neither reference establishes mobile quality, settings quality, or comprehensive failure handling.

J-Post has the strongest visible operational state communication. Buffer has the best balance of content, controls, and breathing room. Postiz provides useful density and workspace cues, but its dark surfaces and crowded controls are not a visual-quality target to copy wholesale.

## J-Post screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | 7.8 | Narrow cards sacrifice post recognition; nearby times become hidden behind “+N more.” | 8.2 | Navigation, summaries, day strip, and earlier-days control consume substantial space before posts. |
| Agenda | 8.4 | Drafts and fixed metadata tracks squeeze the primary post-text column. | 7.9 | The expanded failure panel pushes today’s actual work far down the first screen. |
| Composer | 8.3 | The tall editor and compact preview create an uneven composition; secondary details crowd its lower edge. | 8.2 | Destination selection is clear, but delivery details compete with writing and preview access. |
| History | 8.4 | Grouped results require careful reading to distinguish posts from individual deliveries. | 7.8 | Large gaps between post text, disclosure controls, and status make successful entries unnecessarily tall. |
| Accounts | 8.5 | Clear and orderly, but account identity and network information could be composed more efficiently. | 8.0 | Two-tier rows are tall, while the Mastodon identity still truncates. |
| Settings | 8.2 | A large container surrounds very little account information; “Delete account” competes with ordinary sections. | 8.1 | The section selector hides the available settings categories; the shown panel is otherwise clean. |
| Review | 8.4 | Equal-height media space favors alignment over faithful inspection of attachments. | 7.8 | Disabled decisions ask for a name without making that requirement directly actionable in the fixed bar. |

**Measured evidence:** across 19 captures, `checks.json` reports zero contrast failures, horizontal overflow, undersized phone targets, or essential-text truncations. It records **94 other truncations**, concentrated in Agenda and Calendar. These are not 94 independent defects, but they support the recognition problems below. Passing contrast does not establish a strong hierarchy.

## Ranked problems

Ranks run across both groups. **Quick wins** preserve the existing structure; **larger changes** alter composition or interaction.

### Quick wins

**2. Make the review name requirement actionable**
- **Screens / element:** Review, particularly phone; fixed decision bar.
- **Problem:** “Add your name to approve” explains why decisions are disabled, but on phone it is plain text. The required field comes after the conversation. A client has to search for the prerequisite.
- **Fix:** Make the hint a clearly underlined, minimum **44px-high** action that scrolls to and focuses “Your name.” Preserve “Next version” as the primary action while versions remain unread.
- **Source:** `apps/web/src/pages/Review.tsx`, `createFeedback`, `askName`, and `bar`. The desktop already has the actionable version.

**4. Stop shortening Agenda text twice**
- **Screens / element:** Agenda rows and attention items; post excerpts.
- **Problem:** Character-based excerpts are applied before visual line clamps. Available space can remain unused while identifying words disappear. Agenda has **15 desktop and 14 phone** measured truncations.
- **Fix:** Pass full post text to the visual clamp. Keep two lines for ordinary rows and allow three on expanded rows. Preserve full failure explanations.
- **Source:** `apps/web/src/pages/Agenda.tsx`, calls to `excerpt` in `Row` and `Attention`; `components/PublicationItem.tsx`.

**7. Preserve account identity before secondary labels**
- **Screens / element:** Accounts phone list; Mastodon row.
- **Problem:** The handle and network share one truncating line, producing “Masto…”. Account identity is precisely what users need when choosing where a post goes.
- **Fix:** Separate the network label from the handle. Allow the handle up to two lines with `overflow-wrap:anywhere`; do not truncate the network name. Retain the initial-avatar fallback.
- **Source:** `apps/web/src/pages/Accounts.tsx`, account-row identity paragraphs.

**8. Make destination groups distinguishable from individual accounts**
- **Screens / element:** Composer account picker, desktop and phone; “Launch channels.”
- **Problem:** The group uses essentially the same checkbox treatment as individual destinations. “3 accounts” describes membership but not whether some or all members are selected. The truncated member list adds little certainty.
- **Fix:** Add an explicit **Groups** heading and divider above **Accounts**. Use checked, unchecked, and indeterminate group states. Replace the member-string summary with “3 accounts · all selected” or “2 of 3 selected.”
- **Source:** `apps/web/src/components/AccountPicker.tsx`.

**10. Standardize phone page-title scale**
- **Screens / element:** Calendar and Agenda versus History, Accounts, and Settings.
- **Problem:** Inline page headers reduce titles to **20px**, while ordinary headers retain **28px**. Navigating between equally important pages changes their apparent importance.
- **Fix:** Use a consistent **24px/30px** phone title. Keep date-navigation controls at 44px and move secondary controls to another row only when necessary.
- **Source:** `apps/web/src/components/PageHeader.tsx`; `apps/web/src/styles.css`, `title`.

**11. Reduce routine delivery-detail noise**
- **Screens / element:** Composer, especially phone; expanded delivery details.
- **Problem:** Cost, timezone, autosave explanation, review access, and writing controls accumulate around the editor. Important information exists, but routine explanatory copy competes with the post.
- **Fix:** Keep a one-line summary such as “UTC · X ≈2¢” visible. Put the longer explanation behind “Delivery details.” Keep actual autosave state visible separately, and automatically expand actionable warnings.
- **Source:** `apps/web/src/components/compose/Composer.tsx`, delivery-details section.

**12. Give destructive settings less navigation prominence**
- **Screens / element:** Settings desktop; section tabs.
- **Problem:** Red “Delete account” sits alongside routine sections. It draws attention disproportionate to its frequency and importance.
- **Fix:** Move it into the bottom of Account as a separated “Danger zone.” Keep the sparse account panel compact; do not fill empty space with decorative content.
- **Source:** `apps/web/src/pages/Settings.tsx`, `SECTIONS` and account panel.

### Larger changes

**1. Show review media faithfully before asking for approval**
- **Screens / element:** Review and composer previews; attachment frames.
- **Problem:** X/Bluesky-style media uses a fixed **112px-high** `object-cover` grid. On the phone review, the image becomes a shallow strip. A client cannot reliably inspect composition, embedded text, or the whole attachment before approving.
- **Fix:** In review mode, show single images at their natural aspect ratio with `object-contain`, capped around **360px high**, and provide “View full image.” Keep compact network previews available, but distinguish them from full-asset inspection.
- **Source:** `apps/web/src/components/previews/PreviewMedia.tsx`, `MediaGrid` and `Tile`; `components/previews/Preview.tsx`, `Room`; `pages/Review.tsx`.

**3. Give calendar overflow its own visual space**
- **Screens / element:** Calendar-week desktop; stacked events and “+N more.”
- **Problem:** At 1440px, seven narrow columns already compress titles. A later post at a different time is then represented inside the earlier card’s overflow control. The week communicates volume better than identifiable content and timing.
- **Fix:** Keep the seven-day overview, but put overflow in a distinct **24px-high lane below the card**, showing a time range, for example “+1 · 11:30.” Open a **400px day panel** with full post text, destination names, and state. Preserve failure counts in the collapsed label.
- **Source:** `apps/web/src/pages/Calendar.tsx`, `stackBlocks`, `Event`, and `MoreOnDay`.

**5. Make phone attention handling compact without hiding urgency**
- **Screens / element:** Agenda phone; “Needs attention.”
- **Problem:** One expanded failure occupies roughly a third of the viewport. With the header and drafts control, only a small part of today’s schedule is visible.
- **Fix:** Default to a compact summary showing **“2 need attention,”** one failure title, and “Review issues.” Expand the complete reason and repair actions on demand. Keep the count and urgent styling visible.
- **Source:** `apps/web/src/pages/Agenda.tsx`, attention section and `Attention`.

**6. Recompose phone History rows**
- **Screens / element:** History phone; successful grouped publications.
- **Problem:** Post text, date, disclosure chevron, avatars, and published status are distributed vertically with large gaps. Users scroll through structure rather than results.
- **Fix:** Use two compact bands: post text/date, then avatars/status/disclosure. Put the disclosure at the right of the second band rather than on a separate line. Target **112–136px** for ordinary successful entries; let failures grow naturally.
- **Source:** `apps/web/src/components/PublicationItem.tsx`, grouped-publication layout.

**9. Return more Agenda width to post content**
- **Screens / element:** Agenda desktop; drafts rail and row metadata.
- **Problem:** The **320px** drafts rail and **176px** metadata track leave a surprisingly narrow text column on a large screen. Titles are truncated even while lower parts of the drafts rail are empty.
- **Fix:** Reduce the drafts rail to **260px** at this viewport. Use a content-driven metadata track, capped around **144px**, and allow destinations/status to occupy a second line when needed.
- **Source:** `apps/web/src/pages/Agenda.tsx`, main grid and `Row`.

## Keep-list

- **Explicit operational states.** Published, Publishing, Scheduled, Failed, and Needs approval are written out. J-Post communicates these distinctions better than the supplied reference captures.
- **Repair beside the failure.** The specific Instagram error and immediate “Fix image” action are more useful than a generic failed badge.
- **A recognizable, restrained identity.** Fraunces headings, Work Sans task text, warm surfaces, blue actions, and the small ferry/wave details feel authored without overwhelming the work.
- **Clear scheduling commitments.** Timezone information and the date/time inside the scheduling action reduce ambiguity.
- **Good cross-network identity.** Avatars with network badges, destination stacks, and the missing-photo fallback distinguish accounts without relying only on color.
- **A focused client-review surface.** No workspace navigation, visible planned time, shared/custom copy labels, and version-progress tracking. Preserve these while improving media inspection and name entry.
- **Responsive restructuring, not desktop shrinkage.** The phone calendar becomes a day list, settings become a selector, and scheduling stays within reach. Neither reference supplies phone evidence to match this demonstrated coverage.

No files were changed.
