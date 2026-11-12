## Product scores

| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.2 | 7.4 | 8.8 |
| Typography | 8.5 | 7.2 | 8.7 |
| Color and contrast | 8.7 | 7.6 | 8.6 |
| Spacing and layout | 8.1 | 7.1 | 8.7 |
| Consistency | 8.6 | 7.5 | 8.8 |
| Iconography | 8.0 | 7.5 | 8.4 |
| State and information clarity | 8.4 | 7.2 | 8.0 |
| Mobile | 8.2 | Not visible | Not visible |
| **Overall** | **8.3** | **7.4** | **8.6** |

Overall scores average the visible categories. These are screenshot judgments, not interaction audits. Postiz’s smaller marketing captures limit assessment of fine typography and contrast. Neither reference set establishes mobile quality, settings quality, or failure-recovery behavior.

J-Post has the strongest visible treatment of operational problems. Buffer has the strongest composition and grouping. Postiz communicates capability, but its dark, densely packed surfaces compete for attention.

**Measured evidence:** Across 19 captured states, J-Post reports zero contrast failures, horizontal overflow, undersized phone targets, essential truncation, or detected overlaps. It uses 4–7 type pairs per capture. The 72 ordinary truncation findings include repeated screens and intentionally clamped excerpts; they are not 72 distinct defects.

## J-Post screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | **7.5** | Narrow cards sacrifice recognizable post text; state becomes a tiny dot. | **8.0** | Good adaptation, but collapsed earlier days and excerpts require more opening to reconstruct the week. |
| Agenda | **8.7** | The attention panel repeats the same failure and competes with the working queue. | **8.5** | Strong priority order, but repeated account/count cues consume scarce row space. |
| Composer | **8.0** | A large empty editor separates the words from their attachment; preview terminology is unclear. | **7.9** | Recipient identities collapse too early; previews remain behind another disclosure. |
| History | **8.5** | Delivery counts and grouped post counts need interpretation. | **8.4** | Filters take substantial opening-screen space; failure recovery is clearer than the summary. |
| Accounts | **8.3** | Identical display names outrank the handles that distinguish accounts. | **8.1** | Tall rows and secondary-line handles slow account comparison. |
| Settings | **8.6** | Account and Security have an unclear boundary around sign-in methods. | **8.4** | Longer tab labels weaken the navigation rhythm; several secondary actions compete with field values. |
| Review | **8.8** | Three portrait previews push discussion well below the content. | **8.3** | Version tabs, “Show all versions,” accordions, and “Next version” offer competing navigation models. |

## Ranked problems

Ranks run across both groups. Paths below are relative to `apps/web/src/`.

### Larger changes

**1. Calendar cards lose too much post identity.**  
**Screen/element:** Desktop calendar, week cards.

The header combines time, overlapping account marks, overflow count, and a dot-only state. A thumbnail then narrows the text further. The Thursday announcement visibly breaks a word across lines. This makes the calendar useful for locating activity, but weaker for recognizing *which* post it is.

**Fix:** Keep the account marks. Give the title the full card width by moving thumbnails out of its text row. Prefer normal word wrapping over `overflow-wrap:anywhere`, retaining emergency wrapping only for unbroken strings. Reserve three 20px title lines where the time slot permits; use the existing overflow list when it does not. Keep the documented dot-only exception below 170px rather than squeezing state words into these cards.

**Source:** `pages/Calendar.tsx`, especially the week-card title around line 414.

**2. Phone recipients become anonymous before they need to.**  
**Screen/element:** Composer, “To” control.

“4 accounts” and overlapping pictures do not let someone verify the exact destinations before scheduling. This particularly matters when the same person has multiple accounts on one network.

**Fix:** Use the desktop’s wrapping recipient chips on phones too, showing handles and network marks through six recipients. Keep one add/edit picker. Collapse only beyond six, rather than collapsing the entire set immediately.

**Source:** `components/AccountPicker.tsx`, `compact()` versus `full()`.

**3. The review page has too many ways to navigate versions.**  
**Screen/element:** Phone review, tabs, expand-all button, accordion headers, fixed decision bar.

Each control is understandable alone, but together they require the client to work out how version selection, expansion, and “viewed” progress relate. The review task should feel simpler than the publishing app.

**Fix:** Use one version-navigation model: a labeled network selector plus Previous/Next and “1 of 3 reviewed.” Keep “Show all versions” as a secondary alternative, not an equally prominent full-width control. Preserve explicit approval of all versions and the unread-version warning.

**Source:** `pages/Review.tsx`, version controls and decision bar around lines 203–250 and 400.

**4. Account identity changes hierarchy between surfaces.**  
**Screen/element:** Accounts list and composer account picker.

Bluesky and Mastodon both lead with “Jordan Ellis” in Accounts, while other rows lead with handles. The picker leads with handles but puts the network alongside them. Users must read different positions to distinguish destinations.

**Fix:** Standardize the shared anatomy: handle as the primary line; network and optional display name beneath it. Give picker options the same two-line structure, a minimum 52px row, and no handle ellipsis. Do not duplicate handles elsewhere to compensate.

**Source:** `pages/Accounts.tsx` around lines 98–108; `components/AccountPicker.tsx` around lines 75–84; shared `components/Account.tsx`.

### Quick wins

**5. The composer still separates text from its attachment with empty space.**  
**Screen/element:** Desktop composer, shared-copy editor.

The short paragraph ends well above its thumbnail. The attachment feels parked at the bottom of a form rather than attached to these words.

**Fix:** Keep the editor’s 160–220px minimum overall surface, but do not apply that minimum to the textarea alone. Let the textarea grow with content and place media 12px beneath it; any remaining minimum-height space belongs below that group.

**Source:** `components/compose/CopyTabs.tsx`, `bodyClass`; attachment placement in `components/compose/Composer.tsx`.

**6. “Tightest limit · X” explains the implementation, not the user’s situation.**  
**Screen/element:** Desktop composer, preview eyebrow.

The phrase does not immediately explain why X is shown first or what remains available.

**Fix:** Replace it with **“X limit · 150 characters left”**, using the live count. Keep the selected account’s identity in the preview header.

**Source:** `components/previews/PreviewColumn.tsx`, line 63.

**7. Offscreen calendar overflow is less informative than collision overflow.**  
**Screen/element:** Desktop calendar, bottom “+1 later” links.

Collision overflow names a time and can name failures. Bottom overflow says only “later,” so users cannot judge whether to open it.

**Fix:** Use **“+1 at 18:00”**, or **“+2 later · 1 failed”** when applicable. Give these links a persistent underline, matching collision overflow, rather than relying on hover.

**Source:** `pages/Calendar.tsx`, bottom overflow around lines 695–713. The collision overflow around lines 578–592 already supplies the better pattern.

**8. Identical failures still get repeated correction controls.**  
**Screen/element:** Desktop Agenda, Needs attention panel.

The common image-aspect-ratio error is grouped, but each post repeats “Fix image.” The second button is quieter, which helps, yet the panel still suggests two separate explanations for one problem.

**Fix:** Keep one full error explanation. Label the group **“2 posts need an image change.”** Show each affected post with a quiet **“Edit image”** action; reserve the solid button for the selected or first correction. Keep Retry secondary.

**Source:** `pages/Agenda.tsx`, attention panel.

**9. History’s count model is accurate but unnecessarily cryptic.**  
**Screen/element:** History summary and state badges.

“18 deliveries from 10 posts,” “All deliveries (18),” and “Published 2/2” mix two counting units. Someone checking whether a campaign went out must translate the fraction.

**Fix:** Retain the post/delivery distinction, but label grouped results **“Published · 2 accounts”** and partial results **“1 published · 1 failed.”** Use “delivery” consistently in filters and explain it once as one post sent to one account.

**Source:** `pages/History.tsx`; grouped results in `components/PublicationItem.tsx`.

**10. Sign-in methods sit on the wrong side of the Settings boundary.**  
**Screen/element:** Settings, Account tab.

Account shows passwords, passkeys, GitHub, Google, and “Manage sign-in methods” while a Security tab is immediately available. The page does not make that division predictable.

**Fix:** Keep identity, email verification, and Danger zone under Account. Put sign-in methods under Security. If Account needs a shortcut, use one “Manage sign-in methods” row instead of repeating the inventory.

**Source:** `pages/Settings.tsx`.

## Keep-list

- **Failure reasons and correction-first actions.** J-Post exposes the actual Instagram rejection and offers “Fix image.” Neither reference set demonstrates recovery this clearly.
- **A genuinely coherent visual identity.** Fraunces headings, Work Sans, sand surfaces, and restrained sea blue feel more distinctive than Postiz’s dense dark panels or Buffer’s more conventional product styling.
- **Clear separation between Publishing and Scheduled.** Solid blue versus quiet tint works particularly well in Agenda and History.
- **Visible destination marks.** Even small calendar cards retain network identity. Do not remove those marks to buy room for decoration.
- **Phone layouts designed for the task.** The list adaptation, top-bar New post action, and reachable scheduling controls are strengths, not desktop compromises.
- **Explicit review scope.** “Approve all 3 versions,” viewed progress, and network-specific previews make the client’s decision concrete.
- **Restrained danger styling.** Rust calls attention to failures and deletion without coloring ordinary work as urgent.
- **Measured baseline quality.** No reported contrast, overflow, essential-truncation, or phone-target failures is a strong foundation. Improve information grouping without destabilizing it.
