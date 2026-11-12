| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 7.6 | 7.3 | 8.7 |
| Typography | 7.5 | 7.1 | 8.5 |
| Color and contrast | 8.1 | 7.2 | 8.4 |
| Spacing and layout | 7.5 | 7.4 | 8.6 |
| Consistency | 8.4 | 7.5 | 8.5 |
| Iconography | 8.0 | 7.5 | 8.3 |
| Clarity of state and information | 8.1 | 7.1 | 8.0 |
| Mobile | 7.5 | Not visible | Not visible |
| **Overall** | **7.8** | **7.3** | **8.4** |

Scores reflect the supplied images, not whole-product capability. Overall scores are editorial judgments, not arithmetic averages. Postiz and Buffer have no visible mobile, settings, or comparable publication-failure flows. Their marketing crops also provide less evidence than J-Post’s complete screens.

J-Post is more coherent than Postiz’s supplied screens. Buffer leads in hierarchy and breathing room. J-Post’s main weakness is compression of useful information, not missing decoration.

## Per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| calendar-week | 7.2 | Short, narrow blocks reduce posts to fragments; account marks compete with the words. | 7.8 | Readable adaptation, but the date controls and list do not convey week-wide workload as efficiently. |
| agenda | 8.0 | Attention, drafts, and upcoming posts compete rather than forming one clear reading order. | 7.4 | The first upcoming post starts halfway down the screen; useful post text is repeatedly clamped. |
| composer | 8.2 | Recipient chips, shared-copy controls, previews, counters, and delivery details create several competing control layers. | 8.1 | Strong send bar, but four recipients become an avatar cluster and count rather than explicit destinations. |
| history | 8.1 | Good outcome reporting; account summary and small metadata dilute the primary scan through posts and failures. | 7.7 | Individual entries take substantial vertical space, slowing comparison across deliveries. |
| accounts | 8.0 | Clear list, but scheduled counts carry more emphasis than account identity. | 7.2 | Instagram identity truncates; Bluesky and Mastodon handles wrap into awkward fragments. |
| settings | 7.6 | The expanded danger zone occupies too much of the default account screen. | 7.5 | Clean stacking, but repeated “Manage” links and the long destructive section make routine settings cumbersome. |
| review | 8.3 | Strong side-by-side comparison; sender, planned time, and review scope need a clearer hierarchy. | 7.8 | Good version progression, but introductory context and controls push post inspection down the screen. |

**Measured evidence:** `checks.json` reports no contrast failures, horizontal overflow, undersized phone targets, or essential-text truncation across 19 captures. It reports 72 general truncation instances, including repeated content across open-state captures. Those are not 72 unique defects. The typography uses a restrained three to six size/line-height pairs per capture.

## Ranked problems

Ranks run across both groups. Source paths below are relative to `apps/web/src/`.

### Larger changes

**1. Desktop calendar blocks sacrifice post recognition.**  
**Screen/element:** Calendar week, post blocks and collision groups.  
Most titles become two tiny fragments, especially when an image and avatar stack also occupy the block. Users can locate a time without confidently identifying the post. The measured title widths include just **93–127 px**.

**Fix:** Reserve the first two text lines for the post. Move account marks into a separate footer; omit thumbnails when block width is below **160 px**. Use **14/20 px** post text. For collisions, show one readable block plus an explicit “2 posts at 11:00” control rather than compressing multiple identities. Keep the expanded list.  
**Source:** `pages/Calendar.tsx`, particularly the desktop block around lines 395–403 and overflow list around 577–597.

**2. Mobile account rows give the scheduling metric space that identity needs.**  
**Screen/element:** Accounts, account name/handle column.  
“jordan.make…” is ambiguous, while `jordan.bsky.social` and the Mastodon address break into several short pieces. “7 scheduled” stays comfortably intact. Users need to verify the destination before its workload.

**Fix:** On phones, use two rows: avatar plus full identity and overflow menu above; scheduled count below, aligned with the identity text. Allow names to wrap to two lines. Keep handles whole where possible, then break at meaningful separators.  
**Source:** `pages/Accounts.tsx`, `Row`.

**3. Mobile agenda spends too much of its first screen before upcoming work.**  
**Screen/element:** Agenda, header, attention summary, drafts disclosure.  
The attention card is useful, but its combined height with the header and drafts means the first upcoming entry starts around the middle of the viewport. The next scheduled entry is already near the bottom.

**Fix:** Preserve the visible error and recovery path, but make the collapsed attention summary approximately **120–140 px**: heading/count, two-line explanation, and one action. Combine the drafts disclosure with the upcoming section toolbar. Keep **16 px** between these sections.  
**Source:** `pages/Agenda.tsx`, attention section around lines 387–406 and drafts disclosure.

**5. Recipient selection conceals too much of the publishing destination.**  
**Screen/element:** Composer, closed account picker on both sizes.  
Desktop shows two recipients plus a count; phone shows avatars plus “4 accounts.” The open picker is considerably clearer. For a multi-network publisher, destination certainty should not require reopening a menu immediately before scheduling.

**Fix:** Keep the compact picker, but add a persistent wrapping summary such as **“X · Bluesky · Threads · Instagram”** below it, at **13/18 px desktop, 14/20 px phone**. Where a network has multiple accounts, show the distinguishing handle. Do not expand every recipient into a large chip.  
**Source:** `components/AccountPicker.tsx`, `components/compose/Composer.tsx`.

### Quick wins

**4. Ordinary scheduled posts rely too heavily on color in the calendar.**  
**Screen/element:** Calendar, quiet scheduled state.  
Published, publishing, failed, and approval states have words. Ordinary scheduled blocks primarily use a blue edge/dot. That makes the most common state the least explicitly named.

**Fix:** Add a neutral clock icon beside the time for scheduled posts. Include “Scheduled” in expanded cards and overflow rows. Keep blue as reinforcement, not the sole visible explanation.  
**Source:** `components/ReviewBadge.tsx`, `pages/Calendar.tsx`.

**6. Attention previews truncate the content users most need to identify.**  
**Screen/element:** Phone agenda, failed-post title.  
The failed post reads “New on the blog: how we test a schedul…”. Its error is clear, but the affected post is less clear. This is more consequential than clamping ordinary list previews.

**Fix:** Replace the single-line `truncate` with a **two-line clamp**, retaining the full error below. Include the affected network/account in the collapsed summary.  
**Source:** `pages/Agenda.tsx:392`.

**7. The default settings page overemphasizes account destruction.**  
**Screen/element:** Settings, expanded danger zone.  
The red-bordered section, publication warning, confirmation field, password field, and delete button occupy a large share of an otherwise routine profile screen. They compete with unfinished setup such as email verification.

**Fix:** Show only “Delete account” and a one-sentence consequence summary by default. Reveal the existing warning and confirmation form after an explicit action. Preserve the warning about posts remaining on networks.  
**Source:** `components/DeleteAccount.tsx`, mounted from `pages/Settings.tsx`.

**8. Calendar post words use the metadata type style.**  
**Screen/element:** Desktop calendar, post excerpts.  
The time, account details, controls, and actual post text share much of the same visual scale. The page heading has character, but the working content lacks enough internal hierarchy.

**Fix:** Use **14/20 px, weight 500** for calendar excerpts and **12/16 px** for time/account metadata. Keep existing **15/21 px** list titles. Do not increase all text globally or add more type variants.  
**Source:** `pages/Calendar.tsx:403`, `styles.css`.

**9. Four identical “Manage” links imply more specific navigation than they provide.**  
**Screen/element:** Settings, sign-in methods.  
Password, passkeys, GitHub, and Google each offer “Manage,” but all lead to the Security section. The repeated links make the card busier without offering distinct destinations.

**Fix:** Put one **“Manage sign-in methods”** action in the card header. Alternatively, make each link open and focus its actual control. Keep each method’s status visible.  
**Source:** `pages/Settings.tsx`, `SignInMethods`.

**10. Review context reads like metadata rather than a client brief.**  
**Screen/element:** Public review, context beneath the heading.  
Version count, sender, planned time, and timezone share one quiet treatment. Clients should immediately understand who sent the post and when it is intended to go live.

**Fix:** Use two explicit lines: **“From Jordan Ellis”** and **“Planned for Thu 13 Mar, 09:00 UTC”**, at **14/20 px**. Place “4 network versions” with the version controls. Keep the review-state badge beside the heading.  
**Source:** `pages/Review.tsx`, `facts()` and review context; `components/Facts.tsx`.

## Keep-list

- **Explicit publication outcomes.** Published fractions, publishing state, failure explanations, and recovery actions are clearer than the operational states visible in either reference set.
- **The restrained visual identity.** Cream surfaces, navy text, blue actions, serif headings, and the small wave motif feel like one product. Do not replace them with Postiz’s heavier dark panels or Buffer’s marketing pastels.
- **The mobile composer’s persistent send bar.** Full date/time, Save draft, and Schedule remain available without burying writing beneath previews.
- **Review safeguards.** “Next version,” viewed counts, and explicit approval scope are more deliberate than the approval flow visible in Buffer’s supplied image.
- **Real account identity.** Avatars, network badges, handles, and a sensible missing-photo fallback provide richer destination recognition than generic channel icons alone.
- **Compact operational density.** J-Post shows useful working information without promotional panels. Improve recognition within that density rather than making every row a large card.
- **Accessibility fundamentals.** The supplied checks show a sound baseline. Preserve contrast, 44 px phone targets, contained layouts, and readable error text while refining hierarchy.

No files were changed. This was a screenshot and source review, not an interaction or accessibility audit.
