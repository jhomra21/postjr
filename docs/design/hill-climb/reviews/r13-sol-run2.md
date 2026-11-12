| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.2 | 7.5 | 8.8 |
| Typography | 8.3 | 7.4 | 8.7 |
| Color and contrast | 8.7 | 7.7 | 8.6 |
| Spacing and layout | 8.0 | 7.4 | 8.8 |
| Consistency | 8.8 | 7.8 | 8.7 |
| Iconography | 8.1 | 7.9 | 8.5 |
| State and information clarity | 8.5 | 7.2 | 8.2 |
| Mobile | 7.9 | Not visible | Not visible |
| **Overall** | **8.3** | **7.6** | **8.6** |

Scores assess the supplied images, not unshown functionality. Overall is the equally weighted mean of visible categories, rounded to one decimal. Reference images include marketing crops and scaled captures, so their typography and contrast scores are visual judgments, not accessibility measurements. Neither reference provides mobile or settings evidence.

J-Post is already competitive. Buffer has the strongest composition and editing focus. J-Post’s biggest remaining weakness is how much space secondary information consumes on phones.

## Per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar week | 7.9 | Narrow cards make several posts recognizable only by their opening words; compact state signals require more interpretation. | 8.0 | The list adaptation is readable, but sacrifices the week-at-a-glance comparison. |
| Agenda | 8.6 | Attention, schedule and drafts create several competing reading paths. | 8.0 | The attention card consumes substantial first-screen space; many scheduled excerpts stop before their distinguishing detail. |
| Composer | 8.4 | Post copy is visually small beside the large media preview; limit information repeats across editor and preview. | 7.4 | Four recipients occupy four rows before writing begins; scheduling controls are visible while previews remain below the fold. |
| History | 8.5 | The account-summary sidebar takes width from the actual publication records. | 8.2 | Successful entries precede the first actionable failure, despite the failure count at the top. |
| Accounts | 8.5 | Connection health and publishing activity are mixed into similar-looking metadata. | 7.9 | Wrapped metadata creates tall rows and weakens comparison between accounts. |
| Settings | 8.2 | Unlinked GitHub and Google rows show no action or explanation. | 8.0 | The same unexplained rows remain, while generous vertical spacing pushes the section’s end below the first screen. |
| Public review | 8.6 | Strong comparison layout, but preview copy could have greater reading emphasis. | 7.9 | Network buttons, Previous/Next, Show all and accordion headers duplicate version navigation. |

**Measured evidence:** Across 19 captures, `checks.json` reports zero contrast failures, horizontal-overflow findings, undersized phone targets, essential-text truncations or detected overlaps. Screens use 4–7 type pairs. The 72 general truncation findings include repeated states and intentional excerpts, not 72 separate defects.

## Ranked problems

Rank numbers apply across both groups. Paths below are relative to `apps/web/src/`.

### Larger changes

**1. Phone composer: recipients dominate the writing surface.**

- **Element:** The selected-account chips.
- **Problem:** Four accounts occupy approximately 200px vertically. The editor begins around halfway down the first screen. Choosing destinations feels larger than writing the post.
- **Fix:** Preserve all four handles and the six-chip threshold. Let tapping a chip open account selection, and move removal into that picker rather than reserving a separate 44px removal button inside every chip. Retain 44px chip targets and 8px gaps, but reduce chip width enough for short handles to share rows. Keep the time selector close to the scheduling action.
- **Source:** `components/AccountPicker.tsx`, `components/compose/Composer.tsx`.

**2. Phone review: too many ways to navigate the same versions.**

- **Element:** Network selectors, Previous/Next, Show all versions and collapsible preview headers.
- **Problem:** Four navigation mechanisms precede or surround three versions. They consume space and make “which version am I reviewing?” unnecessarily complicated.
- **Fix:** Keep the network selector, viewed count and Show all link. Remove Previous/Next. Make collapsed preview headers informational rather than a second competing selector. Preserve the existing warning before approving unopened versions.
- **Source:** `pages/Review.tsx`.

**3. Calendar: excerpts identify content less effectively than the available space suggests.**

- **Element:** Desktop week cards and the overflow list.
- **Problem:** The measurements show 12 clamped week-card excerpts. Clamping is appropriate, but repeated openings such as launch announcements become difficult to distinguish. Opening the overflow list still leaves the longest post clamped.
- **Fix:** Keep compact week cards. In the 360px overflow panel, let an individual excerpt expand in place to full text, retaining its time, accounts and state. Do not shrink the existing 14/20 post typography to fit more.
- **Source:** `pages/Calendar.tsx`, particularly `Event` and `MoreOnDay`.

**4. Accounts: phone metadata is a paragraph instead of a comparison structure.**

- **Element:** Network, display name, last activity and scheduled count.
- **Problem:** Rows vary substantially in height. Separators start successive lines, and “7 scheduled” reads like another sentence fragment rather than a useful quantity.
- **Fix:** Use three deliberate lines: handle; network plus optional display name; activity plus scheduled count. Use 14/20 metadata and a 4px gap between identity and activity. Keep handles intact and preserve the menu’s 44px target.
- **Source:** `pages/Accounts.tsx`, `components/Account.tsx`, shared `.dot-list` styling in `styles.css`.

### Quick wins

**5. Settings: unavailable sign-in methods look unfinished.**

- **Element:** GitHub and Google rows marked “Not linked.”
- **Problem:** Neither row explains why it has no action. A user cannot distinguish an unavailable provider from a missing button. Source confirms actions depend on the provider being offered.
- **Fix:** Show “Not available in this workspace” when linking is unavailable, or omit unavailable methods. When offered, retain explicit “Link GitHub” and “Link Google” actions.
- **Source:** `pages/Settings.tsx`, `SignInMethods`.

**6. Composer and review: actual post copy is too close to metadata in scale.**

- **Element:** Desktop editor text and network-preview text.
- **Problem:** The composer capture contains extensive 13/18 typography, including its primary writing surface. On desktop, the image becomes the dominant object while the words being approved or edited look secondary.
- **Fix:** Use 16/24 for editor input and 15/22 for preview body copy. Keep handles, timestamps and limits at 13/18. Change shared roles, not individual page overrides.
- **Source:** `styles.css`, `components/compose/Composer.tsx`, `components/previews/Preview.tsx`.

**7. Agenda: the phone attention card repeats its count but gives little context about the second issue.**

- **Element:** “Needs attention 2” and “View all 2 issues.”
- **Problem:** One failure is explained fully, while the second remains an abstract number. The card takes roughly 187px before today’s schedule begins.
- **Fix:** Keep the complete first failure and its leading fix. Rename the disclosure “Show 1 more issue” and, where possible, identify its network. Reduce repeated count language rather than shrinking the reason or buttons.
- **Source:** `pages/Agenda.tsx`.

**8. History: the failure count should be an obvious shortcut.**

- **Element:** The phone’s “2 failed” beside the status selector.
- **Problem:** The first actionable failure sits below two successful records. The count looks informational rather than clearly interactive.
- **Fix:** Make it an underlined, 44px-high “Show 2 failed” filter control. Preserve chronological history as the default; do not reorder records silently.
- **Source:** `pages/History.tsx`.

**9. Composer: character-limit information is repeated.**

- **Element:** The editor’s network limits and the preview’s “X limit · 150 left” eyebrow.
- **Problem:** Desktop gives the same constraint two visual homes. This adds noise without helping the user distinguish editable copy from preview.
- **Fix:** Keep limit counts beside the editor. Reserve preview eyebrows for a warning or error, such as “X version is 12 characters over.” Keep the network identity in the preview header.
- **Source:** `components/previews/PreviewColumn.tsx`, `components/compose/Composer.tsx`.

**10. History: account totals compete with publication evidence.**

- **Element:** “Deliveries by account” sidebar.
- **Problem:** The secondary summary reserves a 280px column while publication rows need room for words, destinations and outcomes. It is less important than finding or fixing a delivery.
- **Fix:** Make the summary a disclosure above the list, or show it only at wider breakpoints when the main list retains at least 800px. Preserve its account-filtering value.
- **Source:** `pages/History.tsx`, `components/PageHeader.tsx`.

## Keep-list

- **More explicit recovery than the supplied references.** Full rejection reasons, “Fix image” before Retry, and a dedicated attention area make failure handling unusually clear.
- **A distinctive but restrained identity.** Fraunces headings, sand surfaces and sea-blue actions feel authored without overwhelming the scheduling work. Do not replace them with generic white cards and a fashionable accent.
- **Clear differences between Publishing, Scheduled and Failed.** The solid Publishing treatment is particularly effective. Preserve words and dots rather than relying on color.
- **Better demonstrated mobile adaptation.** J-Post has real phone layouts, readable account handles and measured 44px targets. The references provide no equivalent evidence.
- **Cross-network context stays attached to posts.** Network marks in rows and calendar cards are more useful than decorative profile pictures alone.
- **Focused public review.** Sender, send time, version previews, comments and one decision form form a coherent task. Simplify navigation without splitting that form.
- **A disciplined shared system.** Consistent rows, cards, typography and controls already exceed the visual consistency of the supplied Postiz set.

No files were changed, and no live interactions were tested.
