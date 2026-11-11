| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 7.4 | 7.2 | 8.6 |
| Typography | 7.6 | 7.0 | 8.4 |
| Color and contrast | 8.1 | 7.1 | 8.3 |
| Spacing and layout | 7.3 | 7.2 | 8.5 |
| Consistency | 8.0 | 6.9 | 8.5 |
| Iconography | 7.7 | 7.5 | 8.5 |
| Clarity of state and information | 8.3 | 6.8 | 8.1 |
| Mobile | 7.5 | Not visible | Not visible |
| **Overall** | **7.7** | **7.1** | **8.4** |

Scores reflect only the supplied images: all 14 J-Post light screenshots, nine Postiz PNGs, and seven Buffer PNGs. Overall scores are equal-weight means of visible categories. Reference crops do not establish complete workflows, mobile quality, or settings quality. Postiz’s older README captures also show a different visual system from its newer marketing captures.

J-Post is strongest at explaining operational state. Buffer is stronger at making the content and next action immediately legible.

`checks.json` reports **zero measured text-contrast failures, horizontal-overflow issues, or phone targets below 44×44 px**. The findings below concern hierarchy, discoverability, and information density, not invented accessibility failures. The phone captures’ mid-page fixed controls are not treated as positioning bugs.

## Ranked problems

Labels distinguish **quick wins** from **larger changes** while preserving impact order. Source paths are relative to `apps/web/src/`.

### 1. Calendar cards sacrifice the information users came to see
**Larger change · Calendar, desktop**

- **Element:** Side-by-side weekly post cards.
- **Problem:** Two lanes inside seven day columns leave very little room for post text. Below 120 px, the status becomes a 12 px glyph and multiple destinations become one network mark plus a count. Users can see that something exists without confidently identifying what it is or where it goes.
- **Fix:** Use one readable card plus a “+N overlapping posts” disclosure when a lane would fall below **140 px**. Open a day-specific list containing full titles, destinations, and written statuses. Keep time positioning.
- **Source:** `pages/Calendar.tsx`, especially `MAX_LANES`, `Column`, and `Event`; `components/ReviewBadge.tsx`.

### 2. The phone hides the account-recovery action
**Quick win · Accounts, phone**

- **Element:** “Needs reconnecting” account card.
- **Problem:** The warning is visible, but the direct Reconnect button disappears on mobile. The most important action becomes an overflow-menu discovery exercise.
- **Fix:** Show a **44 px-high “Reconnect account” button** below the warning and affected-schedule explanation. Keep Disconnect and less frequent actions in the menu.
- **Source:** `pages/Accounts.tsx`, specifically `reconnectButton("max-md:hidden")`.

### 3. Composer controls compete with the writing task
**Larger change · Composer, desktop and phone**

- **Element:** Account selection, timing, copy tabs, counters, media tools, review controls, saving, and publishing.
- **Problem:** Several control groups surround the editor with similar visual weight. Buffer’s composer has a clearer reading order: destination, content, scheduling action.
- **Fix:** Establish three zones: **destinations → editor/media → scheduling footer**. Put schedule time beside the primary action. Move cost information and secondary delivery details into a compact disclosure. Leave only attachment tools at the editor’s lower edge.
- **Source:** `components/compose/Composer.tsx`; `pages/Compose.tsx`.

### 4. Mobile preview requires two disclosure decisions
**Quick win · Composer, phone**

- **Element:** “Preview · N accounts” followed by individually collapsed previews.
- **Problem:** Users first reveal previews, then choose another disclosure before seeing a result. That makes checking a post feel secondary to publishing it.
- **Fix:** When opening Preview, **automatically expand the currently edited destination**, or the first selected destination. Keep the others collapsed. Show that destination’s name in the disclosure label.
- **Source:** `components/compose/Composer.tsx`, `previewsOpen` and `openPreview`.

### 5. Client approval sits behind the conversation
**Larger change · Public review, desktop and phone**

- **Element:** Approval and change-request controls after previews and comments.
- **Problem:** The decision area moves farther away as the discussion grows. A returning client should not have to traverse the conversation to act.
- **Fix:** Keep comments in normal flow, but provide a compact **sticky decision bar** with Approve and Request changes. Include “Viewed X of Y versions” and preserve the existing unseen-version confirmation. On phones, reserve **approximately 96 px plus safe-area padding** so the bar cannot cover content.
- **Source:** `pages/Review.tsx`, `Content`, `Conversation`, and `Feedback`.

### 6. Successful history entries repeat too much state
**Quick win · History, desktop and phone**

- **Element:** Post outcome summary followed by per-account Published badges.
- **Problem:** “Published to N accounts” already establishes success. Repeating a filled badge for every successful destination makes routine results visually compete with failures.
- **Fix:** Retain the aggregate outcome. Render successful destinations as quiet network/account rows with a **14 px green check**. Reserve prominent badges, explanations, and visible recovery controls for exceptions.
- **Source:** `components/PublicationItem.tsx`, `PostBlock` and `CopyLine`.

### 7. Post identity is too dependent on text
**Larger change · Calendar and History, desktop**

- **Element:** Text-first post cards and history blocks.
- **Problem:** Buffer’s calendar uses imagery to make posts recognizable before reading. J-Post gives users fewer visual landmarks, particularly when several posts begin similarly. Agenda already demonstrates a useful thumbnail pattern.
- **Fix:** Add an optional **48×48 px media thumbnail** to history blocks. In sufficiently wide calendar cards, use a **32–40 px thumbnail**, replacing some excerpt length rather than shrinking type.
- **Source:** `components/PublicationItem.tsx`; `pages/Calendar.tsx`; reuse `components/PostThumb.tsx`.

### 8. Agenda gives the same attention count three prominent homes
**Quick win · Agenda, desktop**

- **Element:** Header summary, Needs attention heading, and right-column attention metric.
- **Problem:** The repeated count consumes space without helping resolve the underlying problem. The right-column summary competes with the actionable warning panel.
- **Fix:** Keep the header count and actionable panel. Replace the rail’s duplicate metric with something useful for planning, such as the **next scheduled time**, or reduce the rail to posts and accounts.
- **Source:** `pages/Agenda.tsx`, `facts()` and the “Next 14 days” card.

### 9. History’s hidden filters require exploration
**Quick win · History, phone**

- **Element:** Horizontally scrolling state tabs.
- **Problem:** The edge fade indicates more content, but does not tell users which states are hidden or their counts. Important exceptions should not depend on discovering a sideways scroll.
- **Fix:** On phones, replace the strip with a **44 px-high “Status: All” selector** containing every state and count. Keep an independently visible failed-count shortcut when failures exist.
- **Source:** `pages/History.tsx`, `TabsList`.

### 10. Operational typography is still too small in dense areas
**Quick win · Calendar, composer, review comments**

- **Element:** Calendar excerpts, network counters, save state, comment timestamps.
- **Problem:** Contrast passes, but size and density still make supporting information laborious to scan. Contrast compliance does not make 12–13 px text comfortable.
- **Fix:** Use **14/20 px** for desktop calendar excerpts and actionable metadata; **16/24 px** for phone post text. Keep **12/16 px** only for genuinely secondary annotations. Leave hour-grid labels small.
- **Source:** `styles.css`; `pages/Calendar.tsx`; `components/compose/Composer.tsx`; `pages/Review.tsx`.

### 11. The warm surfaces need stronger structural separation
**Quick win · Accounts, Settings, Agenda**

- **Element:** Cream cards on sand backgrounds with pale borders.
- **Problem:** The palette is distinctive, but adjacent warm values soften the distinction between page, card, and nested content. Buffer’s cleaner surface separation makes grouping easier to recognize.
- **Fix:** Keep the sand page background. Trial **`#FFFDF8` card surfaces**, retain **`#E2D6BF` structural borders**, and remove unnecessary nested card outlines. Use **20 px desktop / 16 px phone padding** consistently.
- **Source:** `styles.css`; `pages/Accounts.tsx`; `pages/Settings.tsx`; `pages/Agenda.tsx`.

### 12. The mobile calendar changes its model without naming it
**Quick win · Calendar, phone**

- **Element:** Week selection displaying a chronological day list.
- **Problem:** The adaptation is sensible, but “Week” describes the date range while the content behaves like a list. Its distinction from Agenda is not immediately obvious.
- **Fix:** Label the mobile view **“Week list”** or add “Posts this week” above the grouped days. Keep Agenda explicitly framed as the cross-date work queue with drafts and attention items.
- **Source:** `pages/Calendar.tsx`; `components/ViewSwitch.tsx`.

## Keep-list

- **Written partial-publication outcomes.** “Published to 2 of 3 accounts” and explicit failure counts explain reality better than the reference calendars’ network marks and colored indicators.
- **A dedicated Needs attention area with recovery context.** J-Post puts operational problems ahead of routine scheduling. Preserve that priority.
- **The restrained Ferry identity.** Fraunces headings, Work Sans, sand surfaces, and blue actions give J-Post more character than Buffer without Postiz’s heavier purple treatment. Improve separation, not replace the identity.
- **Grouped multi-network posts.** One post with destination-level results is easier to understand than treating every network copy as unrelated content.
- **Useful mobile adaptation.** Day lists, folding secondary sections, and full-width controls are better than squeezing the desktop grid onto a phone. The references provide no mobile evidence to match this.
- **Approval safeguards.** Viewed-version tracking and confirmation before approving unseen versions are valuable protections. Keep them when moving the decision controls.
- **The measured accessibility baseline.** Preserve the current contrast and target-size results while simplifying the presentation.
