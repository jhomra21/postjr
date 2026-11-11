| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 7.8 | 7.1 | 8.7 |
| Typography | 8.0 | 6.9 | 8.5 |
| Color and contrast | 8.1 | 7.0 | 8.4 |
| Spacing and layout | 7.4 | 6.8 | 8.6 |
| Consistency | 8.4 | 7.2 | 8.4 |
| Iconography | 8.0 | 7.5 | 8.5 |
| Clarity of state and information | 8.3 | 6.5 | 8.2 |
| Mobile | 7.6 | Not visible | Not visible |
| **Overall** | **8.0** | **7.0** | **8.5** |

Overall scores are equal-weight averages of visible categories. Reviewed all 14 J-Post light screenshots and all 16 reference PNGs.

**Comparison limits:** Buffer’s polished, cropped marketing compositions are not complete application screens. Postiz’s references mix product captures and promotional graphics. Neither set establishes mobile quality or shows settings. Publication failures and recovery are much better evidenced in J-Post’s images than in either reference set.

**Measured evidence:** `round-5/checks.json` reports **zero contrast failures, zero horizontal-overflow failures, and zero phone targets below 44×44 px**. The issues below concern hierarchy, information density, and usability, not invented accessibility failures. Contrast checks cover viewport text, not every part of the full-page phone captures. Fixed bars appearing mid-capture are not treated as positioning bugs.

## Ranked problems

Ranks apply across both groups. Source paths are relative to `apps/web/src/`.

### Larger changes

**1. The phone composer gives the scheduling decision too little room.**  
**Screen/element:** Composer, fixed send bar containing Save draft, the date/time pill, and Schedule.  
**Problem:** The longest, most consequential information must compete with two actions in 390 px. The pill deliberately truncates its text. Avoiding overflow is not enough when the concealed information determines when a post goes live.  
**Fix:** Use two rows: a full-width date/time control above, then Save draft and Schedule below. Keep controls 44 px high, with 8 px gaps and 12 px outer padding. Always expose date, time, and UTC offset. Measure the bar for its spacer rather than assuming a fixed height.  
**Files:** `components/compose/Composer.tsx`, `components/PublishButton.tsx`.

**2. The desktop week calendar spends too much opening space on empty early hours.**  
**Screen/element:** Calendar week, hourly grid beginning at 06:00.  
**Problem:** Sparse morning rows consume valuable height before the schedule becomes useful. Buffer’s image-led calendar makes the content feel immediately present; J-Post foregrounds the timetable infrastructure.  
**Fix:** Keep the full time range, but initially position the scroll area one hour before the earliest relevant post or current time. Retain roughly 64 px/hour rather than compressing cards further. Provide an explicit “Now” control.  
**File:** `pages/Calendar.tsx`.

**3. History makes users read account rows before they can recognize the post visually.**  
**Screen/element:** History, grouped post blocks.  
**Problem:** Text, summaries, network rows, separators, and actions form a repetitive ledger. Unlike Agenda, History does not carry through the post thumbnail. Finding a previously published image requires reading rather than recognition.  
**Fix:** Add a 56×56 px thumbnail beside each block’s text and summary. Keep failures expanded; allow fully successful multi-account blocks to collapse into a summary such as “Published to 3 accounts.” Preserve access to individual network receipts and actions.  
**File:** `components/PublicationItem.tsx`.

**4. Phone review makes comparison harder than approval.**  
**Screen/element:** Public review, one-open-at-a-time network previews.  
**Problem:** Compact previews shorten the page, but a client comparing custom versions must repeatedly switch and remember the previous text. The prominent approval bar is simpler than the inspection task preceding it.  
**Fix:** Preserve the viewed-version safeguard. Add “Show all versions” and explicit “Shared text” / “Custom text” labels to collapsed headers. Give the next unread version a visible “Review next” action. Do not replace the current compact default with permanently expanded cards.  
**Files:** `pages/Review.tsx`, `components/previews/Preview.tsx`.

**5. Desktop composer previews create a second reading area with its own scroll.**  
**Screen/element:** Composer, stacked network-preview column.  
**Problem:** Several previews, repeated footers, and independent scrolling compete with the writing area. Buffer’s composer reference gives destination selection and scheduling a clearer single-task hierarchy.  
**Fix:** Default to the currently edited network’s preview, with a network selector and “Compare all” option. Keep the editor approximately 560–680 px wide and preview approximately 340 px. This preserves useful previews without making every version equally prominent continuously.  
**File:** `pages/Compose.tsx`.

### Quick wins

**6. Account management lacks a clear top-level destination in the sidebar.**  
**Screen/element:** Shared desktop sidebar, Accounts heading and individual account links.  
**Problem:** Individual accounts all lead to account management, but the heading itself is not the destination. Calendar, Agenda, History, and Settings receive explicit navigation rows; Accounts uses a different convention.  
**Fix:** Add an Accounts navigation row with a reconnect count. Keep individual account shortcuts below it, visually subordinate.  
**File:** `components/Sidebar.tsx`.

**7. Calendar post titles are too small for their importance.**  
**Screen/element:** Desktop calendar cards, 13 px titles with 17 px line-height; 11 px hour labels.  
**Problem:** A post’s identity is only slightly more prominent than its supporting metadata. The interface passes contrast checks, but small type still slows scanning.  
**Fix:** Set titles to **14 px/18 px, weight 500**. Keep metadata at 12–13 px and increase hour labels to 12 px. Allow approximately 84–88 px per card if needed rather than squeezing the status row.  
**File:** `pages/Calendar.tsx`.

**8. Agenda’s phone summary appears after the information it summarizes.**  
**Screen/element:** Agenda, “Next 14 days” summary card below the schedule.  
**Problem:** On desktop the summary works as a sidebar. In the phone stack, users encounter it only after scrolling through the schedule, making it late and repetitive.  
**Fix:** Put a compact summary immediately below the page header: “N posts · N accounts · Next 14:00.” Remove the separate summary card on phone. Keep “Posts per account” folded below the schedule.  
**File:** `pages/Agenda.tsx`.

**9. Successful History blocks repeat success too many times.**  
**Screen/element:** History, published summary and individual green checks.  
**Problem:** Repeated checks and account separators give routine success considerable visual weight. Failures need to win that competition immediately.  
**Fix:** Use one green success summary per block. Render healthy account lines in neutral text; reserve colored badges and persistent recovery actions for exceptions. This is useful even before implementing collapsed blocks.  
**File:** `components/PublicationItem.tsx`.

**10. Group editing exposes destructive and maintenance actions too prominently.**  
**Screen/element:** Accounts, group cards with Delete, Edit members, and “Offered when composing.”  
**Problem:** Group administration competes with the main task of confirming connection health. “Offered when composing” also describes implementation behavior rather than the user’s choice.  
**Fix:** Move Delete into an overflow menu. Rename the switch to **“Show in composer”**. Use a normal 16 px/600 group heading with a small rename affordance instead of relying on a nearly borderless input to communicate editability.  
**File:** `pages/Accounts.tsx`.

**11. Warm surfaces need slightly stronger structural separation, not darker text.**  
**Screens/element:** Calendar, Agenda, Accounts, Settings; sand background, cream cards, pale internal rules.  
**Problem:** The palette is distinctive, but background, card boundaries, and row rules sit close together. Long operational screens can merge into one beige field despite readable text.  
**Fix:** Keep background `#F4ECDD` and cards `#FFFBF2`. Strengthen major card boundaries from `#E2D6BF` toward **`#D5C7AD`**, while retaining the lighter internal rules. Use 20 px section padding and 24 px between major sections. Do not globally darken every divider.  
**Files:** `styles.css`, relevant page card wrappers.

**12. Desktop primary creation controls are duplicated.**  
**Screens/element:** Calendar and Agenda, New post in both sidebar and page header.  
**Problem:** Two blue creation buttons pull attention away from the page-specific controls. The sidebar already supplies a persistent primary action.  
**Fix:** Keep the blue sidebar button. Make the header action a quiet outline button, or remove it when the expanded sidebar is visible. Preserve the phone floating action button.  
**Files:** `pages/Calendar.tsx`, `pages/Agenda.tsx`, `components/Sidebar.tsx`.

## Keep-list

- **Better exception handling than the supplied references demonstrate.** Needs attention, reconnect consequences, partial publication outcomes, and recovery actions make J-Post feel designed for real publishing operations. Preserve this specificity.
- **Clearer post-versus-network grouping.** One post can have several network outcomes without becoming several unrelated entries. Keep that model.
- **A more distinctive identity.** Fraunces headings, Work Sans, warm surfaces, blue actions, and the restrained ferry motif are recognizable without becoming promotional decoration.
- **Useful mobile adaptation.** Replacing the seven-column calendar with a day list is substantially better than shrinking the desktop grid. Keep folded secondary information and reachable send controls.
- **A focused public review surface.** Clients do not inherit the application sidebar or account-management machinery. Preserve planned-time context, version counts, and the safeguard against approving unopened versions.
- **An evidenced accessibility baseline.** Keep the current contrast and touch-target gains. The next pass should improve hierarchy and recognition, not trade them away for lighter text or smaller controls.

No files were changed.
