| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.3 | 7.5 | 8.7 |
| Typography | 8.5 | 7.3 | 8.5 |
| Color and contrast | 8.7 | 7.2 | 8.3 |
| Spacing and layout | 8.0 | 7.5 | 8.6 |
| Consistency | 8.8 | 7.4 | 8.6 |
| Iconography | 8.5 | 7.8 | 8.6 |
| Clarity of state and information | 8.6 | 6.9 | 7.9 |
| Mobile | 8.1 | Not visible | Not visible |
| **Overall** | **8.4** | **7.4** | **8.5** |

Scores judge the supplied images, not unshown functionality. Overall scores are equal-weight averages of visible categories. Buffer’s polished, cropped marketing compositions give it an advantage over J-Post’s complete, realistically populated screens. Neither reference establishes settings quality or mobile quality. Contrast scores for references are visual judgments, not measured WCAG results.

J-Post is already competitive. Its remaining weaknesses are mostly information density and discoverability, not a broken visual system.

## Per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | 7.9 | Narrow columns squeeze post recognition; quiet states require interpretation. | 8.2 | The stacked presentation is readable but makes comparing days slower. |
| Agenda | 8.5 | Attention content competes heavily with the upcoming schedule. | 7.8 | Failure details occupy much of the opening viewport before scheduled work appears. |
| Composer | 8.1 | Canvas, drafts, editor and previews create several competing reading zones. | 7.8 | Recipient controls consume substantial space before writing; the open picker feels confined. |
| History | 8.5 | Post, account and publication detail have similar visual weight. | 8.2 | Expanded publication information makes scanning several posts slow. |
| Accounts | 8.6 | Routine account metadata competes with connection-health information. | 8.3 | Tall account rows and group summaries create a long management page. |
| Settings | 8.8 | Sign-in methods live here, but their actions send users to another section. | 8.7 | The section selector hides the available settings destinations. |
| Review | 8.7 | Preview and decision are well separated, but secondary labels add some clutter. | 8.0 | The preview pushes the decision form below the opening screen; the jump link helps. |

**Measured evidence:** Across 19 captured states, the supplied [checks.json](C:/Users/jhonr/Documents/j-post/docs/design/hill-climb/round-18/checks.json) reports zero contrast failures, horizontal overflow, undersized phone targets, essential-text truncation or detected overlaps. Screens use four to six type pairs. The 53 general truncation detections include intentional post excerpts and repeated sidebar content; they are not 53 separate defects.

## Ranked problems

Rank is global. “Quick win” means a localized presentation change; “larger change” affects layout or interaction.

### Quick wins

**2. Make quiet calendar states understandable without prior learning.**  
**Screen/element:** Desktop calendar, narrow Scheduled and Published cards.  
**Problem:** These cards retain only a state dot and colored edge. That preserves space, but a new user cannot reliably distinguish the two meanings from the card alone.  
**Fix:** Keep the permitted compact treatment. Add a quiet, always-visible legend beside the view controls: dot + “Scheduled”, dot + “Published”. Show the full state in the card’s focus/hover detail. Do not introduce another hue.  
**Source:** [Calendar.tsx:457](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx:457).

**5. Reduce the account picker’s search cost.**  
**Screens/element:** Composer account picker, especially phone.  
**Problem:** Groups and individual accounts share a constrained scrolling list. Repeated handles make recognition harder, and selecting a group still requires checking the individual selections.  
**Fix:** Add a 44px-high search field above the scrolling region, matching handle, display name and network. Keep the existing phone Done action outside the scroll area; label it “Done · 3 selected”. Preserve full handles.  
**Source:** [AccountPicker.tsx:38](C:/Users/jhonr/Documents/j-post/apps/web/src/components/AccountPicker.tsx:38), [AccountPicker.tsx:95](C:/Users/jhonr/Documents/j-post/apps/web/src/components/AccountPicker.tsx:95).

**6. Strengthen the distinction between account identity and operational metadata.**  
**Screens/element:** Accounts, account rows.  
**Problem:** Network, counts and connection information form a similarly weighted block beneath each handle. Users must read rather than scan to find the account that needs repair.  
**Fix:** Keep the handle first. Put network and scheduled count on the next line. Give connection trouble its own explicit “Needs reconnect” status and action; leave healthy connection detail muted. Keep the existing full-width phone reconnect action.  
**Source:** [Accounts.tsx:120](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Accounts.tsx:120).

**8. Make cross-section settings actions explicit.**  
**Screens/element:** Settings, Sign-in methods.  
**Problem:** “Change password” and “Add passkey” appear inside Account but navigate to Security. The destination is not obvious from the current presentation.  
**Fix:** Open the relevant form directly from its row, while retaining it in Security, or add clear destination treatment and reliably focus the destination heading/form. Keep sign-in methods in Account.  
**Source:** [Settings.tsx:212](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Settings.tsx:212).

### Larger changes

**1. Stop the attention queue from swallowing the phone agenda.**  
**Screens/element:** Agenda, Needs attention block.  
**Problem:** Full reasons, post excerpts, account details and repair actions accumulate before the upcoming schedule. Prioritizing failures is right; making users scroll through the whole repair queue to see today’s work is not.  
**Fix:** Keep the first failure group expanded, including its full reason and fix. Put remaining groups behind a 44px disclosure such as “2 more posts need attention”. Add an “Upcoming today · N” jump control near the summary. Never hide the failure count or truncate reasons inside expanded groups.  
**Source:** [Agenda.tsx:388](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Agenda.tsx:388).

**3. Improve post recognition inside desktop calendar cards.**  
**Screen/element:** Calendar-week, card body and thumbnail.  
**Problem:** Seven columns must accommodate time, state, network marks, handle, excerpt and sometimes a thumbnail. The checks confirm eight clamped card excerpts in the base desktop capture. Clamping is necessary, but many cards become visually similar fragments.  
**Fix:** Preserve the full-width text area. For narrow cards, move thumbnails below the excerpt rather than beside it, showing them only when vertical room remains. Provide a shared focus/hover preview containing the full post, recipients and state, without navigating away. Keep failure and review words visible.  
**Source:** [Calendar.tsx:466](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx:466).

**4. Make writing the strongest zone in the composer.**  
**Screens/element:** Composer, recipient block and desktop workspace.  
**Problem:** Desktop divides attention among drafts, canvas previews and the editor. On phone, the “To” label and wrapping recipients delay the text field. Buffer’s composer establishes the writing surface more immediately.  
**Fix:** Retain one canvas-based composer. On phone, put “To” and the add-account control on one header line, then wrap the existing recipient chips below it. Do not collapse recipients before six. On desktop, establish one stable editor position and visually subordinate inactive previews through border and elevation, not smaller text.  
**Source:** [AccountPicker.tsx:177](C:/Users/jhonr/Documents/j-post/apps/web/src/components/AccountPicker.tsx:177), [Composer.tsx:123](C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/Composer.tsx:123).

**7. Give phone reviewers a persistent route to their decision.**  
**Screen/element:** Public review, preview-to-form transition.  
**Problem:** The opening viewport presents the post but not the decision form. “Go to decision” is useful, yet disappears as the user reads. This makes a short approval task feel longer than the desktop version.  
**Fix:** Keep the complete preview and the existing unified decision form. Add an in-flow “Your decision” jump row immediately after the preview, or keep the jump control sticky within the review header. Use a 44px target. Do not add approval buttons that bypass the name/comment form.  
**Source:** [Review.tsx:346](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx:346), [Review.tsx:415](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx:415).

## Keep-list

- **Better operational state communication than the shown references.** Failed reasons and repair-first actions tell users what to do, not merely that something happened.
- **More disciplined color semantics.** Sea blue for normal operation and rust for failures are easier to learn than Postiz’s competing purple, pink and blue accents.
- **Stronger account identification.** Separate network marks and readable handles are more useful than repeated portraits with tiny badges.
- **A more coherent identity.** Fraunces headings, Work Sans and the sand background feel intentional without turning the scheduler into a decorative interface.
- **Safer scheduling language.** “Choose a time” and explicit cost/limit copy communicate consequences plainly.
- **A better-integrated client decision form than Buffer’s shown collaboration fragment.** Comments and the decision belong to one understandable task.
- **Real phone adaptation.** Readable stacked rows, visible destinations and measured 44px targets are demonstrated here; neither reference provides equivalent evidence.
- **Restraint.** Keep the quiet surfaces and limited type scale. J-Post needs clearer prioritization, not more cards, colors or oversized headings.
