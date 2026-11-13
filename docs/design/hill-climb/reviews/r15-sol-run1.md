| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.2 | 7.5 | 8.8 |
| Typography | 8.4 | 7.3 | 8.5 |
| Color and contrast | 8.7 | 7.8 | 8.6 |
| Spacing and layout | 8.0 | 7.4 | 8.7 |
| Consistency | 8.7 | 7.8 | 8.6 |
| Iconography | 8.1 | 7.9 | 8.5 |
| Clarity of state and information | 8.6 | 7.4 | 8.3 |
| Mobile | 8.0 | Not visible | Not visible |
| **Overall** | **8.3** | **7.6** | **8.6** |

Scores judge the supplied images, not unseen functionality. Reference overall scores exclude mobile. Their marketing crops also limit assessment of settings, failures, and long-content behavior. J-Post’s overall includes mobile, so the comparison is not perfectly equivalent.

J-Post has a stronger identity and better visible failure handling than either reference. Buffer remains ahead in compositional ease: its primary task and supporting controls separate more immediately. Postiz offers richer media tooling, but its dark, dense interface is not a visual standard J-Post needs to copy.

## Per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | **7.6** | Side-by-side cards sacrifice too much post recognition to narrow columns. | **8.2** | Fold, statistics, date strip, and controls delay the first post; cards still shorten meaningful copy. |
| Agenda | **8.5** | Recipient metadata, thumbnails, states, and draft rail compete in the busiest rows. | **8.1** | Attention summary and page controls consume much of the first viewport. |
| Composer | **8.2** | Editor, drafts, and preview create several competing reading starts. | **7.7** | Four recipient chips become a tall stack before writing begins. |
| History | **8.5** | Repeated failure explanations interrupt an otherwise efficient archive. | **8.3** | Long failure rows break the scanning rhythm; ordinary rows work well. |
| Accounts | **8.6** | Recent activity and scheduled counts are useful, but failure navigation could be more explicit. | **8.4** | Scheduled counts look like useful destinations but require opening the menu. |
| Settings | **8.6** | Clear structure, but email verification spreads one task across several visual fragments. | **8.3** | Verification and sign-in actions create more vertical layering than their content warrants. |
| Review | **8.3** | Identical versions repeat substantial content and imagery. | **8.1** | “Approve this version” under-explains that the merged preview covers three networks. |

The supplied [checks.json](/C:/Users/jhonr/Documents/j-post/docs/design/hill-climb/round-15/checks.json) reports **zero** contrast failures, overflow, overlap, undersized phone targets, or essential-text truncations across 19 captures. There are **71 detected text truncations**, including repeated detections in open-state captures, and **4–6 type pairs per capture**. Those truncations are not automatically defects; the calendar’s loss of recognizability is the consequential case.

## Ranked problems

Ranks apply across both groups. These are refinements to a sound system, not grounds for replacing it.

### Larger changes

**1. Desktop calendar: concurrent posts become unreadable slivers.**  
**Element:** Side-by-side week cards.  
Time, state, destination marks, thumbnail, and post words compete inside roughly half a day column. The card still exists geometrically, but no longer reliably answers “which post?”

**Fix:** Allow side-by-side cards only when each receives at least **140px**. Otherwise show one readable card and a descriptive overflow link, such as **“+2 at 09:00 · 1 needs approval”**. Keep failed and review states explicit. Do not solve this by shrinking typography.

Source: [Calendar.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx), particularly `SIDE_MAX`, `stackBlocks`, and `Event`.

**2. Phone composer: recipients dominate the writing surface.**  
**Element:** “To” chip collection.  
The four selected handles each occupy a row. Confirming destinations is important, but the recipient block makes writing feel secondary.

**Fix:** Keep every chip through six recipients, as the design rules require. Reduce internal chip padding and avatar-to-handle gap from **8px to 4px**, aiming to fit the two shorter handles together at 390px. Let long handles occupy a full row without breaking. Keep the collection’s existing **44px-minimum** trigger rather than enlarging every decorative chip into a separate target.

Source: [AccountPicker.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/AccountPicker.tsx), `phoneRow`.

**5. Desktop review: identical previews multiply reading work.**  
**Element:** Network preview columns.  
Repeating the same copy and image makes the reviewer compare content that has not changed. The phone capture already communicates the shared content more efficiently.

**Fix:** Group identical copy and media on desktop too. Label the group **“Same copy for X, Bluesky, and Instagram”**, then offer network preview tabs for checking presentation differences. Keep genuinely customized versions separate.

Source: [Review.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx), `versions` and the preview grid.

### Quick wins

**3. Public review: approval scope is too implicit.**  
**Screens:** Review, especially phone.  
**Element:** “Approve this version.”  
The visible preview represents X, Bluesky, and Instagram together. “This version” is technically defensible but makes the client infer the decision’s reach.

**Fix:** Add **“Your decision applies to X, Bluesky, and Instagram.”** immediately above the actions. Use **“Approve for 3 networks”** for this grouped state. Preserve the existing safeguard for unopened, distinct versions.

Source: [Review.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx), `approveLabel` and `Decision`.

**4. Recipient stacks obscure network recognition.**  
**Screens:** Agenda, history, calendar.  
**Element:** Overlapping account marks.  
Identical profile pictures and partially covered network badges make several destinations harder to distinguish than the surrounding text. This is most noticeable in compact row footers.

**Fix:** Use separated network marks in compact stacks, with **2px gaps**, rather than overlapping profile images. Keep profile photos in account identity rows and larger recipient chips. Preserve the full account names in accessible labels and expanded details.

Source: [Account.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Account.tsx), `AccountStack`, and [PublicationItem.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx), `PostEntry`.

**6. History repeats the same long failure explanation.**  
**Screens:** History, desktop and phone.  
**Element:** Instagram failure details.  
Two deliveries repeat the full aspect-ratio explanation. The archive’s chronology becomes harder to scan without adding diagnostic value.

**Fix:** Keep the full reason available, but phrase it for scanning: **“Image shape isn’t supported. Instagram accepts 4:5–1.91:1.”** Keep **Fix image** first and Retry secondary. Use the same shared wording in Agenda.

Source: [PublicationItem.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx). Apply the wording at the shared failure-message boundary, not separately in each page.

**7. Phone accounts: scheduled counts promise a shortcut they do not provide.**  
**Element:** “7 scheduled,” “8 scheduled,” and equivalent counts.  
These are exactly the details someone may want to inspect, but the direct action is hidden in the ellipsis menu.

**Fix:** Make the activity/count footer a **44px-high “7 scheduled →”** link to that account’s filtered calendar. Keep the ellipsis for connection management.

Source: [Accounts.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Accounts.tsx), `Row` and `scheduledLink`.

**8. Settings: verification is visually fragmented.**  
**Element:** Email address, “Not verified,” verification button, and explanatory sentence.  
One account-maintenance task is distributed across several lines, while the explanation is less clearly attached to its address.

**Fix:** Keep the address first. Put the status and verification action in one wrapping flex row with an **8px gap**, then place the explanation directly underneath with **4px spacing**. Preserve the current type roles and touch target.

Source: [Settings.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Settings.tsx), email verification and Profile section; shared row layout in [SettingsCard.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/SettingsCard.tsx).

## Keep-list

- **The warm, coherent identity.** Fraunces, Work Sans, sand surfaces, and sea blue distinguish J-Post without decorating every control. It feels less generic than either reference.
- **Failure-first information.** Agenda’s attention section, full reasons, and fix-led actions outperform the failure information visible in the supplied references.
- **State discipline.** Solid Publishing, quiet Scheduled, neutral review states, and rust failures communicate useful distinctions without a rainbow of competing colors.
- **Readable account identity.** Intact handles, explicit networks, and the no-photo fallback are stronger than relying on profile pictures alone.
- **The phone calendar’s day-list adaptation.** It preserves the scheduling task instead of squeezing a desktop grid onto a phone. Neither reference supplies mobile evidence to compare against.
- **The unified review form.** Comments above one name/comment/decision form make approval ownership clear. Keep that structure while clarifying scope.
- **The measured foundation.** Zero detected contrast, overflow, overlap, and touch-target failures is worth protecting. Improve information allocation, not by reducing text sizes or hit areas.
