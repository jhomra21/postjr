| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.2 | 7.3 | 8.8 |
| Typography | 8.5 | 7.1 | 8.7 |
| Color and contrast | 8.8 | 7.3 | 8.6 |
| Spacing and layout | 8.0 | 7.2 | 8.8 |
| Consistency | 8.7 | 6.9 | 8.9 |
| Iconography | 8.4 | 7.7 | 8.6 |
| Clarity of state and information | 8.6 | 6.7 | 8.2 |
| Mobile | 8.3 | Not visible | Not visible |
| **Overall** | **8.4** | **7.2** | **8.7** |

Scores apply only to the supplied images. Reference overall scores exclude mobile. Neither reference establishes settings quality; several Postiz images are promotional illustrations rather than complete working screens. Contrast scores for the references are visual judgments, not measured accessibility results.

**Verdict:** J-Post is substantially more coherent than the supplied Postiz references and close to Buffer. Buffer still leads in effortless hierarchy and spatial organization. J-Post’s biggest opportunity is reducing the amount of interface users must scan before reaching their actual work.

## Per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | 7.8 | Narrow cards compress time, destinations, state and post text into competing fragments. | 8.2 | Date navigation, summaries and the earlier-days fold make the route to today’s posts indirect. |
| Agenda | 8.2 | The large attention section competes with the upcoming queue; the drafts column adds another reading track. | 8.4 | Better prioritization, but the attention summary and inserted Drafts disclosure interrupt chronological scanning. |
| Composer | 8.6 | Recipients, version controls, editor and preview each introduce their own control language. | 8.3 | Wrapping recipient chips and version controls consume valuable space before writing. |
| History | 8.5 | Strong structure, but post-level and individual-publication information require deliberate parsing. | 8.5 | Expanded information produces substantial vertical reading; the next post becomes comparatively distant. |
| Accounts | 8.7 | Reconnect information is clear, but account health and routine account management could separate more decisively. | 8.5 | The reconnect state occupies several layers: status, explanation and action. |
| Settings | 8.7 | Clear and orderly, though repeated labels and explanatory copy slightly overstate simple settings. | 8.6 | The section selector hides the other destinations; some sign-in rows wrap into relatively tall blocks. |
| Review | 8.4 | Comparing versions and reaching the decision form are spatially separate tasks. | 8.0 | Version buttons, Previous/Next, viewed count and Show all versions take too much space before the post. |

Measured evidence supports the foundation: across 19 captures, checks report **zero contrast failures, horizontal overflow, essential-text truncations or detected overlaps**, and **zero undersized phone targets**. Screens use **4–7 type pairs**. The 72 ordinary truncations are mostly intentional excerpts, not 72 defects.

## Ranked problems

Ranks run across both groups. Source paths below are relative to `apps/web/src/`.

### Larger changes

**1. Calendar cards are readable individually, but weak as a scanning system.**  
**Screens/element:** Desktop calendar, card header and excerpt.  
Time, small network marks and state dots share a very narrow header; nearly every post excerpt is clipped. Users must inspect each card rather than quickly recognize its destination and outcome. The checks record 13 truncated text elements on this screen, mostly card excerpts.

**Fix:** Give the shared week-card header two stable tracks: time and state on the first row, a consistent 16px network-mark strip on the second, then two lines of post text at the existing 14/20 role. Recalculate card height and collision packing together. Preserve the narrow-card state exception and always-visible Failed word; do not squeeze labels back into the existing header.  
**Source:** `pages/Calendar.tsx`, `Event` and week-card sizing.

**2. Desktop Agenda lets the exception queue dominate the main queue.**  
**Screens/element:** Agenda, Needs attention section.  
The broad rust surface gives every contained row sustained emphasis. Grouping identical reasons helps, but the section still reads as a large competing destination rather than a concise triage area.

**Fix:** Use one rust-accented section header and neutral individual rows. Show one expanded representative per failure reason, followed by a disclosure such as “2 more posts with this problem.” Keep every reason accessible in full and retain fix-first actions. Do not create an independently scrolling failure panel.  
**Source:** `pages/Agenda.tsx`, `attentionGroups()` and attention section.

**3. Mobile review spends too much space explaining how to inspect versions.**  
**Screens/element:** Review, version navigation above the preview.  
Account/version buttons, Previous/Next, a viewed counter and Show all versions repeat the same navigation problem in several forms. The client encounters controls before enough content.

**Fix:** Use a compact two-row navigator: one 44px-high account/version selector, then Previous, “1 of 3 · viewed,” and Next on a single row. Put Show all versions in the selector’s secondary options. Keep the viewed-version safeguard.  
**Source:** `pages/Review.tsx`, versions controls around lines 323–338.

**4. Review needs a clearer route from inspection to the decision.**  
**Screens/element:** Review, previews, comments and decision form.  
The form is correctly unified, but preview height and the comment thread can put the actual decision far from the review context, especially on a phone.

**Fix:** Add “Go to decision” beside the top review status, linking to the existing form. At the form, repeat a quiet one-line scope summary such as “Decision applies to all 3 versions.” Keep comments above the form and keep both decision buttons inside it; do not introduce a second approval bar.  
**Source:** `pages/Review.tsx`, page header and `Decision`.

### Quick wins

**5. Drafts interrupts the phone Agenda’s chronological sequence.**  
**Screens/element:** Phone Agenda, Drafts disclosure between day groups.  
A secondary collection appears in the reading path between scheduled work. Users scanning dates must mentally step out of the queue and back in.

**Fix:** Move “Drafts · 6” to a disclosure control alongside the page-level controls, below the title if space requires. Open its list there, not between dates. Preserve the current page title and upcoming-post order.  
**Source:** `pages/Agenda.tsx`, `phoneDrafts()` and the `index() === 0` insertion.

**6. Account recovery repeats the instruction instead of distinguishing state from action.**  
**Screens/element:** Phone Accounts, disconnected account row.  
The status pill says “Reconnect,” while the button says “Reconnect account.” One looks like another action, although it represents a state.

**Fix:** Change the pill to “Disconnected” or “Needs connection.” Keep “Reconnect account” as the single action and the consequence directly above it. This also makes the state understandable when scanning without reading the explanation.  
**Source:** `pages/Accounts.tsx`, broken-account badge and reconnect block.

**7. The selected-recipient add control becomes too cryptic.**  
**Screens/element:** Composer, dashed plus after recipient chips.  
Once recipients exist, “Account or group” disappears. A small plus after several removable chips can mean another attachment or another version, particularly on touch where its tooltip is unavailable.

**Fix:** Keep a short visible label, “Add account,” with the plus. Preserve 44px touch height, wrapping chips and the six-chip threshold. The picker can still offer groups.  
**Source:** `components/AccountPicker.tsx`, final `PopoverTrigger`.

**8. Calendar overflow reveals more items, but still clips the item users came to inspect.**  
**Screens/element:** Desktop calendar, open “+N” list.  
The popover is a useful escape from cramped cards, yet its long post is clamped again. Users expend an extra interaction without necessarily learning which post it is.

**Fix:** Keep a three-line collapsed excerpt, but provide an explicit “Show full text” expansion within that popover. Use approximately 360–400px content width where space permits, with a viewport-bounded height. Retain account marks and state words.  
**Source:** `pages/Calendar.tsx`, `More`, particularly the `line-clamp-3` excerpt.

**9. The global sidebar carries too many secondary messages.**  
**Screens/element:** All desktop app screens, connected accounts, Next departure and reconnect notice.  
These are individually useful, but together make the shell compete with page content. The departure excerpt is also clipped on every captured desktop app page.

**Fix:** Keep the reconnect warning prominent. Reduce Next departure to a linked time plus one excerpt line, with full details available on activation. Change “Next departure” to “Next scheduled post” for immediate comprehension. Keep account disclosure collapsed by default when the list is long.  
**Source:** `components/Sidebar.tsx`, `Channels` and `Departures`.

## Keep-list

- **Explicit operational states.** J-Post explains failures and offers a concrete fix more clearly than the supplied references. Do not replace this with colored borders and unlabeled dots.
- **Visible destinations.** Small network logos distinguish accounts better than Postiz’s repeated profile photographs.
- **The restrained palette.** Sand, sea blue and targeted rust create a calmer working environment than Postiz’s competing purple, pink and blue accents.
- **The typographic identity.** Fraunces headings give J-Post character without sacrificing the practical Work Sans interface.
- **The mobile adaptation.** Real list layouts, wrapping recipients and 44px controls are stronger evidence than either competitor’s desktop-only references.
- **Deliberate scheduling.** “Choose a time” is safer than silently filling a send time.
- **The unified client decision form.** Name, comment and both decisions belong together. Keep this even while shortening the route to it.
- **Shared row anatomy.** Agenda and History feel like the same product. Improve their common components rather than redesigning each page separately.

Read-only review completed. No files changed or application commands run.
