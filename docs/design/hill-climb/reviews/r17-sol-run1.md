| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.3 | 7.2 | 8.8 |
| Typography | 8.5 | 7.4 | 8.6 |
| Color and contrast | 8.8 | 7.3 | 8.5 |
| Spacing and layout | 8.0 | 7.3 | 8.7 |
| Consistency | 8.2 | 7.0 | 8.7 |
| Iconography | 7.5 | 7.8 | 8.5 |
| Clarity of state and information | 8.6 | 6.8 | 7.7 |
| Mobile | 8.3 | Not shown | Not shown |
| **Overall** | **8.3** | **7.3** | **8.5** |

Scores judge only the supplied images, not unshown behavior. Reference overall scores exclude mobile. Neither reference establishes settings quality or comprehensive failure handling; Postiz’s captures also show different interface generations.

J-Post is close to Buffer’s visual quality and communicates operational problems better. Its biggest remaining weaknesses are inconsistent account summaries, a fragmented desktop composer, and misleading media cropping on the review page.

## Per-screen scores

| J-Post screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | 7.9 | Overlapping network marks and clipped overflow labels weaken an otherwise readable week. | 8.0 | Avatar stacks crowd the time/state header and differ from the other lists. |
| Agenda | 8.8 | Long, relatively shallow rows leave considerable space between post content and recipients. | 8.7 | Multi-account rows conceal every handle; the attention card repeats information. |
| Composer | 7.7 | Canvas assets, bottom editor and right previews form three separated working areas. | 8.3 | Recipient controls occupy substantial space; delivery information competes with the fixed send bar. |
| History | 8.5 | The account summary sidebar competes with the records rather than helping read them. | 8.5 | Multi-account posts lose account identity; successful rows have slightly excessive vertical separation. |
| Accounts | 8.6 | Strong list, but compact group membership falls back to tiny overlapping avatars. | 8.6 | Network, display name, activity and schedule counts accumulate into dense metadata blocks. |
| Settings | 8.7 | Clean hierarchy, although some profile information feels undersized within the wide cards. | 8.4 | The Password action wraps onto a separate line while the Passkeys action stays inline. |
| Review | 8.3 | The image is cropped by the review layout; the decision column sits unnecessarily far from the post. | 8.2 | The decision requires scrolling, and network appearance controls become icon-only. |

**Measured evidence:** [checks.json](/C:/Users/jhonr/Documents/j-post/docs/design/hill-climb/round-17/checks.json) reports zero contrast failures, horizontal overflow, undersized phone targets, essential-text truncations and detected overlaps across 19 captures. Type pairs stay between four and six. The 64 general truncation detections include legitimate post excerpts; they are not 64 defects. The issues below concern comprehension and composition that those checks do not establish.

## Ranked problems

Ranks run across both groups.

### Larger changes

**1. Review media is cropped by the interface, not just by the network.**  
**Screen/element:** Review, main post image.  
The desktop image becomes a shallow panoramic crop, while the phone shows a different crop. A client could approve without seeing an important part of the artwork. “View full image” helps, but should not be necessary to inspect the deliverable.

**Fix:** Preserve the network preview’s aspect ratio without applying an additional crop. Where height must be capped, scale the whole image down using `object-contain`, centered in the frame. Keep the full-image link. Do not let the 200px inspection cap silently change composition.  
**Source:** [PreviewMedia.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/previews/PreviewMedia.tsx), `frameStyle`, `MAX_REM.inspect` and `Tile`.

**3. The desktop composer makes users connect three distant areas.**  
**Screen/element:** Composer, canvas assets, editor dock and preview column.  
The images sit near the top, writing happens near the bottom, and the result appears at the far right. The large dotted middle separates related work. Buffer’s composer provides a more immediate account → content → scheduling sequence.

**Fix:** Keep the single canvas model, but give the working editor a stable 600–680px width and the preview approximately 320px, separated by 24px. Position the active canvas material directly above the editor instead of leaving an expansive empty center. Keep previews aligned with the editor’s top edge and the send bar attached to its bottom. Do not introduce another composer mode.  
**Source:** [Compose.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Compose.tsx), [Stage.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/canvas/Stage.tsx).

### Quick wins

**2. Calendar account summaries still use overlapping marks and miniature faces.**  
**Screens/element:** Desktop calendar, phone calendar, calendar overflow popover.  
The phone calendar uses overlapping photos with small network badges. Desktop network marks also overlap. The overflow popover adds an avatar stack and a separate comma-separated handle list. These are three representations of the same recipient set, and the least legible ones appear in the tightest spaces.

**Fix:** Use one shared summary: separate 20px network marks, 4px gaps, then one handle and one `+N` where space allows. In the overflow popover, wrap complete handles rather than adding a second representation underneath. Replace compact group stacks in Accounts with the same treatment.  
**Source:** [Account.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Account.tsx), `AccountStack`; [Calendar.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx), `Event` and overflow rows.

**4. Multi-account phone rows hide all handles.**  
**Screens/element:** Agenda and History, recipient footer.  
A set of network logos tells users which services receive the post, but not which accounts. That becomes ambiguous as soon as someone connects two accounts on one network. Single-account rows retain the handle, so the information disappears precisely when the set becomes more complex.

**Fix:** Retain the first complete handle plus `+N` on phones. Let the footer grow when necessary; never truncate or split the handle mid-word. Preserve the expandable per-account details.  
**Source:** [Account.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Account.tsx), `AccountSet`, especially `max-md:hidden`.

**5. Calendar overflow controls cut off their identifying information.**  
**Screen/element:** Desktop calendar, `+1 · 09:00 Masto…` and `+1 · 11:30 Threa…`.  
These controls expose a time and half a network name but not enough post content to identify what is hidden. The ellipsis makes a small control look more informative than it actually is.

**Fix:** Use a complete compact label such as `+1 more · 09:00`, retaining `· 1 failed` whenever relevant. Put full recipient and post information inside the popover. Never spend the remaining few characters on a partial network name.  
**Source:** [Calendar.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx), overflow lane’s `what()` and trigger.

**6. The review heading promises publication too confidently.**  
**Screen/element:** Review, “Goes out Thu Mar 13, 13:00 UTC” beside “Awaiting approval.”  
The state says approval is pending, but the sentence reads as a definite send commitment. A client needs to understand whether approval is a prerequisite.

**Fix:** Say `Scheduled for Thu Mar 13, 13:00 UTC, pending approval.` Keep the approval state badge.  
**Source:** [Review.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx), `meta()`.

**7. The phone attention card spends space repeating its state.**  
**Screen/element:** Agenda, Needs attention card.  
“Needs attention 2,” the account’s “Failed,” the rejection reason and “View all 2 issues” repeat the same alert structure. It is clear, but unnecessarily dense before today’s queue.

**Fix:** Keep the section heading/count, account identity, post excerpt, complete reason and Fix image action. Remove the repeated inline “Failed” word inside this explicitly failed-content section. Put `View both issues` in the heading row or footer as a secondary link.  
**Source:** [Agenda.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Agenda.tsx), attention section.

**8. Settings actions wrap inconsistently on phones.**  
**Screen/element:** Settings, Password and Passkeys rows.  
Password shows its value on one line and Change password alone beneath it. Passkeys keeps its value and action together. This creates an avoidable height difference between equivalent settings.

**Fix:** Give compact rows with actions a consistent phone layout: label above, then value left and action right on the next line. Use an 8px vertical gap and retain 44px action height. Fix the shared row rather than this one page.  
**Source:** [SettingsCard.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/SettingsCard.tsx), `SettingRow`.

**9. Review appearance controls lose their labels on phones.**  
**Screen/element:** Review, X/Bluesky/Instagram selector.  
Desktop explicitly names the networks. Phone reduces the same control to three logos, below a sentence that wraps across two lines. This is an external client’s page, where product familiarity is lowest.

**Fix:** Keep text labels on phones. All three controls can wrap into a second line if necessary, with a minimum height of 44px. Shorten the explanation to `Same post · preview by network`.  
**Source:** [Review.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx), Preview appearance selector.

**10. The desktop review has an oversized gap between content and decision.**  
**Screen/element:** Review, two-column layout.  
The post ends around x720 while Comments begins around x904. That gap weakens the relationship between the thing being approved and the approval form.

**Fix:** Constrain the single-version layout to approximately 972px: 560px preview, 32px gap, 380px decision column. Keep the whole assembly centered. Preserve the wider layout for multiple genuinely different versions.  
**Source:** [Review.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx), `COLUMNS` and the outer review grid.

## Keep-list

- **Explicit operational states.** Publishing is unmistakably active, Failed remains readable, and review states are distinct. The reference images do not communicate this range as clearly.
- **Actionable failures.** Complete rejection reasons and Fix image before Retry are stronger than anything demonstrated in the reference captures.
- **Real post text in the calendar.** J-Post helps identify the actual message; Postiz’s older calendar often shows little beyond time and account.
- **Readable phone layouts.** Agenda, History and Accounts genuinely reflow rather than squeezing desktop columns. Preserve the unobstructed top-bar New post action.
- **The Ferry identity.** Fraunces headings, Work Sans, sand surfaces and restrained sea blue feel coherent and recognizable without competing with the work.
- **One review decision form.** Name, comment and decision belong together, with clear comment requirements and approval scope.
- **Scheduling context.** Visible times, timezone information and recurring-post labels reduce uncertainty.
- **The accessibility baseline.** Preserve the measured contrast, target sizes, limited type scale and absence of horizontal overflow while refining density.
