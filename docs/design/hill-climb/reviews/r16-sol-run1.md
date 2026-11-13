| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.2 | 7.3 | 8.7 |
| Typography | 8.4 | 7.2 | 8.5 |
| Color and contrast | 8.7 | 7.3 | 8.5 |
| Spacing and layout | 7.9 | 7.2 | 8.7 |
| Consistency | 8.7 | 7.6 | 8.6 |
| Iconography | 7.8 | 7.7 | 8.3 |
| Clarity of state and information | 8.5 | 7.1 | 8.2 |
| Mobile | 8.0 | Not visible | Not visible |
| **Overall** | **8.3** | **7.3** | **8.5** |

Scores cover only the supplied images. All nine Postiz PNGs and seven Buffer PNGs were reviewed. Their marketing crops do not establish mobile quality, settings quality, or failure recovery. Overall scores average the visible categories, so they are not complete product rankings.

J-Post has a stronger identity and clearer failure handling than these references. Buffer still leads in spatial efficiency and immediate comprehension.

## J-Post screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| calendar-week | 7.8 | Simultaneous posts become narrow text fragments; ordinary states require decoding dots and edges. | 8.3 | Clear daily list, but repeated card chrome limits how much of the week is visible. |
| agenda | 8.6 | Recipient clusters compete with post text for width despite available space. | 8.5 | Strong recovery hierarchy; several-network destinations are harder to identify than single-account destinations. |
| composer | 7.9 | Canvas, dock, drafts and previews divide attention into several competing regions. | 7.5 | Four recipients consume five lines before writing begins; preview and delivery information fall below the first viewport. |
| history | 8.5 | Account clusters and their secondary handle lines make the central column unnecessarily busy. | 8.5 | Good reading order, but overlapping account pictures obscure network identities. |
| accounts | 8.6 | The persistent connection catalog makes a routine management page longer than necessary. | 8.2 | Clear account rows; groups and the connection catalog create a long tail below them. |
| settings | 8.7 | Sound structure, although the broad container and compact values leave a somewhat loose composition. | 8.5 | Clear and orderly; tab navigation is less immediately scannable than the account content. |
| review | 8.3 | A narrow preview, wide conversation and narrower form create three different reading widths. | 8.1 | Media pushes the decision far down; the jump button helps, but grouped-version approval wording remains ambiguous. |

The supplied [checks.json](/C:/Users/jhonr/Documents/j-post/docs/design/hill-climb/round-16/checks.json) reports **zero** contrast failures, horizontal overflow, undersized measured phone targets, essential-text truncations and overlaps across 19 captures. There are 78 general truncation detections, including repeated content across open states. Clamped post excerpts are not inherently defects.

## Ranked problems

Ranks run across both groups.

### Larger changes

**1. Phone composer: recipients displace the writing task.**  
**Element:** The “To” control.

Four selected accounts occupy four chip rows, followed by an Add account row. Together with the title and time field, this puts the first editable words roughly halfway down the screen. The user has already chosen the recipients, but they continue to dominate the composition.

**Fix:** Keep one recipient control, but let chips use the entire editor width rather than the narrow space after an inline “To”. Put “To” on a compact label line; target two chip rows for this four-account example. Preserve full handles and network marks. Keep the existing six-chip collapse threshold.

**Source:** [AccountPicker.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/AccountPicker.tsx), specifically `phoneRow()` and the enclosing flex layout.

---

**2. Agenda and History: multi-account destinations are less legible than single-account destinations.**  
**Element:** Overlapping avatar stacks.

A single-account post gets a readable handle and network badge. Several-account posts become overlapping faces with tiny badges and “+1”. The user must inspect more closely precisely when the delivery is more complex. Repeated profile imagery compounds this.

**Fix:** In compact list footers, use separate 20px network marks with a 4px gap, rather than overlapping 24px photos. Keep the disclosure as one control, and reveal full account identities inside it. Preserve photos in account-management rows and other identity-focused contexts.

**Source:** [Account.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Account.tsx), [PublicationItem.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx). Fix the shared compact-recipient presentation, not individual pages.

---

**3. Desktop calendar: simultaneous posts sacrifice identification to spatial positioning.**  
**Element:** Two cards placed side by side within one day.

The half-width cards reduce post text to short, heavily wrapped fragments. Time, state and destination consume most of the usable width. The calendar tells me that something exists more effectively than it tells me which post it is.

**Fix:** Below a practical card width of approximately 120px, show one full-width lead card and an explicit overflow link, such as “+1 at 09:00”. Keep failed posts visible first, or retain the failure count in that link. Use the existing expanded list for identification rather than squeezing two miniature reading surfaces together.

**Source:** [Calendar.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx), `SIDE_MAX`, `stackBlocks()` and `WeekGrid`.

---

**7. Accounts: connecting another network takes too much permanent page space.**  
**Element:** The “Add an account” catalog below connected accounts and groups.

The page already has a prominent Add account action. Repeating the entire catalog in normal flow dilutes the management view and substantially lengthens the phone page.

**Fix:** Keep connected accounts and groups in the default view. Open the connection catalog from Add account, using a dialog on desktop and a sheet on phone. Retain a compact inline invitation only when no accounts are connected.

**Source:** [Accounts.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Accounts.tsx), [AddAccount.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/AddAccount.tsx).

### Quick wins

**4. Review: the approval action does not clearly name its scope.**  
**Element:** “Approve this version” beneath a preview shared by three networks.

The page says “3 networks · same text and image”, offers network switches, then asks the client to approve “this version”. That can mean the currently displayed network or the whole shared group. Identical content does not necessarily mean identical network rendering.

**Fix:** Match the button to the actual approval scope. If the decision covers the post, use **“Approve post”**, with “Applies to X, Bluesky and Instagram” immediately above the actions. If approval is version-specific, explicitly name that version and its networks. Keep the unified comment-and-decision form.

**Source:** [Review.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx).

---

**5. Composer: the price is hidden behind a generic disclosure.**  
**Element:** “Delivery details”.

The estimated X charge is inside a closed disclosure whose label gives no indication that money is involved. A user can reach Schedule without seeing the price.

**Fix:** When X is selected, put **“Estimated X cost: 2¢ per post”** in the disclosure’s visible summary. Keep shortcuts and explanatory details inside. Show the actual calculated amount, not a fixed example.

**Source:** [Composer.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/Composer.tsx), `delivery-details`.

---

**6. Phone account picker: there is no explicit completion action.**  
**Element:** The open recipients popover.

The menu reaches the bottom edge and presents a long checkbox list without a visible Done action. Because changing a checkbox leaves it open, users must infer how to return to writing.

**Fix:** Add a persistent 44px footer action, **“Done · 4 selected”**, outside the scrolling choices. Give the list its own scroll area and retain dismissal by tapping outside.

**Source:** [AccountPicker.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/AccountPicker.tsx), `menu()`.

---

**8. Composer: “Tightest limit” describes the calculation, not the user’s task.**  
**Element:** Character-limit counter.

“Tightest limit: X · 150 left” adds an unnecessary comparative term. The relevant information is simply which network constrains the post and how much room remains.

**Fix:** Use **“X limit · 150 left”**. Keep the existing red over-limit treatment and per-network warnings.

**Source:** [Counter.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/Counter.tsx). This also brings the copy back into line with the project’s design rules.

---

**9. Desktop review: related content uses inconsistent widths.**  
**Element:** Preview, comments and decision form.

The preview occupies a narrow left-hand column, comments span most of the page, and the comment field contracts again. This makes one decision flow feel like three independently placed sections.

**Fix:** For one shared version, use a consistent reading column of roughly **640px** for the preview region, conversation and decision form. Keep the network preview itself at its appropriate width within that column. Expand into a multi-column layout only when there are genuinely different versions to compare.

**Source:** [Review.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx).

## Keep-list

- **Failure recovery is better explained.** Agenda names the rejection, shows the reason in full and leads with Fix image rather than blindly encouraging Retry. Neither reference set demonstrates this as clearly.
- **Publishing states are easier to distinguish.** Solid Publishing, quiet Scheduled and rust Failed create a useful hierarchy without making the whole interface colorful.
- **The visual identity is stronger than Postiz’s supplied screens.** Fraunces headings, Work Sans, sand surfaces and restrained sea blue feel coherent and recognizable.
- **Phone layouts are genuinely adapted.** Calendar becomes a readable daily list; rows reorganize rather than compressing a desktop table. Preserve that approach.
- **Account identity is unusually well protected.** Full handles, network labels and the deliberate no-photo fallback are valuable, especially in account management.
- **The review form keeps comments and decisions together.** Preserve this instead of separating approval from the explanation that accompanies it.
- **The interface exposes operational context.** Time zones, recurring schedules, account-level failures and next scheduled post are useful product information, not decoration.

This is a focused refinement job, not a visual redesign. Preserve the identity and state system; spend the next pass on recipient legibility, composer space and calendar density.
