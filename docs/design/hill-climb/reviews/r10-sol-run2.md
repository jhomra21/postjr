| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.1 | 7.8 | 8.9 |
| Typography | 8.3 | 7.5 | 8.7 |
| Color and contrast | 8.7 | 7.5 | 8.8 |
| Spacing and layout | 8.0 | 7.6 | 8.9 |
| Consistency | 8.8 | 7.9 | 8.8 |
| Iconography | 8.3 | 8.0 | 8.6 |
| Clarity of state and information | 8.6 | 7.6 | 8.2 |
| Mobile | 8.0 | Not visible | Not visible |
| **Overall** | **8.4** | **7.7** | **8.7** |

Overall scores are equal-weight category averages, excluding categories not visible. These are screenshot assessments, not interaction or accessibility certifications.

I inspected both contact sheets, individual desktop and phone captures, open states, and all 16 reference PNGs. Postiz’s dark, purple-accented interface is denser and more visually competitive. Buffer’s light interface has the strongest grouping and composition. Neither reference establishes mobile quality or settings quality; their screenshots also provide limited evidence of failure recovery.

J-Post already looks coherent and distinctive. Its main weakness is **how it allocates space and reveals information**, not its color palette.

## Per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | 7.8 | Narrow cards and overflow lanes hide useful content despite a relatively sparse week. | 7.9 | Date navigation, filters, view selection, and summary compete before the schedule. |
| Agenda | 8.5 | The attention panel has more visual weight than the upcoming schedule. | 7.7 | Attention summary and Drafts push Today halfway down the first screen. |
| Composer | 8.2 | Destination chips, preview rows, and delivery details conceal too much behind small controls. | 8.1 | All previews start folded while scheduling is immediately available. |
| History | 8.8 | Successful and failed deliveries share a fairly uniform row treatment, slowing exception scanning. | 8.6 | Stacked metadata consumes space, although failure explanations and recovery actions are strong. |
| Accounts | 8.3 | Identity, scheduled counts, and management actions could have clearer column ownership. | 7.6 | Scheduled counts squeeze identities, producing truncation and awkward handle wrapping. |
| Settings | 8.5 | The label/control arrangement gives simple read-only values more space than they need. | 8.1 | Stacked label/value rows make ordinary account details unnecessarily tall. |
| Review | 8.6 | Version previews dominate; feedback and the decision area feel like a separate task below them. | 8.3 | “Next version” is useful, but the route to eventual approval is not explained. |

**Measured evidence:** `checks.json` reports zero contrast failures, horizontal overflow, undersized phone targets, and truncated essential elements across 19 captures. It reports **72 truncated-text instances**, including repeated elements across captures. Desktop calendar has 11; phone Agenda has 12. These are not all defects, but the account-identity examples deserve attention. The essential-text result depends on which elements the implementation marks essential.

## Ranked problems

Rank numbers apply across both groups.

### Larger changes

**1. Account identity loses the space contest on phone**  
**Screens / element:** Accounts, account rows.

The Instagram identity becomes `jordan.make…`; Bluesky and Mastodon identities wrap into fragmented lines while “7 scheduled” keeps its own uninterrupted horizontal space. Identifying the destination matters more than seeing its count on the same line. A desktop tooltip does not solve this on touch.

**Fix:** Below 768px, use a two-row arrangement: avatar, full identity, and 44px action button above; scheduled-count link below, aligned with the identity. Let handles wrap naturally without clipping. Keep the network label separate from the handle rather than appending it to a cramped line.

**Source:** `apps/web/src/pages/Accounts.tsx`, account row around lines 81–110; `components/Account.tsx`.

---

**2. The desktop calendar compresses posts before it needs to**  
**Screens / element:** Calendar-week, event cards and `+N` lanes.

Short excerpts, avatar stacks, times, and status pills compete within narrow columns. The open overflow list is considerably easier to read than the calendar itself. Users must open posts or overflow lists just to distinguish scheduled content.

**Fix:** Add a comfortable-density option using approximately **80px/hour**, with vertical scrolling rather than fitting the entire range. Preserve two content lines and a complete status label. For collisions that remain, use an explicit **“2 posts · 09:55–11:30”** summary instead of a subordinate-looking `+1` link. Retain the readable overflow list.

**Source:** `pages/Calendar.tsx`, `ROW_MIN`/`ROW_MAX`, `stackBlocks`, event rendering, and overflow lane.

---

**3. Phone Agenda spends too much of its first screen before reaching today’s work**  
**Screens / element:** Agenda, attention summary and Drafts placement.

The attention card repeats the issue count, shows a clipped post excerpt, explains one failure, then asks users to review both issues. Drafts follows before Today. Urgency is justified, but the current arrangement makes the schedule secondary.

**Fix:** Default to a compact attention block: **“2 Instagram deliveries failed”**, the shared reason where applicable, and one 44px **“Fix issues”** action. Target **112–128px** for this seeded case. Move the collapsed Drafts control beside the schedule heading or after Today. Keep full account-specific explanations in the expanded issue list.

**Source:** `pages/Agenda.tsx`, attention summary and phone `draftsCard(true)` placement.

---

**5. Phone composer hides every visual preview before the publishing decision**  
**Screens / element:** Composer, “Preview 4 versions” disclosure.

The schedule action is prominent and persistent; checking how the post will look requires another discovery step. The desktop arrangement at least exposes one preview.

**Fix:** Keep the writing-first layout, but show a compact preview summary containing the first image thumbnail, account/network, and **“4 versions · all fit”**. Expand to the actual previews on tap. Continue surfacing failing versions automatically. Do not force four full cards into the editor.

**Source:** `components/compose/Composer.tsx`, phone preview disclosure around lines 398–425; `components/previews/PreviewColumn.tsx`.

### Quick wins

**4. Hidden destination chips lack a complete visible selection summary**  
**Screens / element:** Desktop composer, “To” row.

Two handles followed by `+2` do not immediately establish all publishing destinations. The picker explains the selection well, but only after opening it.

**Fix:** Add a persistent **“4 accounts selected”** summary. Keep compact avatars or chips, but make that summary the single obvious picker trigger. In the group section, replace a clipped comma-separated handle list with **“X, Bluesky, Threads”**; individual rows already supply exact identities.

**Source:** `components/AccountPicker.tsx`, `CHIPS_SHOWN`, `full()`, group secondary text.

---

**6. Phone calendar gives secondary controls too much header space**  
**Screens / element:** Calendar-week, date navigation and toolbar.

Arrows, date range, view menu, filter, and wrapped facts compete in the same small area. This makes orienting to the week harder than it should be.

**Fix:** Use two deliberate rows: **date range + previous/next** above; **View + Filter** below. Keep summary facts together beneath them. Maintain 44px controls and an 8px gap rather than shrinking targets.

**Source:** `pages/Calendar.tsx`, header around lines 789–801; `components/ViewSwitch.tsx`.

---

**7. Collapsed desktop previews do not look sufficiently expandable**  
**Screens / element:** Composer, secondary account-preview rows.

The closed rows look like account labels, not controls for inspecting another network version. “Compare all” helps, but does not clarify each row.

**Fix:** Add a trailing chevron and a visible fit indicator where available. Use the same expanded-chevron convention already present in Review. Keep row height at **36px desktop / 44px touch**.

**Source:** `components/previews/PreviewColumn.tsx`, `row()` around lines 95–110.

---

**8. Delivery metadata mixes unrelated concepts and uses cryptic shorthand**  
**Screens / element:** Composer, `Times in UTC · X ≈ 2¢`.

Timezone and a network-specific charge share one disclosure label. “Tightest” also asks users to interpret an internal constraint concept.

**Fix:** Show **“Timezone: UTC”** beside the date control. Put **“Estimated X cost: 2¢”** in delivery details. Replace **“Tightest: X · 150 left”** with **“X limit: 150 characters left.”** Preserve access to other network limits.

**Source:** `components/compose/Composer.tsx`, limit summary around line 321 and delivery summary around line 354.

---

**9. Phone Review does not explain why approval is absent**  
**Screens / element:** Review, fixed decision bar.

“1 of 3 viewed” and “Next version” are good safeguards. However, approval is initially in an overflow menu, without explaining that it becomes prominent after the remaining versions are opened. A client can mistake this for a comment-only workflow.

**Fix:** Add **“Review all 3 versions, then approve”** above the buttons. Label the primary action **“Next version · 2 of 3”**. Keep approval primary only after all versions have been opened; do not remove that safeguard.

**Source:** `pages/Review.tsx`, `createFeedback()`, `unread()`, and decision-bar rendering.

---

**10. Simple settings rows are unnecessarily tall on phone**  
**Screens / element:** Settings, profile and sign-in methods.

“Name / Jordan Ellis” and “Password / On / Manage” use vertically separated structures intended for more complex controls. Users scroll through very little actual information.

**Fix:** Give read-only values a compact row variant. For sign-in methods, place the method and state together on the left, with **Manage** on the right in a 44px target. Keep stacked layouts for email explanation, verification, and actual inputs.

**Source:** `components/SettingsCard.tsx`, `SettingRow`; `pages/Settings.tsx`.

## Keep-list

- **Keep the warmer identity.** Fraunces headings, Work Sans, cream surfaces, and restrained blue feel more authored than the references’ conventional dashboard styling.
- **Keep explicit operational states.** Published counts, Publishing, Needs approval, failure reasons, and recovery actions explain more than the supplied competitor images demonstrate.
- **Keep “Fix image” beside the aspect-ratio error.** This is substantially better than a generic failed badge or an unexplained retry button.
- **Keep post-level grouping with expandable account results.** It avoids turning one multi-network post into several apparently unrelated tasks.
- **Keep account avatars with network badges and the initial fallback.** Identity remains recognizable even without a profile photo.
- **Keep the phone-specific adaptations.** Day lists, folded drafts, large targets, and persistent scheduling/review controls are real adaptations, not a squeezed desktop.
- **Keep approval scope explicit.** “Approve all 3” and viewed-version tracking are valuable client-review safeguards.
- **Keep the restrained color system.** The measured captures give no reason to rebuild the palette or add louder status colors.

No files were changed.
