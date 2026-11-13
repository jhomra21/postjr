| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.3 | 7.4 | 8.8 |
| Typography | 8.5 | 7.0 | 8.7 |
| Color and contrast | 8.8 | 7.2 | 8.3 |
| Spacing and layout | 8.0 | 7.3 | 8.7 |
| Consistency | 8.7 | 7.7 | 8.6 |
| Iconography | 8.2 | 7.6 | 8.6 |
| Clarity of state and information | 8.3 | 6.6 | 7.9 |
| Mobile | 8.1 | Not visible | Not visible |
| **Overall** | **8.4** | **7.3** | **8.5** |

Scores judge only the supplied images, not unseen behavior. Reference overall scores exclude mobile. Their failure recovery and settings are not shown; approval appears only partially in Buffer. Promotional backgrounds and artificial screenshot crops do not count against either product.

**J-Post is close to Buffer in visible quality and ahead of Postiz in readable operational information.** Its remaining weaknesses are mostly density and prioritization, not its visual identity.

The supplied [checks.json](C:/Users/jhonr/Documents/j-post/docs/design/hill-climb/round-15/checks.json) reports no contrast failures, horizontal overflow, undersized phone targets, essential truncation, or measured overlaps across 19 captures. Typography stays within 4–6 size/line-height pairs. Its 71 truncation findings include repeated captures of the same screens, not 71 separate defects. Intentional post excerpts are not automatically problems.

## Per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| calendar-week | **7.7** | Narrow text-heavy cards require considerable reading while hiding routine state words. | **8.1** | The chronological list is readable, but controls and repeated row metadata make the first viewport busy. |
| agenda | **8.5** | Dense rows are orderly, but long excerpts and account/state controls compete for attention. | **8.2** | Each post needs several visual bands, reducing how many upcoming items can be compared. |
| composer | **8.5** | Recipients, version controls and delivery information give the editor several competing headers. | **7.9** | Four recipient chips occupy several lines before the writing area; the open picker adds another long surface. |
| history | **8.3** | Failed account copies repeat the same explanation and recovery controls. | **8.0** | Repeated failure detail makes the history feel like an incident log rather than a scan of outcomes. |
| accounts | **8.6** | Account and group sections are clear, but routine controls have nearly as much presence as account identity. | **8.4** | Tall account/group blocks make comparison slower, though handles remain readable. |
| settings | **8.5** | Clear sections, but the sign-in methods card is disproportionately prominent for routine account information. | **8.1** | Full-width actions under individual sign-in methods inflate a short list into a long form. |
| review | **8.6** | Strong previews, but the comments and decision sit substantially below the content being assessed. | **8.2** | Version controls and the large preview put the decision well beyond the first viewport; the jump link helps. |

## Ranked problems

Ranks are global; implementation size is separated below.

### Larger changes

**1. Desktop calendar: too much reading for too little recognition.**

- **Element:** Week cards.
- **Problem:** Many cards present several narrow lines of text, tiny destinations and a routine state dot. The viewer must inspect each card rather than recognize the week’s shape. The measured 11 clipped excerpts support the density concern, though clipping itself is appropriate.
- **Fix:** Give week cards a consistent hierarchy: time/state, one destination row, then at most three lines of post text. Keep complete text available through the existing overflow/detail surface. Add a compact Scheduled/Published legend near the view controls so the permitted dot-only treatment has a visible explanation. Do not remove network marks to make room.
- **Source:** [Calendar.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx), [ReviewBadge.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/components/ReviewBadge.tsx).

**2. History: repeated identical failures obscure the overall result.**

- **Element:** Expanded account-copy failures.
- **Problem:** The same image refusal and similar recovery controls recur beneath individual accounts. Quieting subsequent buttons helps, but users still reread the reason to determine whether these are different problems.
- **Fix:** Within one post, group copies sharing the exact failure reason. Show the affected accounts together, the full reason once, one **Fix image** action, and secondary **Retry failed accounts**. Keep distinct failures separate and individual account receipts accessible. Do not group unrelated posts into one recovery action.
- **Source:** [PublicationItem.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx), especially `failureKey`, `PostBlock` and expanded copy rendering.

**3. Phone composer: recipient selection takes too much space and has no explicit finish.**

- **Element:** “To” chips and open account picker.
- **Problem:** The selected handles consume several lines before writing starts. Opening the picker produces a long checklist without a visible Done action. Outside-tap dismissal may work, but its completion is not visually obvious.
- **Fix:** Preserve every handle and the six-chip rule. On phones, use 20px network-only marks in the selected chips instead of 24px photos with badges; keep 8px chip gaps and natural wrapping. Present the checklist in a contained sheet with an **Accounts · 4 selected** header and a 44px **Done** button. Apply selections immediately; Done only dismisses.
- **Source:** [AccountPicker.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/components/AccountPicker.tsx), [Account.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/components/Account.tsx), [sheet.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/ui/sheet.tsx).

### Quick wins

**4. Desktop calendar: shortened review labels lose the action’s meaning.**

- **Element:** “Review”, “Changes” and “Approval” state labels.
- **Problem:** These identify topics, not unambiguous states. “Changes” does not tell a user that someone requested them. A tooltip is insufficient for rapid scanning.
- **Fix:** Keep **Awaiting approval** and **Changes requested** in full. Permit a two-line state area on affected cards, with 14px/20px type, rather than shortening these labels. Preserve the full failure word too.
- **Source:** [ReviewBadge.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/components/ReviewBadge.tsx), particularly `REVIEW_SHORT` and `chipOf`; [Calendar.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx).

**5. Phone settings: sign-in method actions unnecessarily become separate rows.**

- **Element:** Change password, Add passkey and Link Google.
- **Problem:** Each action reads like a full-width form submission, increasing page length and separating the action from its method.
- **Fix:** Let compact `SettingRow` place its action beside the label/state when it fits. Use a minimum 44px action height, 12px column gap and 12px vertical row padding. Fall back to a separate line only when the content actually needs it.
- **Source:** [SettingsCard.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/components/SettingsCard.tsx), specifically the unconditional phone `basis-full` action wrapper; [Settings.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Settings.tsx).

**6. Public review: the route to the decision is visually subordinate.**

- **Element:** “Go to decision”.
- **Problem:** The preview rightly dominates, but the navigation to the actual task looks like minor metadata. A client can read the page as a presentation rather than a request requiring a response.
- **Fix:** Make **Go to decision** a 44px outlined button directly below the review context. Keep comments above the single decision form. Do not add duplicate Approve buttons above content or bypass the existing unseen-version safeguard.
- **Source:** [Review.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx), around the review header and decision anchor.

**7. Composer: the recipient and version layers need clearer separation.**

- **Element:** Account chips, copy heading and version tabs.
- **Problem:** Several adjacent controls refer to accounts in different ways: where the post goes versus which text version is being edited. Their proximity makes the distinction harder to learn.
- **Fix:** Keep recipients in one “To” block. Add a single subtle divider and 12px separation before the version controls. Label the shared editor **Shared text** and preserve account-specific tabs for customized versions. Do not repeat the recipient set as another network list.
- **Source:** [Composer.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/Composer.tsx), [CopyTabs.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/CopyTabs.tsx).

## Keep-list

- **The Ferry identity.** Fraunces headings, Work Sans and sand/sea colors feel more authored than Postiz’s dark dashboard and less generic than Buffer’s white panels.
- **Explicit operational states.** Failed, Publishing and review states communicate more than the unexplained colored bars/dots in the reference calendars.
- **Fix-first failure recovery.** Full explanations with **Fix image** ahead of Retry are stronger than anything demonstrated in either reference set.
- **Readable account identity.** Full handles, network marks and the missing-photo fallback matter more than decorative avatar stacks.
- **The phone calendar’s list treatment.** It preserves useful content instead of shrinking a seven-column desktop calendar.
- **One review decision form.** Name, comment and decisions belong together. Keep the required explanation for requested changes and the unseen-version safeguard.
- **The accessibility baseline.** Preserve the measured contrast, target sizes and lack of overflow. Do not trade these for Buffer-like visual compactness.

No files were changed and no application commands were run.
