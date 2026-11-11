| Category, /10 | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 7.4 | 7.5 | 8.6 |
| Typography | 7.8 | 7.0 | 8.5 |
| Color and contrast | 8.2 | 7.0 | 8.3 |
| Spacing and layout | 7.2 | 7.4 | 8.5 |
| Consistency | 8.0 | 7.6 | 8.6 |
| Iconography | 7.7 | 8.0 | 8.7 |
| Clarity of state and information | 8.2 | 6.7 | 7.9 |
| Mobile | 7.4 | Not visible | Not visible |
| **Overall** | **7.7** | **7.3** | **8.4** |

Overall scores are equal-weight averages of visible categories, rounded to one decimal. Reference scores describe the supplied images, not the complete products. Neither reference set demonstrates mobile, Settings, or a comparable public review page. Postiz’s smaller promotional crops also limit typography assessment.

Reviewed all **14 J-Post light screenshots and 16 reference PNGs**. The supplied checks report **zero measured text-contrast failures, horizontal-overflow elements, or phone targets below 44×44 px**. The issues below concern hierarchy, comprehension, and density, not invented accessibility failures. Fixed bars appearing mid-page in full-page captures are not counted as defects. Test-network wording is excluded.

## Ranked problems

Rank numbers indicate impact across both sections. Source paths are relative to `apps/web/src/`.

### Larger changes

**1. The desktop week calendar sacrifices post recognition to the time grid.**  
**Screen:** Calendar week, desktop.  
**Element:** Narrow event cards.

Time, destination marks, two lines of copy, status, and an action menu compete inside roughly 150-pixel columns. Several posts become similar-looking text fragments. Buffer’s calendar makes the content substantially easier to recognize through imagery.

**Fix:** Keep the time grid, but support content-first event cards: a 40×40 thumbnail beside two lines of 14/18 text when space permits. For dense stacks, show a clear post count and open a readable day panel, rather than squeezing more signals into the card. Keep status words visible.  
**Source:** `pages/Calendar.tsx`, particularly `Event`, `Column`, and `MoreOnDay`.

**3. The composer presents destination selection and copy selection as two similarly styled control groups.**  
**Screens:** Composer, both widths.  
**Elements:** “To” chips, “All accounts” tabs, shared-copy heading.

These answer different questions, “Where will this publish?” and “Which text am I editing?”, but both appear as account-related pills above the writing area. That increases the chance of editing the wrong scope.

**Fix:** Establish two explicit levels:
- **Publish to:** selected destinations.
- **Editing:** “Shared text” or a named account’s version.

Make the second a tab strip with a stronger selected state. On phone, use one 44-pixel version selector showing the current scope, custom-version count, and validation count. Preserve access to every version.  
**Source:** `components/AccountPicker.tsx`, `components/compose/CopyTabs.tsx`, `components/compose/Composer.tsx`.

**4. History’s account filtering loses its visible affordance on phone.**  
**Screens:** History, especially phone.  
**Elements:** Desktop “By account” rail and mobile search/status controls.

Desktop offers a recognizable account list. Phone replaces that with a generic text search and status selector. A user must know that typing a handle is the way to isolate a channel.

**Fix:** Add an **Account: All** selector beside or below Status on phone. Use the same explicit account filter on desktop; reserve search for post text. Show selected filters as removable chips.  
**Source:** `pages/History.tsx`.

**6. Settings is still a long inventory rather than a focused task surface.**  
**Screens:** Settings, both widths.  
**Elements:** Stacked account, password, passkey, feed, API-key, and agent sections.

The section navigation helps, but the content still mixes everyday account tasks with developer integrations and destructive account management. Phone requires a substantial scroll through unrelated controls.

**Fix:** Use three groups: **Account & security**, **Publishing & feeds**, and **Developer access**. On phone, show only the selected group, with an explicit heading. Keep deletion in a separately disclosed danger section. Preserve section deep links.  
**Source:** `pages/Settings.tsx`.

### Quick wins

**2. Phone failure summaries truncate the information needed to choose a recovery action.**  
**Screen:** Agenda, phone.  
**Element:** First “Needs attention” row.

The compact row truncates both the post title and its account/reason line. The user sees that something failed but gets less help deciding whether to retry, edit, or reconnect.

**Fix:** Allow two title lines and two reason lines. Put the account on its own line. Keep one labeled recovery action visible and other actions in the menu. Retain “View both issues” so failures do not consume the whole screen.  
**Source:** `pages/Agenda.tsx`, `Attention`.

**5. Review asks for a decision separately from the identity required to submit it.**  
**Screens:** Public review, both widths.  
**Elements:** Decision bar and “Your name” field under feedback.

The prominent approval action appears before the required identity field in the reading flow. Clicking approval can therefore turn into an unexpected form-completion detour.

**Fix:** Place “Your name” before the previews, labeled **Your name, required to approve or comment**. On desktop, align it with the decision controls if space permits. Keep one shared field for comments and decisions.  
**Source:** `pages/Review.tsx`, `createFeedback`, `nameField`, and `Content`.

**7. Operational metadata is too often presented as one continuous sentence.**  
**Screens:** Calendar, Agenda, History, Review.  
**Elements:** Header facts and post-summary lines.

Counts, outcomes, date ranges, and time zones have similar weight and are separated mainly by middle dots. The information is present, but users must parse it instead of scanning distinct fields.

**Fix:** Separate the header into **scope/count**, **attention**, and **time zone** groups. On phone, place the time zone on its own quiet line. In History, separate publication outcome from timestamp by an 8-pixel vertical gap or a clear second line. Keep metadata at least 13/18 desktop and 14/20 phone.  
**Source:** `components/PageHeader.tsx`, `pages/Calendar.tsx`, `pages/Agenda.tsx`, `components/PublicationItem.tsx`, `pages/Review.tsx`.

**8. Desktop post text does not consistently dominate its supporting details.**  
**Screens:** Agenda and History, desktop.  
**Elements:** Post excerpts versus handles, timestamps, and outcome summaries.

History uses 14/20 task text while Agenda uses 15/20. With multiple metadata lines beneath a post, that small difference weakens the hierarchy and makes the screens feel less unified.

**Fix:** Standardize list excerpts at **15px/21px, weight 500**. Keep metadata at **13px/18px, weight 400**. Use 16/22 for day and section headings. Do not enlarge calendar cards globally.  
**Source:** `styles.css`, `pages/Agenda.tsx`, `components/PublicationItem.tsx`.

**9. The expanded sidebar spends too much attention on repeated account identity.**  
**Screens:** All authenticated desktop screens.  
**Elements:** Connected-account list and reconnect notice.

Account handles appear in the sidebar and again in the working surface. The additional departure card and warning make navigation feel like a second dashboard. Postiz and Buffer’s visible navigation is less text-heavy.

**Fix:** Keep the five main destinations and attention badges. Collapse Connected accounts behind a labeled disclosure by default when there are more than three. Keep the reconnect warning visible, but reduce it to account, affected-copy count, and one action.  
**Source:** `components/Sidebar.tsx`, `Accounts` and `Departures`.

**10. The default preview emphasizes the strictest limit more clearly than the version-selection model.**  
**Screen:** Composer, desktop.  
**Elements:** “Tightest limit” preview and collapsed account rows.

Prioritizing the constrained network is useful, but it makes the preview area read like a validation inspector rather than a predictable representation of the text currently being edited. Buffer’s visible composer ties network context more directly to editing context.

**Fix:** Label the lead preview **Previewing: [network/account]**. Show “Tightest character limit” as secondary supporting text. Give collapsed rows a chevron and an explicit **Preview** affordance; rename “Compare all” to **Show all previews**.  
**Source:** `components/previews/PreviewColumn.tsx`.

## Keep-list

- **Explicit partial-publication outcomes.** History’s published/failed counts explain mixed results better than the supplied competitor calendars. Preserve post grouping and per-account recovery.
- **Attention-first Agenda.** Failed publications lead the working day instead of disappearing among scheduled posts. Keep its compact phone disclosure.
- **Reconnect warnings with consequences.** Naming the account and affected scheduled copies is more useful than a generic disconnected badge.
- **A genuinely adapted phone layout.** Calendar becomes a day list, filters become usable selectors, and important actions have substantial targets. Neither reference set proves comparable mobile treatment.
- **The warm visual identity.** Fraunces headings, Work Sans body text, cream surfaces, and restrained blue distinguish J-Post without Postiz’s heavier purple presentation. Refine the hierarchy; do not replace the identity.
- **Plain-language state labels.** Scheduled, published, failed, and needs approval carry meaning without relying only on color.
- **Public-review scope safeguards.** “Approve all versions,” viewed-version counts, and unopened-version confirmation are valuable protections. Keep them while improving the name-field placement.
- **Measured accessibility basics.** Preserve the supplied zero-failure contrast, overflow, and phone-target results.

Read-only review completed. No files changed and no app or test commands ran.
