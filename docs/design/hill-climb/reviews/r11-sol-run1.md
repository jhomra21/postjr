| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.0 | 7.6 | 8.8 |
| Typography | 8.2 | 7.4 | 8.7 |
| Color and contrast | 8.7 | 7.5 | 8.5 |
| Spacing and layout | 7.9 | 7.6 | 8.8 |
| Consistency | 8.7 | 7.8 | 8.6 |
| Iconography | 8.1 | 8.0 | 8.5 |
| Clarity of state and information | 8.8 | 7.5 | 8.3 |
| Mobile | 8.3 | Not visible | Not visible |
| **Overall** | **8.3** | **7.6** | **8.6** |

Scores judge the supplied images, not unseen functionality. Overall is the mean of visible categories. Postiz’s dark product captures and Buffer’s partly staged marketing crops make comparison directional. Neither reference shows mobile, settings, or an equivalent public review page.

J-Post is close to Buffer in overall finish and stronger in explicit operational states. Its biggest weakness is information compressed into tiny calendar cards and disclosures despite generous space elsewhere.

Measured evidence supports the accessibility baseline: across 19 captures, checks report **zero contrast failures, horizontal overflow, undersized measured phone targets, or essential-text truncations**. The 67 general truncations are mostly post excerpts, not automatically defects.

## Per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | 7.6 | Small excerpts and hidden destinations make the week harder to identify at a glance. | 8.3 | Good list adaptation, but excerpts and avatar stacks still obscure post identity. |
| Agenda | 8.6 | Several competing metadata treatments slow scanning within otherwise clear groups. | 8.3 | The attention card presents too many simultaneous recovery actions. |
| Composer | 8.2 | Oversized blank editor contrasts with tiny media and collapsed secondary previews. | 8.4 | Strong send bar, but no clear page title and destination identity requires opening the picker. |
| History | 8.5 | Delivery-level detail adds density; post identity needs stronger separation from receipts. | 8.1 | Search, selection and status controls consume substantial space before results. |
| Accounts | 8.4 | Group membership is expressed as a small, ambiguous handle string. | 8.3 | Repeated account names rely heavily on small provider badges for distinction. |
| Settings | 8.2 | Profile, security summary and permanent deletion receive similar card treatment. | 8.2 | Clean stacking, but secondary explanations and actions compete with settings labels. |
| Review | 8.8 | Repeated media dominates comparison more than differences between versions. | 8.6 | Large preview media pushes alternate versions far down; two ways to reveal versions compete. |

## Ranked problems

Ranks run across both sections. Source paths are relative to `apps/web/src/`.

### Larger changes

**1. Calendar cards conceal the destination at the normal desktop size.**  
**Screen / element:** Calendar-week, event header.  
At 1440px, the cards show time, status and an abbreviated excerpt, but not the account stack. Users cannot reliably answer “which network is this going to?” without leaving the overview. The source explicitly hides the stack below `2xl`.

**Fix:** Keep a compact destination row visible at 1440px: 14px provider marks, up to two marks plus `+N`, with an account name in the detail view. Allocate a separate row rather than squeezing it beside status. Preserve the written status.  
**Source:** `pages/Calendar.tsx`, `Event`.

**2. Calendar excerpts are too small to carry post identity.**  
**Screen / element:** Calendar-week, card body and overflow list.  
Post copy uses the 13/18 metadata role. Several visible cards end after generic openings. The measured 11 desktop truncations corroborate the density, although truncation itself is expected in a calendar.

**Fix:** Use 14/20 medium for card excerpts and guarantee two readable lines. Keep time/status at 12–13px. Preserve the current overflow lane rather than shrinking everything to fit. In the open list, allow three lines and offer a clear path to the full post.  
**Source:** `pages/Calendar.tsx`; `styles.css`, `t-meta`.

**3. The composer gives blank space more weight than attached media.**  
**Screen / element:** Desktop composer, editor and attachment strip.  
A short paragraph sits above a large empty area, while the attached image is a tiny thumbnail near the bottom. The right preview becomes the only useful way to inspect the image. Buffer’s composer makes the content-and-media relationship more immediate.

**Fix:** Keep a 280–320px minimum writing area, let content grow, and place a 96–112px attachment thumbnail directly after the writing area. Keep scheduling controls anchored independently instead of stretching the content region to fill the viewport.  
**Source:** `components/compose/Composer.tsx`, `pages/Compose.tsx`, `components/compose/MediaRow.tsx`.

**6. Public review spends too much vertical space repeating the same image.**  
**Screen / element:** Review, network-version previews.  
The full-height artwork dominates the phone viewport. Reviewing differences between three network versions becomes a long vertical task. “Show all versions” and “Next version” also offer competing strategies.

**Fix:** Keep “Next version” as the primary guided path. Make “Show all versions” a quieter secondary control. Add a compact difference summary above each preview, such as “Shared copy” or “Custom text.” Offer a comparison mode with media thumbnails capped around 240px high, while retaining access to the full preview.  
**Source:** `pages/Review.tsx`, `components/previews/Preview.tsx`.

### Quick wins

**4. The phone attention card puts four choices on one line.**  
**Screen / element:** Agenda, “Needs attention” actions.  
“Fix image,” “Retry,” an ellipsis and “Review 2 issues” compete. Retry is especially questionable beside a known aspect-ratio rejection: the visible error already says the image needs changing.

**Fix:** Show one primary recovery action, “Fix image,” plus “View all 2 issues.” Move retry and other actions into the menu until the cause has been addressed. Keep the full error explanation visible.  
**Source:** `pages/Agenda.tsx`, `components/PostActions.tsx`.

**5. The phone composer lacks a clear page identity.**  
**Screen / element:** Composer, top of page.  
The first content heading is “Drafts 6,” followed by recipients and “Shared copy.” Nothing clearly says “New post” or “Edit post.” The desktop title is intentionally omitted on narrow screens.

**Fix:** Add a 24/30 page title below the app bar. Put the drafts disclosure beside it, and show a small Draft/Scheduled state underneath. Do not add another card.  
**Source:** `pages/Compose.tsx`, `components/DraftsRail.tsx`.

**7. Collapsed preview rows do not look expandable enough.**  
**Screen / element:** Desktop composer, secondary network previews.  
The narrow account rows resemble passive labels. “Compare all” helps, but each row’s individual affordance is weak.

**Fix:** Add a trailing 16px chevron to every collapsed row, rotate it on expansion, and include the provider name when the handle alone is ambiguous. Keep the current 36px desktop and 44px touch heights.  
**Source:** `components/previews/PreviewColumn.tsx`.

**8. Group membership is difficult to read and verify.**  
**Screen / element:** Accounts, “Launch channels” card; composer account picker.  
Overlapping avatars followed by comma-separated handles are compact but hard to map to networks. Similar handles make accidental membership mistakes more likely.

**Fix:** Use individual member rows or chips with provider mark and handle, 14/20 text and an 8px gap. Label the count explicitly, for example “3 accounts.” Let the group card grow rather than truncating its membership summary.  
**Source:** `pages/Accounts.tsx`, `components/AccountPicker.tsx`.

**9. History’s phone controls delay access to the actual history.**  
**Screen / element:** History, search/select/status area.  
The controls occupy two substantial rows before the first receipt. Selection is a secondary operation but receives standing space beside the main search.

**Fix:** Put “Select” in the page-header action area. Keep search full-width, then use one 44px status row with the failed shortcut aligned at its end. Use 8px between these controls and 16px before results.  
**Source:** `pages/History.tsx`.

**10. Permanent deletion needs more structural separation.**  
**Screen / element:** Settings, Delete account card.  
The destructive button is correctly colored, but its surrounding card follows immediately after ordinary profile/security cards. The boundary between routine settings and irreversible action is too subtle.

**Fix:** Add a “Danger zone” section heading, a 32px separation from routine settings, and retain the restrained outlined destructive button. Do not make the whole card bright red.  
**Source:** `pages/Settings.tsx`, `components/DeleteAccount.tsx`.

**11. The warm surfaces flatten the distinction between workspace and content.**  
**Screen / element:** Desktop calendar, accounts and settings backgrounds.  
Sand, cream, tan borders and muted active fills are coherent, but large areas merge visually. Buffer has a clearer separation between working canvas, controls and content.

**Fix:** Preserve the warm identity. Lighten the workspace background slightly, for example from `#f4ecdd` toward `#f7f2e8`, while retaining cream cards and current text colors. Keep blue reserved for active controls and primary actions. Recheck contrast after changing tokens.  
**Source:** `styles.css`.

## Keep-list

- **Explicit operational language.** Published, Publishing, Failed, Scheduled and Needs approval are written out. This is more informative than the references’ visible reliance on colored cards and provider marks.
- **Actionable failure explanations.** The Instagram aspect-ratio rejection explains the problem and offers a relevant fix. Preserve that specificity.
- **A real phone adaptation.** Calendar becomes a readable day list rather than a compressed seven-column grid. Composer scheduling stays reachable in a bottom bar.
- **Approval safeguards.** The public review shows how many versions were viewed and leads users through unread versions before approval. Neither reference demonstrates an equivalent safeguard.
- **Post grouping without losing delivery outcomes.** One post can retain per-account results rather than appearing as unrelated duplicate entries.
- **Distinctive but restrained identity.** Fraunces headings, Work Sans body text, the ferry mark and warm palette feel more authored than Postiz’s dense dark interface. Improve separation, not personality.
- **The measured baseline.** No reported essential truncation, contrast failure, horizontal overflow or undersized phone target in this set. Do not sacrifice those gains to increase density.

Read-only review completed; no files or application state were changed.
