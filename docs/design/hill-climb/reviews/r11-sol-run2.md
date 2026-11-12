| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.0 | 7.4 | 8.8 |
| Typography | 8.1 | 7.2 | 8.5 |
| Color and contrast | 8.6 | 7.5 | 8.7 |
| Spacing and layout | 7.9 | 7.3 | 8.7 |
| Consistency | 8.6 | 7.6 | 8.6 |
| Iconography | 8.0 | 7.7 | 8.5 |
| Clarity of state and information | 8.6 | 7.1 | 8.0 |
| Mobile | 7.8 | Not visible | Not visible |
| **Overall** | **8.2** | **7.4** | **8.5** |

Scores judge the supplied images, not unseen functionality. Overall scores are the rounded mean of observable categories. Postiz’s captures span different-looking interfaces; Buffer’s are more curated and sometimes cropped. Neither reference supports a mobile score or a settings assessment.

Both contact sheets, detailed J-Post captures, and all 16 reference PNGs were inspected. The measured checks report **zero** contrast failures, horizontal overflow, phone targets below 44×44, or essential-text truncation. The 67 general truncation detections include repeated captures and legitimate post excerpts, not 67 defects.

## J-Post per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| calendar-week | 7.8 | Network identity disappears from cards; small excerpts and overflow links require investigation. | 7.9 | Header consumes substantial space; earlier failures sit behind a generic folded-days control. |
| agenda | 8.6 | Several competing scan paths: time, post, avatars, status, account disclosure, actions. | 8.0 | Tall row anatomy and repeated account signals reduce how much schedule fits onscreen. |
| composer | 8.3 | Large blank editor area and prominent preview make the writing surface feel underused. | 7.8 | “Drafts” becomes the first heading; the current task and draft state lose their desktop labels. |
| history | 8.4 | Publication details and actions spread across a wide reading area. | 8.1 | Repeated metadata and status treatment make a straightforward receipt list feel long. |
| accounts | 8.3 | Long group names and editable membership controls compete with account health. | 7.8 | Wrapped identities and reconnect controls are necessary, but groups and additional connections extend the page considerably. |
| settings | 8.3 | “Sign-in methods” partly duplicates Security; the account overview could be more compact. | 8.1 | The section dropdown conceals the available destinations, especially Publishing. |
| review | 8.6 | Strong presentation, but image-heavy versions dominate comparison. | 7.9 | Large media pushes subsequent versions down; the persistent decision bar competes with the content being reviewed. |

## Ranked problems

Ranks apply across both groups.

### Larger changes

**1. Calendar cards hide where a post is going.**  
**Screens/element:** Desktop calendar-week, event cards.  
At 1440px, the week cards show time, state and excerpt but no visible account stack. Users must inspect a tooltip or open the post to distinguish destinations. That is core scheduling information, not optional metadata.  
**Fix:** Give every card a compact destination row with up to two **16px network marks**, followed by `+N`. Keep handles in the detail view. Reserve this row explicitly rather than hiding it below `2xl`.  
**Source:** `apps/web/src/pages/Calendar.tsx`, `Event`, the `sr-only … 2xl:not-sr-only` account stack.

**2. Phone schedule rows spend too much space repeating account information.**  
**Screens/element:** Agenda and history, post rows.  
A row can contain a handle, avatar stack, state badge and “3 accounts” disclosure. These are individually useful, but together create several competing reading levels. The schedule becomes a sequence of mini forms rather than a scannable list.  
**Fix:** Use three stable lines: **time + state + menu**, **post excerpt**, **destination**. For one account, show avatar and handle once. For multiple accounts, combine stack and disclosure into one `3 accounts ▾` control. Keep 44px hit areas without giving every metadata item its own visual row.  
**Source:** `components/PublicationItem.tsx`, `PostEntry` and `AccountsToggle`; `pages/Agenda.tsx`; row layout in `styles.css`.

**3. Mobile review makes media inspection and version navigation compete.**  
**Screens/element:** Review, large preview image and bottom decision bar.  
The first image occupies most of the opening viewport while the next version and discussion remain below it. “Next version” helps, but the reviewer still lacks a compact overview of the three destinations.  
**Fix:** Add a **44px-high version selector** above the preview, with network names and viewed indicators. Initially contain media within **320px height**, preserving the whole image with `object-fit: contain`; provide “Expand image.” Keep the decision bar and viewed count.  
**Source:** `pages/Review.tsx`; `components/previews/PreviewMedia.tsx`.

**4. Long group names overwhelm the account-management hierarchy.**  
**Screens/element:** Accounts, group cards.  
The long seeded group name wraps prominently while membership, “Show in composer,” edit and delete controls all remain exposed. A secondary organizing feature acquires more visual weight than connected-account health.  
**Fix:** Default to compact group summaries: **15px/21px name, member count, avatar stack and one menu**. Put membership editing and the composer switch behind “Manage group.” Allow names to wrap fully in the expanded state.  
**Source:** `pages/Accounts.tsx`, `GroupCard`.

### Quick wins

**5. Earlier failures are too easy to overlook on the phone calendar.**  
**Screens/element:** calendar-week, “Earlier this week · 2 days.”  
The folded control describes chronology but not urgency. A red dot in the day strip is weaker than the explicit failure language elsewhere.  
**Fix:** Append **“1 failed”** in rust text to the folded control when it contains a failure. Opening it should reveal the relevant day. Do not unfold all historical posts by default.  
**Source:** `pages/Calendar.tsx`, `DayList`.

**6. The phone composer loses its task heading.**  
**Screens/element:** Composer, top area.  
Desktop says “New post” and “Draft.” Phone begins with “Drafts 6,” which labels a collection rather than the post currently being edited. This weakens orientation, particularly when opening an existing post.  
**Fix:** Restore a compact **“New post” / “Edit post” heading at 24px/30px**, with the current state alongside it. Move “Drafts 6” to a trailing button on that row.  
**Source:** `pages/Compose.tsx`, heading guarded by `!narrow()`; `components/DraftsRail.tsx`.

**7. Calendar excerpts are doing primary work at metadata size.**  
**Screens/element:** Desktop calendar-week, post text.  
The same 13px/18px treatment serves times, badges and the content used to recognize a post. Passing contrast does not establish a useful hierarchy.  
**Fix:** Set event excerpts to **14px/20px, weight 500**. Keep times at 12–13px and state labels compact. Recheck stacking with the larger excerpt rather than shrinking text to preserve the current card height.  
**Source:** `pages/Calendar.tsx`, week-card title; typography utilities in `styles.css`.

**8. Collapsed composer previews do not clearly advertise expansion.**  
**Screens/element:** Desktop composer, the account rows beneath the expanded preview.  
The bordered handle rows look more like labels than interactive preview disclosures. “Compare all” is clear, but opening one additional version is less obvious.  
**Fix:** Add a **16px chevron** at each row’s trailing edge and rotate it when expanded. Preserve the current compact layout and account identity.  
**Source:** `components/previews/PreviewColumn.tsx`, `row`.

**9. The calendar overflow popover loses its day context.**  
**Screens/element:** calendar-more-open, floating post list.  
The list opens over neighboring days and begins directly with a time. Once the eye moves into it, the originating date is no longer explicit.  
**Fix:** Add a visible header such as **“Wednesday, Mar 12 · 2 posts”**, 14px/20px semibold, with a divider and **12px padding**. Retain the existing times, states and account details.  
**Source:** `pages/Calendar.tsx`, `MoreOnDay`.

**10. The phone attention summary omits the affected account identity.**  
**Screens/element:** Agenda, collapsed “Needs attention” card.  
The failure reason names Instagram, but the desktop’s explicit account line disappears. With several accounts on one network, users cannot immediately tell which destination needs repair.  
**Fix:** Show a compact **network mark + handle** between the excerpt and error reason. Keep the reason fully readable and the existing “Fix image” action.  
**Source:** `pages/Agenda.tsx`, `narrow() && !allIssues()` summary.

## Keep-list

- **More explicit operational states than the reference captures.** Scheduled, publishing, published, failed and needs approval are named, not conveyed only through color.
- **Better visible failure recovery.** The attention panel explains the image problem and offers “Fix image” beside it.
- **A quieter workspace than Postiz.** Fewer persistent tools and panels compete with the schedule.
- **A more distinctive identity than Buffer’s shown UI.** Fraunces headings, navy text, warm surfaces and restrained blue feel coherent. Preserve that identity.
- **Useful timezone visibility.** “Times in UTC” and the composer’s scheduled time reduce ambiguity.
- **Good progressive disclosure.** One expanded preview, optional comparison, folded drafts and account details keep complexity available without exposing everything.
- **A strong mobile foundation.** The phone calendar becomes a readable day list instead of a squeezed seven-column grid. The measured target sizes and lack of horizontal overflow should remain release gates.
- **Review safeguards.** Viewed-version counts, “Next version,” and explicit approval scope are worth preserving.

Read-only review completed. No files were changed and no modifying commands were run.
