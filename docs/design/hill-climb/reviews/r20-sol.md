| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.3 | 7.4 | 8.8 |
| Typography | 8.5 | 7.5 | 8.7 |
| Color and contrast | 8.8 | 7.6 | 8.6 |
| Spacing and layout | 8.1 | 7.3 | 8.8 |
| Consistency | 8.7 | 7.6 | 8.8 |
| Iconography | 8.4 | 7.8 | 8.5 |
| Clarity of state and information | 8.6 | 7.1 | 8.1 |
| Mobile | 8.2 | Not visible | Not visible |
| **Overall** | **8.5** | **7.5** | **8.6** |

Scores reflect the supplied images, not unseen functionality. Reference overall scores exclude mobile. Their marketing crops also provide less evidence about failures and settings than J-Post’s realistic fixtures.

J-Post is close to Buffer’s visual quality and clearer about operational problems. Its remaining weaknesses are information placement and responsive row composition, not its visual identity.

## J-Post screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | 7.9 | Tall cards hide nearby posts; overflow links conceal important states. | 8.5 | Too much navigation and summary material precedes today’s posts. |
| Agenda | 8.6 | Repeated failure actions compete inside an otherwise strong attention section. | 8.1 | Time, words and recipient information consume separate vertical bands. |
| Composer | 8.4 | Scheduling controls wrap awkwardly; canvas notes are too small to read comfortably. | 8.2 | Recipient and customization controls push the writing area down. |
| History | 8.5 | Mixed-result entries remain substantially denser than successful entries. | 8.0 | Dates fall onto isolated lines, making every entry taller. |
| Accounts | 8.7 | Connection instructions overwhelm the secondary column. | 8.1 | Scheduled counts lose their direct-link affordance; connection instructions create a long tail. |
| Settings | 8.8 | The unverified email’s next step could be more prominent. | 8.7 | Email verification creates a noticeably busier row than other settings. |
| Review | 8.8 | Preview-appearance controls add weight before the content. | 8.2 | Two apparent decision buttons actually perform the same navigation action. |

**Measured evidence:** [checks.json](C:/Users/jhonr/Documents/j-post/docs/design/hill-climb/round-20/checks.json) reports no detected contrast failures, horizontal overflow, undersized phone targets, essential-text truncation or overlaps across 21 captures. Screens use four to six type pairs. The 53 general truncation detections include repeated captures and intentional post excerpts; they are not 53 separate defects.

## Ranked problems

Ranks are global; effort groups distinguish quick wins from larger changes.

### Quick wins

**2. Calendar overflow hides the state of the hidden post.**  
**Screen/element:** Desktop week calendar, Wednesday’s “+1 more · 09:55” link.  
The hidden post is **Publishing**, but the closed calendar gives no indication. Users checking whether something is currently going out must open an ordinary-looking overflow link.

**Fix:** Preserve failure priority, then include other consequential states: `+1 · Publishing` or `+2 · 1 awaiting approval`. Keep time secondary. This extends the existing failure-aware overflow pattern rather than introducing another indicator.  
**Source:** [Calendar.tsx, `MoreOnDay`](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx).

**3. Phone review buttons promise decisions but only navigate.**  
**Screen/element:** Public review, fixed “Approve post” and “Request changes” buttons.  
Both call the same function, scroll to the decision form and focus Name. The distinction communicated by the buttons disappears immediately after tapping.

**Fix:** Use one `Review and respond` navigation button. Keep the two actual decisions in the existing form after the comment thread. Alternatively, preserve the selected intent and focus the relevant field, especially Comment for Request changes.  
**Source:** [Review.tsx, `toDecision` and `review-bar`](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx).

**4. Desktop composer footer separates scheduling from the rest of the action row.**  
**Screen/element:** Composer, Save draft / client approval / save status / time / Schedule.  
The time and primary action wrap underneath the other controls. The primary workflow reads like an accidental second toolbar.

**Fix:** Give the footer two intentional rows: secondary actions and save status above; time plus Schedule together below, right-aligned, with a 12px gap between rows. Do not widen the editor merely to accommodate every label.  
**Source:** [Composer.tsx, `schedule-footer`](C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/Composer.tsx).

**5. Scheduled counts stop being links on phones.**  
**Screen/element:** Accounts, “7 scheduled”, “8 scheduled” and equivalent counts.  
Desktop exposes a direct route to the account’s schedule. Phone renders plain text and moves that route into the menu. The most useful routine account action becomes less discoverable on the device where navigation costs more.

**Fix:** Keep the count as an underlined link at every width, with a 44px-high inline-flex target on phone. Let that activity row grow instead of hiding the action.  
**Source:** [Accounts.tsx, `scheduledLink` and phone activity row](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Accounts.tsx).

**7. Identical failures still produce competing primary buttons.**  
**Screen/element:** Desktop Agenda, the two Instagram image failures.  
The shared explanation is good, but repeating solid “Fix image” buttons makes the group read as several equally urgent starting points.

**Fix:** Keep one solid Fix image action for the first item. Use underlined Fix image links for subsequent items, retaining their individual destinations. Keep Retry secondary or in the menu.  
**Source:** [Agenda.tsx, `AttentionGroup` and `AttentionItem`](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Agenda.tsx).

**9. Phone calendar spends too much space before the first post.**  
**Screen/element:** Week calendar header, statistics, timezone, day strip and earlier-post disclosure.  
The first current-day post starts roughly 370px down the viewport. The controls are individually reasonable, but together consume nearly half the first screen.

**Fix:** Keep title/navigation first. Put `14 posts · UTC` on one metadata line, retain the attention summary beneath it, and reduce the gaps around the day strip to 8–12px. Preserve the failure-aware earlier-post disclosure and all 44px targets.  
**Source:** [Calendar.tsx, `facts` and `DayList`](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx).

### Larger changes

**1. Shared phone rows still strand information on separate lines.**  
**Screens/element:** History footer; Agenda time/header and footer.  
History’s date sits alone below the state/account cluster. Agenda puts time above the words while recipient information sits below them. This lengthens the list and makes users assemble one post from several vertical fragments. Clean overlap checks do not catch this.

**Fix:** Repair `PostEntry`’s shared anatomy. Keep state, recipients and time in one footer. When space runs out, compact the account summary to logos and one count before allowing the timestamp onto a separate line. Keep menu and chevron at the right. Preserve full account identities in the expanded details.  
**Sources:** [styles.css, entry-grid and foot rules](C:/Users/jhonr/Documents/j-post/apps/web/src/styles.css:310), [PublicationItem.tsx, `PostEntry`](C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx:66), [Agenda.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Agenda.tsx:166).

**6. Week-card height creates overflow even in a lightly populated calendar.**  
**Screen/element:** Desktop week calendar, cards and collision stacks.  
Four posts on Wednesday already require hidden entries. Cards spend substantial height on time/state, logos, handle and several excerpt lines. Their visual footprint also resembles a duration, although these are publishing events.

**Fix:** Use a deliberately compact event card: time/state, compact recipient summary, then two excerpt lines. Target about 100–112px in this viewport. Allocate additional excerpt lines only when space remains after the next event’s position is reserved. Keep all destination logos visible and retain the popover for genuine collisions.  
**Sources:** [Calendar.tsx, `stackBlocks`, `titleLines` and `Event`](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx), [Account.tsx, `AccountSet`](C:/Users/jhonr/Documents/j-post/apps/web/src/components/Account.tsx).

**8. Account connection help is presented before users choose a network.**  
**Screen/element:** Accounts, “Add an account” list.  
Several paragraphs explain browser sign-in and account-switching caveats alongside Connect buttons. They dominate the desktop secondary column and make the phone page unusually long.

**Fix:** Start with compact network rows, approximately 64px high. Reveal the selected network’s caveat beside its connection action, before redirecting where necessary. Keep these safeguards, but show them at the relevant decision rather than for every network simultaneously.  
**Sources:** [Accounts.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Accounts.tsx), [AddAccount.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/components/AddAccount.tsx).

**10. Canvas notes are visually present but not comfortably readable.**  
**Screen/element:** Desktop composer, note beside the media library at 60% zoom.  
The note’s content and small action label become miniature interface text. This is a legibility problem that the page’s normal type-pair checks do not describe.

**Fix:** Keep note controls at screen-space size. Render a 14/20 readable summary, opening the full note on selection; alternatively enforce a minimum rendered text size while allowing the note’s position to scale. Preserve the free canvas and docked editor.  
**Sources:** [CanvasNote.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/components/canvas/CanvasNote.tsx), [Stage.tsx](C:/Users/jhonr/Documents/j-post/apps/web/src/components/canvas/Stage.tsx).

## Keep-list

- **Failure diagnosis and recovery.** J-Post’s full rejection reason and explicit Fix image action explain more than the supplied reference screenshots.
- **Clear publishing states.** Solid blue Publishing, quiet Scheduled and rust Failed are easy to distinguish. Keep words with the indicators wherever space permits.
- **Destination visibility.** Separate network marks and readable handles work better than relying on nearly identical profile photos.
- **Distinctive, restrained identity.** Fraunces headings, Work Sans, sand surfaces and sea-blue actions feel authored without interfering with the work. Do not replace this with generic dashboard styling.
- **Focused settings structure.** The desktop section rail, phone selector and bottom Danger zone are orderly and predictable.
- **Phone adaptation.** J-Post shows genuine responsive layouts, readable text and measured 44px targets. Neither reference set supplies evidence for an equivalent comparison.
- **Public review context.** Sender, requested time, comments and one decision form make the approval task understandable.
- **One desktop composer.** Keep the canvas, docked editor, media library and adjacent previews together. Improve their hierarchy without restoring competing Write/Canvas modes.

Read-only review completed. No files were changed, and no live interaction testing was performed.
