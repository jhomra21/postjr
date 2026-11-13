| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.2 | 7.4 | 8.5 |
| Typography | 8.4 | 7.3 | 8.4 |
| Color and contrast | 8.7 | 7.6 | 8.5 |
| Spacing and layout | 7.9 | 7.4 | 8.6 |
| Consistency | 8.6 | 7.5 | 8.3 |
| Iconography | 8.1 | 7.8 | 8.4 |
| Clarity of state and information | 8.4 | 7.2 | 8.0 |
| Mobile | 8.1 | Not shown | Not shown |
| **Overall** | **8.3** | **7.5** | **8.4** |

Scores cover only the supplied images. Reference overall scores exclude mobile. Neither reference supplies settings screens; their failure and recovery states are also insufficiently visible for a full comparison. Reference contrast scores are visual judgments, not measured WCAG results.

J-Post is close to Buffer’s level of polish and clearer than Postiz in its treatment of operational states. Its main weakness is allocation of space, especially in the desktop composer and dense post lists.

The supplied [checks.json](/C:/Users/jhonr/Documents/j-post/docs/design/hill-climb/round-16/checks.json) reports zero contrast failures, horizontal overflow, essential-text truncation, detected overlaps, or undersized phone targets. Screens use four to six type pairs. The 78 ordinary truncation detections include repeated content across open-state captures, not 78 separate defects.

## Per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | 7.9 | Narrow cards devote considerable height to time, state and recipients, leaving fragmented excerpts. | 8.1 | The readable day list loses the desktop week’s overview; controls and status metadata take considerable first-screen space. |
| Agenda | 8.2 | Attention items, scheduled posts and drafts compete; fixed metadata columns squeeze the actual posts. | 8.2 | The attention summary is useful, but leaves little room for the upcoming schedule above the fold. |
| Composer | 7.7 | Draft rail, canvas, dock and previews form several competing work areas; writing does not dominate enough. | 8.0 | Recipient chips and version controls push the writing area down; delivery controls feel distributed across several rows. |
| History | 8.4 | Parent summaries and expanded account results repeat state information and lengthen scanning. | 8.2 | Expanded results create tall blocks; distinguishing the post summary from its individual outcomes takes effort. |
| Accounts | 8.6 | Connection health is clear, but groups and account-connection options make the page longer than the primary task requires. | 8.3 | Healthy account metadata and secondary sections accumulate into a long management page. |
| Settings | 8.7 | Strong structure, but a fixed, wide label column separates short labels from short values unnecessarily. | 8.5 | The section selector hides the available destinations; sign-in rows have uneven visual density. |
| Review | 8.5 | Preview, version controls, comments and decision form could form a more continuous reading path. | 8.3 | Version and network controls add navigation before the decision; the decision jump has more button weight than it needs. |

## Ranked problems

### Larger changes

**1. Composer: too many simultaneous focal areas.**  
**Element:** Desktop canvas, editor dock, drafts rail and preview column.

The page asks users to understand the workspace before concentrating on their post. The image previews attract more attention than the editable words, while the canvas and dock divide the central area.

**Fix:** Keep the required single canvas workspace, but establish one dominant editor. At 1440px, reserve approximately **640–680px for editing**, **300–320px for previews**, and **24px between them**. Make the drafts rail easy to collapse. Keep canvas assets visually quieter than attached post media. Avoid increasing the editor’s empty minimum height.

**Source:** [Compose.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Compose.tsx), [PreviewColumn.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/previews/PreviewColumn.tsx).

**2. Agenda and History: fixed secondary columns take space from the post.**  
**Element:** Shared wide post-row layout.

The desktop row reserves **208px for accounts, 112px for state and 32px for actions**, plus the thumbnail and time. Consequently, a wide application still presents relatively narrow post excerpts. The checks confirm frequent two-line clipping in Agenda.

**Fix:** Change the shared row, not individual pages. Use a flexible account track such as **`minmax(144px, 176px)`** and let its handle occupy a second line. Keep the state track large enough for its longest label. Switch to the stacked anatomy when the remaining post track would fall below approximately **360px**, rather than using total row width alone.

**Source:** [styles.css:389](/C:/Users/jhonr/Documents/j-post/apps/web/src/styles.css:389), [PublicationItem.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx).

**3. Calendar: card chrome consumes too much of each narrow column.**  
**Element:** Desktop week cards.

Time and state occupy one row, recipients another, followed by a short excerpt. Long posts become columns of fragments. Nine truncations are measured in the desktop week capture; truncation itself is appropriate, but the available space is not used efficiently enough.

**Fix:** Retain visible network marks and the existing narrow-card state exception. Use **16–20px header rows**, **4px vertical gaps**, and a consistent **three-line 14/20 excerpt** where the time slot permits. Do not show a thumbnail when it would reduce the excerpt below roughly **110px**; put that media in the expanded view instead. Keep failed and review-state words visible.

**Source:** [Calendar.tsx:456](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx:456).

### Quick wins

**4. Composer account picker: “Add account” means two different things.**  
**Screens:** Composer, Accounts.  
**Element:** Recipient-picker trigger.

Inside the composer, “Add account” selects an already connected recipient. On Accounts, it connects a new account. Users can reasonably expect the composer control to start connection setup.

**Fix:** Label the composer control **“Choose accounts”** when empty and **“Add recipient”** after selection. Keep **“Connect account”** for authorization flows. Preserve the visible “To” label.

**Source:** [AccountPicker.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/AccountPicker.tsx).

**5. Dense account stacks obscure the distinguishing information.**  
**Screens:** Agenda, History, calendar overflow.  
**Element:** Small overlapping profile pictures.

The same face repeated across networks is a weak scanning cue. At 24px, overlapping photos and their network badges remain visually busy even though they satisfy the size rule.

**Fix:** For compact multi-account summaries, use the shared **20px network-only marks**, with **4px positive spacing rather than overlap**. Keep 24–32px photos for named account rows. Retain a clear disclosure for individual account outcomes.

**Source:** [Account.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Account.tsx), [PublicationItem.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx).

**6. History repeats outcomes at too many levels.**  
**Element:** Expanded mixed-result post blocks.

The parent badge, partial-result sentence and per-account results all describe the same publication. Users must reconcile several representations before finding the failed account.

**Fix:** Keep one parent summary, **“1 failed · 2 of 3 published”**, then show the actionable failed account first. Collapse successful account details behind **“2 published accounts”**. Preserve access to live links and deletion actions.

**Source:** [PublicationItem.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx), particularly `partialResult` and `PostBlock`.

**7. Agenda’s repeated-failure grouping still repeats too much work.**  
**Element:** Needs attention groups.

A shared reason reduces duplication, but each affected publication still carries its own row and actions. The repeated fix controls compete with the schedule below.

**Fix:** Put the common reason and one **“Fix image”** action in the group header. Keep compact post/account links underneath. Where the fix genuinely applies to different posts, name that distinction explicitly rather than suggesting one edit repairs everything.

**Source:** [Agenda.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Agenda.tsx), `attentionGroups` and `Attention`.

**8. Settings: labels and values are unnecessarily far apart.**  
**Element:** Desktop settings rows.

The fixed **240px label column plus 24px gap** works for complex forms but feels disconnected for “Name”, “Email” and short sign-in states.

**Fix:** Give the shared compact row a **160px label column and 24px gap**. Retain the wider layout for explanatory settings and complex controls. Keep row actions consistently right-aligned.

**Source:** [SettingsCard.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/SettingsCard.tsx).

**9. Review: version navigation and decision navigation have too much equal weight.**  
**Element:** “Go to decision”, version buttons and network-preview controls.

These are useful controls, but several outlined buttons interrupt a page whose main job is reading and deciding. A network rendering choice can also look like a separate approval obligation.

**Fix:** Render **“Go to decision ↓” as a text link with a 44px hit area**. Group network rendering controls directly under their preview and label them **“Preview appearance”**. Keep version selection separate and retain “Approve all N versions” so approval scope remains explicit.

**Source:** [Review.tsx:333](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx:333), [Review.tsx:346](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx:346).

**10. Global sidebar: the next-post excerpt is too short to identify reliably.**  
**Screens:** All signed-in desktop screens.  
**Element:** Next-departure summary.

The same post is truncated to a roughly **168px-wide single line** across screens. It provides persistent visual noise without enough text to distinguish similar posts.

**Fix:** Allow **two lines at 13/18**, with the time on its own stable line. Keep the whole summary linked. Do not enlarge the sidebar just to accommodate it.

**Source:** [Sidebar.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Sidebar.tsx); measured selector `data-testid=next-departure`.

## Keep-list

- **The restrained visual identity.** Fraunces headings, Work Sans, sand and sea blue give J-Post more character than either reference without turning a work tool into a marketing page.
- **Explicit operational states.** Publishing, Scheduled, Failed and review states are easier to distinguish than the sparse state evidence in the reference calendars.
- **Useful failure recovery.** Full reasons and “Fix image” before Retry are stronger than generic error badges. Preserve that hierarchy.
- **Visible destinations.** Network marks remain present in crowded cards and phone rows. Do not trade them away for cleaner-looking screenshots.
- **Readable account identity.** Handles get meaningful space, and the missing-photo fallback remains intentional rather than looking broken.
- **The unified client decision form.** Name, comment and decision belong together. This is clearer than Buffer’s separately presented commenting and approval controls.
- **The phone adaptation.** J-Post has an actual readable mobile layout, not a compressed desktop grid. The references provide no mobile evidence to match it.
- **The measured foundation.** No reported contrast, overflow, overlap, essential truncation or phone target failures. Preserve those gates while improving density.

Read-only review completed. No files changed.
