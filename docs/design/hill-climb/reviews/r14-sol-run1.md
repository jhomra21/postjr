| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.3 | 7.5 | 8.8 |
| Typography | 8.4 | 7.3 | 8.7 |
| Color and contrast | 8.7 | 7.4 | 8.6 |
| Spacing and layout | 8.0 | 7.4 | 8.7 |
| Consistency | 8.8 | 7.7 | 8.7 |
| Iconography | 8.0 | 7.8 | 8.5 |
| Clarity of state and information | 8.5 | 7.1 | 8.3 |
| Mobile | 8.0 | Not shown | Not shown |
| **Overall** | **8.3** | **7.5** | **8.6** |

Scores cover the supplied images, not unobserved behavior. Overall scores are rounded averages of visible categories. Postiz and Buffer have no phone or settings captures; their state scores reflect the scheduling and collaboration states actually shown, not error recovery.

J-Post is more coherent and operationally explicit than Postiz. Buffer still leads in grouping controls and making complex screens feel immediately legible. J-Post needs targeted improvements, not a new visual identity.

The supplied checks report **zero measured contrast failures, horizontal overflow, undersized phone targets, essential-text truncations, or overlaps** across 19 captures. Screens use 4–6 type pairs. The 73 ordinary truncations include repeated open-state captures and deliberate excerpts, not 73 distinct defects.

## Per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar week | 7.8 | Narrow columns turn posts into fragments; overflow hides closely timed posts despite available space elsewhere. | 8.3 | Effective day stack, but several excerpts stop just before the distinguishing detail. |
| Agenda | 8.6 | Dense metadata and recipient controls compete with the post words. | 8.3 | Attention panel consumes much of the first screen; three-account posts already hide a recipient. |
| Composer | 8.4 | Several surrounding surfaces compete with the writing area. | 7.5 | Recipient selection takes five lines before the time field; the open picker dominates the remaining viewport. |
| History | 8.5 | Strong error recovery, but compact recipient stacks require expansion to identify destinations. | 8.3 | Clear rows, though long posts become difficult to distinguish from their excerpts. |
| Accounts | 8.5 | “Last post” and “Checked” occupy the same informational position but answer different questions. | 8.6 | Readable handles and good grouping; connection health is less explicit than publishing activity. |
| Settings | 8.7 | Unverified email needs slightly stronger priority within an otherwise quiet profile card. | 8.6 | Good adaptation; the section selector conceals what other settings exist. |
| Review | 8.4 | Single-version preview and wider subsequent sections produce uneven reading widths. | 8.3 | Clear decision form, but the image and comments place the actual decision well below the opening viewport. |

## Ranked problems

Ranks run across both groups. Paths below are relative to `apps/web/src/`.

### Quick wins

**1. Recipients disappear too early in post rows**  
**Screens:** Agenda, History, desktop and phone.  
**Element:** Recipient stack beside the state.

Three-account posts already show two marks and `+1`. The user can see that a destination exists without seeing which network it is. That weakens one of the most important checks before publication.

**Fix:** Show up to six compact network marks inside the existing recipient control, then `+N`. Keep the state-expansion chevron and do not add a second recipient summary. Six 16px marks with 4px gaps occupy about 116px.

**Source:** `components/PublicationItem.tsx`, `PostEntry` and `AccountsToggle`; `components/Account.tsx`, `AccountStack`.

**4. Ordinary metadata borrows too much of the action color**  
**Screens:** Agenda, History, Accounts, Settings.  
**Element:** Timestamps, explanatory text, counts, and links.

The blue-toned secondary text is attractive, but timestamps, passive explanations, and actionable links often look closely related. The issue is hierarchy, not measured contrast.

**Fix:** Give passive metadata a more neutral slate token while maintaining at least 4.5:1 contrast. Reserve sea blue for actions, selected controls, and intentional state treatments. Keep inline links underlined.

**Source:** `styles.css`, especially the muted-foreground token and shared type roles.

**6. “Last post” is presented where users expect connection health**  
**Screens:** Accounts, both widths.  
**Element:** Account status line.

Most rows say “Last post”; Instagram says “Checked.” Those are different facts. Publishing three days ago does not tell someone whether the account can publish now.

**Fix:** Separate connection state from activity. Show a quiet dot-and-word “Connected” state, with the existing last-post or check timestamp as secondary information. Use actual connection data, not the last publication, to determine that state.

**Source:** `pages/Accounts.tsx`, particularly the `health()` calculation.

**8. Unverified email is visible but not prioritized**  
**Screens:** Settings, both widths.  
**Element:** Profile email row.

“Not verified” and “Send a verification link” are understandable, but the card gives the warning nearly the same priority as routine profile information. This is an unresolved account task.

**Fix:** Keep the warning beside the email and add one short consequence-led explanation beneath it. Retain one verification action. Do not turn the whole card into a warning or invent consequences the authentication system does not enforce.

**Source:** `pages/Settings.tsx`, email verification section.

### Larger changes

**2. Phone recipient selection overwhelms the writing task**  
**Screens:** Composer and composer account picker, phone.  
**Element:** “To” control and anchored account panel.

Four recipients occupy four lines, followed by “Add account.” Opening this tall trigger produces a panel that consumes almost all the space below it. The user loses the post context and has no explicit completion action.

**Fix:** Keep the full handles, network badges, and wrapping chips. When opened on phones, use a dedicated account sheet with:
- A 48px header labeled “Accounts”
- The existing group and account choices
- A fixed 48px “Done” action
- An internally scrolling list

This preserves the readable selected set without letting its trigger geometry determine the selection panel’s usable space.

**Source:** `components/AccountPicker.tsx`; shared placement currently comes from `ui/popover.tsx`. Keep this adaptation specific to account selection rather than changing every popover.

**3. Desktop calendar spends too much attention on cramped excerpts**  
**Screens:** Calendar week and calendar overflow, desktop.  
**Element:** Week cards and stacked-post overflow lanes.

The post text gets roughly 131px of width in measured examples. Even four lines often fail to identify the post fully. Closely scheduled items then collapse behind another control. The calendar communicates time placement better than content identity.

**Fix:** Preserve the seven-day overview, but add a selected-day inspector around 320px wide, opened by selecting a day or its overflow. Show full-width post rows there, with time, destinations, state, and readable text. Retain the existing failure-aware overflow wording. Do not solve this by shrinking text or hiding network marks.

**Source:** `pages/Calendar.tsx`, particularly `WEEK_TRACKS`, `stackBlocks`, card rendering, and the overflow list.

**5. Excerpts have no lightweight route to the complete words**  
**Screens:** Agenda and History, especially phone.  
**Element:** Clamped post text.

Clamping is appropriate, but some entries lose most of their content. The long History example occupies 308px of text height before being clamped to 66px. Opening an editor is too large a context change when the user only wants to identify a post.

**Fix:** Add a shared “Read full post” disclosure only when the text actually overflows. Expand in place; leave editing as a separate action. Keep the current two-line default for normal rows and never truncate failure reasons.

**Source:** `components/PublicationItem.tsx`, `PostEntry`; shared row anatomy in `styles.css`.

**7. The review page lacks a strong desktop decision layout**  
**Screens:** Review, desktop; secondary effect on phone.  
**Element:** Preview, comments, and decision form.

The single preview stays relatively narrow while comments and the decision section use a broader page width. The reading path changes shape midway through the task. On phones, the decision is distant, although “Go to decision” already helps.

**Fix:** At widths of at least 1024px, use a preview column up to 560px and a 320–360px comments-and-decision column with a 24px gap. Keep comments directly above the single decision form. On phones, retain the current sequence and jump link; do not duplicate approval buttons above the content.

**Source:** `pages/Review.tsx`, `COLUMNS`, `Content`, `Conversation`, and `Decision`.

**9. The phone composer’s preview is too easy to miss before scheduling**  
**Screens:** Composer, phone.  
**Element:** Preview disclosure relative to the persistent send bar.

The schedule action is continuously available, but the preview is not visible in the supplied opening capture. Users can reach the decisive action before discovering where to inspect the destination-specific result.

**Fix:** Put the existing preview disclosure immediately after the time field, before the editor, or provide an equally prominent entry beside “Shared copy.” Keep it collapsed by default and preserve its “over limit” or “to fix” wording. Do not add another permanent toolbar row.

**Source:** `components/compose/Composer.tsx`, phone preview disclosure and send bar.

## Keep-list

- **Failure recovery is more explicit than anything shown in the references.** Full reasons, “Fix image” before Retry, and subdued repeated fixes are worth preserving.
- **The visual identity is distinctive without becoming ornamental.** Fraunces headings, Work Sans, sand surfaces, and sea blue feel authored rather than like a generic dashboard.
- **State distinctions are unusually good.** Solid Publishing, quiet Scheduled, explicit Failed, and Awaiting review communicate different operational meanings.
- **The phone calendar is a genuine adaptation.** Dated stacks are much more usable than squeezing seven desktop columns onto a phone. Failure-aware “Earlier this week” is especially strong.
- **Account identity survives realistic data.** Full handles, network badges, and the missing-photo fallback work well.
- **The client decision is one understandable form.** Name, comment, and two decisions belong together; the comment requirement is explained.
- **The system is disciplined.** Consistent row anatomy, a restrained type scale, and the clean measured accessibility results give J-Post a stronger foundation than Postiz’s denser screenshots.
- **Keep publishing details explicit.** Visible time zones and the schedule button’s chosen time reduce ambiguity without adding much interface weight.
