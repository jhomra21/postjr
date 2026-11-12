| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.3 | 7.3 | 8.7 |
| Typography | 8.5 | 7.2 | 8.5 |
| Color and contrast | 8.8 | 7.1 | 8.4 |
| Spacing and layout | 8.1 | 7.2 | 8.6 |
| Consistency | 8.7 | 7.0 | 8.6 |
| Iconography | 7.9 | 7.8 | 8.7 |
| State and information clarity | 8.6 | 6.9 | 8.0 |
| Mobile | 8.2 | Not shown | Not shown |
| **Overall** | **8.4** | **7.2** | **8.5** |

Scores describe the supplied images, not unseen functionality. Reference scores exclude mobile. Neither reference shows settings; their failure-recovery coverage is also limited. Postiz’s images show multiple interface generations, which lowers consistency. Marketing backgrounds and framing are excluded from the assessment.

J-Post is close to Buffer in overall finish. Buffer presents controls and media more confidently; J-Post explains operational problems better.

## Per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | 7.8 | Narrow cards compress time, destination marks, state and excerpt into a crowded miniature. | 8.2 | Useful list adaptation, but the day strip, folds and day cards create several layers before the posts. |
| Agenda | 8.7 | Drafts compete with the scheduled queue more than their secondary role warrants. | 8.3 | Rows are readable, but persistent menus and footer controls make a short queue feel long. |
| Composer | 8.4 | Recipient chips, copy controls, counters and preview controls compete around a relatively quiet editor. | 8.2 | The two-row send bar consumes substantial height; destination identity relies heavily on miniature marks. |
| History | 8.4 | Successful outcomes and manual-deletion guidance receive too similar a reading weight. | 7.9 | Repeated operational guidance makes completed work disproportionately tall. |
| Accounts | 8.5 | Connection trouble is clear, but account identity and secondary metadata need cleaner separation. | 8.1 | Separate scheduled-count rows inflate otherwise routine account entries. |
| Settings | 8.8 | Very clear, though the narrow body and far-right header controls weaken alignment with other pages. | 8.6 | The section selector works, but hides the available settings categories until opened. |
| Review | 8.5 | Strong side-by-side comparison; the name field and decision controls make a visually busy decision strip. | 8.3 | Version buttons, “Show all versions,” collapsed previews and the next-version action duplicate navigation. |

**Measured evidence:** Across 19 captures, the checks report zero contrast failures, horizontal overflow, overlaps or essential-text truncations, and zero undersized measured phone targets. Type-pair counts stay between four and seven. The 72 general truncation detections include repeated captures and intentional excerpts, not 72 distinct defects.

## Ranked problems

Ranks reflect user impact. **Larger changes** alter shared anatomy or information organization; **quick wins** are localized refinements. Paths below are relative to `apps/web/src/`.

### Larger changes

**1. Calendar cards sacrifice post recognition to miniature metadata.**  
**Screen/element:** Desktop calendar, week-card header and excerpt.  
The time, overlapping account pictures, tiny network badges and state dot occupy nearly the whole header. Attached thumbnails further reduce excerpt width. Several quite different posts become similar three-line fragments. This slows finding a particular post.

**Fix:** Preserve the narrow-card state exception, but simplify the card anatomy: time and state at opposite ends of the first line, destination marks on a second line, excerpt across the available width. At card widths below 170px, move media below the excerpt rather than reserving a side column. Keep excerpt type at 14/20 and account marks at least 24px with recognizable network glyphs.  
**Source:** `pages/Calendar.tsx`, week-card branch around lines 403–415; `components/Account.tsx`.

**2. Phone recipients are countable but not readily identifiable.**  
**Screen/element:** Composer’s closed “To” control; shared account stacks in post rows.  
The compact composer shows overlapping pictures plus “3 accounts.” The small network badges carry most of the destination information. That is weak reassurance immediately before sending, especially when the same person uses the same picture on several networks.

**Fix:** Keep one recipient control, but show wrapping avatar-and-handle chips through six recipients on phones too. Retain the network badge on each chip. For dense list stacks, remove the 6px overlap where it compromises badge recognition. Do not add a duplicate network-summary line.  
**Source:** `components/AccountPicker.tsx`, `compact()`; `components/Account.tsx`, `AccountStack`.

**3. History lets deletion administration dominate completed work.**  
**Screen/element:** History’s expanded account lines and manual-deletion instructions.  
A successful publication can retain substantial guidance about deleting it elsewhere. Repeated explanations make a receipt-like page read like unfinished work, particularly on phones.

**Fix:** Keep failures and unconfirmed publications expanded. Fold successful copies behind the existing account disclosure even when manual deletion is available. Put “Delete on [network]” and “Mark as deleted” inside the relevant account’s expanded details. Explain the limitation once per expanded group, not as persistent prose for every successful copy.  
**Source:** `components/PublicationItem.tsx`, `isSettled()`, `MarkDeleted`, `PostBlock`.

**4. Routine phone account rows spend a full line on one count.**  
**Screen/element:** Accounts, “N scheduled” links.  
Healthy accounts gain a separate 44px-high scheduled-count row. It is touch-safe, but too much vertical space goes to one secondary fact. The person must scroll farther to compare account health.

**Fix:** Put the network, health and scheduled count in one wrapping metadata region below the handle. Give the count a 44px target inside that region rather than a dedicated full-width row. Keep reconnect explanations and their full-width action separate.  
**Source:** `pages/Accounts.tsx`, `Row()` and the `basis-full pl-9` scheduled-link wrapper.

**5. Review navigation asks the client to understand several overlapping mechanisms.**  
**Screen/element:** Phone review, version controls and decision bar.  
Network buttons, “Show all versions,” collapsible previews and “Next version” all manage the same collection. The viewing safeguard is valuable; the navigation surrounding it is unnecessarily complicated.

**Fix:** Use the existing network buttons as the sole version selector, followed by one preview. Keep “1 of 3 viewed” and the next-unread action in the decision bar. Move “Show all versions” into a secondary menu. Preserve the explicit “Approve all 3” scope and unread-version safeguard.  
**Source:** `pages/Review.tsx`, mobile version controls and `createFeedback()`.

### Quick wins

**6. Composer preview copy still says “Tightest limit.”**  
**Screen/element:** Composer, preview eyebrow.  
“Tightest limit · X” describes the implementation’s selection rule rather than what the person needs to know. It also conflicts with the project’s plain-language copy direction.

**Fix:** Replace it with **“X has the least room left”**, or show **“X limit · 150 left”** when the count is useful. Do not repeat the count in multiple preview locations.  
**Source:** `components/previews/PreviewColumn.tsx`, `entries()`.

**7. Drafts receive too much permanent desktop emphasis.**  
**Screen/element:** Agenda, right-hand drafts rail.  
Several draft excerpts form a second reading column beside time-sensitive scheduled work. They attract attention without indicating a comparable urgency.

**Fix:** Keep the rail, but initially show three drafts, then a text control, **“View all 6 drafts.”** Use the existing post type role, not smaller text. Preserve access to selection and draft actions.  
**Source:** `pages/Agenda.tsx`, `Drafts()`; `components/DraftsRail.tsx`.

**8. The phone send bar presents “choose a time” twice.**  
**Screen/element:** Composer, fixed send controls.  
The time control and disabled primary action communicate closely related missing-time information across two rows. Together they take roughly a hundred pixels of the writing viewport.

**Fix:** Keep the chosen time visible when one exists. Before selection, let the time control say **“Choose a time”** and label the disabled primary action **“Schedule.”** Keep a concise explanation associated with that disabled action. Preserve the no-default-time rule and 44px targets.  
**Source:** `components/compose/Composer.tsx`, phone send bar; `components/PublishButton.tsx`.

**9. Shared desktop row actions occupy destination space when revealed.**  
**Screen/element:** Agenda/history, hovered or focused action menus.  
The shared anatomy deliberately places the action cluster over the accounts track. Even without geometric overlap failures, replacing identity with controls makes the row change meaning as the pointer moves over it.

**Fix:** Reserve a stable 32–36px desktop action track, with an 8px gap after the state. Keep destinations visible while the menu is revealed. Apply this once in the shared row anatomy.  
**Source:** `styles.css`, desktop `[data-part="actions"]`; `components/PublicationItem.tsx`, `PostEntry`.

**10. The not-connected list can cut off a network’s name.**  
**Screen/element:** Accounts, phone “Not connected” rows.  
The measured example is “Test network,” so this is a low-priority stress-case issue, not evidence that a real provider name currently fails. Nevertheless, a connection choice should not lose its identifying label.

**Fix:** Remove `truncate`; allow the provider label to wrap. Keep the connection button fixed-width and let row height grow beyond its 72px minimum.  
**Source:** `pages/Accounts.tsx`, `data-testid="unconnected"` label.

## Keep-list

- **Better failure recovery than the references demonstrate.** Full reasons and fix-first actions are much more useful than an isolated error badge.
- **More explicit operational states.** Publishing, scheduled, failed and approval-related states have meaningful wording and restrained treatment.
- **A distinctive, coherent identity.** Fraunces, Work Sans, sand and sea blue feel like one product. Do not replace them with Buffer’s visual language.
- **Strong measured accessibility fundamentals.** Preserve the contrast, target sizes, protected essential text and controlled type scale.
- **Real phone adaptation.** Calendar becomes a readable list rather than a shrunken desktop grid. Neither reference provides comparable mobile evidence.
- **Clear account disambiguation.** Handles, network badges and the missing-picture fallback are valuable, even where their layout needs refinement.
- **Safer scheduling and review.** No assumed send time, explicit approval scope and unread-version safeguards are worth keeping.
- **Less visual distraction than Postiz.** J-Post’s restrained surfaces leave more attention for the work. The next improvement should clarify information, not add decoration.
