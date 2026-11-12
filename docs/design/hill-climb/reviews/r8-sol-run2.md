| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.0 | 7.5 | 8.7 |
| Typography | 8.1 | 7.3 | 8.5 |
| Color and contrast | 8.2 | 7.5 | 8.6 |
| Spacing and layout | 7.8 | 7.4 | 8.6 |
| Consistency | 8.4 | 7.5 | 8.5 |
| Iconography | 7.4 | 7.7 | 8.4 |
| Clarity of state and information | 8.4 | 7.3 | 8.2 |
| Mobile | 7.7 | Not visible | Not visible |
| **Overall** | **8.0** | **7.5** | **8.5** |

Scores reflect the supplied images, not complete product audits. Reference overall scores exclude mobile. Neither reference shows settings; their failure and recovery states are also insufficiently visible to assess fully. Buffer’s marketing crops favor its strongest moments; Postiz’s captures span noticeably different interface treatments.

J-Post already looks coherent and usable. Its main weakness is **information compression**, especially identifying accounts and posts in dense views, rather than missing visual polish.

## Per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | 7.7 | Narrow cards and generic “+N more” conceal too much of the week’s content and state. | 7.8 | Useful day-list adaptation, but it opens on past days and repeatedly clips post excerpts. |
| Agenda | 8.3 | Drafts compete with the operational queue; failure recovery emphasizes Retry even for an invalid image. | 7.7 | The attention card truncates both post and account identity while leaving substantial space to actions. |
| Composer | 8.4 | Selected accounts, version tabs, and preview headers repeat destination information. | 8.2 | Strong send bar, but “+2” hides version identities and the selected destinations are mostly avatars. |
| History | 8.1 | Account identification is small; the account rail consumes width that post excerpts could use. | 7.8 | Status filtering loses the desktop’s visible failure count; long posts produce uneven scanning rhythm. |
| Accounts | 8.1 | Each healthy account gets a large individual container; group membership is harder to read than connection state. | 8.0 | Clear account rows, but long handles truncate and group management requires substantial scrolling. |
| Settings | 7.8 | Persistent section navigation is good; repeated headings and containers make routine settings feel heavier than necessary. | 7.6 | A long stacked document, with repeated labels and help pushing useful controls farther apart. |
| Review | 8.5 | Clear scope and previews, but name entry and decision controls precede the content being judged. | 7.8 | The fixed decision bar occupies about 169px, roughly one-fifth of the viewport, reducing room for previews. |

## Ranked problems

**Evidence boundary:** `checks.json` reports zero measured contrast failures, horizontal overflows, undersized phone targets, or truncated essential text across 19 captures. It reports **61 truncated-text instances**, including intentional excerpts and repeated shell content. That is not 61 defects. The issues below concern recognition, prioritization, and layout, not invented accessibility failures.

Paths below are relative to `apps/web/src/`.

### Quick wins

**1. Fixable failures lead with the wrong recovery action.**  
**Screens/element:** Agenda and History, Instagram image-rejection rows.

- **Problem:** The visible error says the image has an unsupported aspect ratio, but the prominent action is **Retry**. Retrying unchanged content does not address the stated problem.
- **User impact:** Users can repeat a failed operation without understanding that they must edit the image.
- **Fix:** For this error, make **Edit image** the primary action and move Retry into the menu. Show “Image shape isn’t supported. Use an aspect ratio between 4:5 and 1.91:1.” Keep Retry prominent for genuinely transient failures.
- **Source:** `components/PostActions.tsx`; callers in `pages/Agenda.tsx` and `components/PublicationItem.tsx`.

**2. The phone attention card sacrifices the identity of the problem.**  
**Screens/element:** Agenda phone, first failed-post row.

- **Problem:** Both “New on the blog: how we…” and the Instagram handle truncate. The Retry/menu column constrains the content that tells users which post failed.
- **User impact:** Two similar posts or multiple accounts become difficult to distinguish before taking action.
- **Fix:** Put actions on a separate bottom row on phone. Allow a two-line post excerpt and a full-width account line; permit long handles to wrap. Preserve the complete failure message.
- **Source:** `pages/Agenda.tsx`, `Attention`.

**3. Phone History hides whether failures exist.**  
**Screens/element:** History phone, “Status: All” select.

- **Problem:** Desktop exposes the Failed count immediately. Phone moves that information inside a closed select.
- **User impact:** A user checking publication results cannot spot outstanding failures without opening another control.
- **Fix:** Add a compact, visible **“2 failed”** filter beside or immediately below the status control when the count is nonzero. Keep its hit area at least 44px high.
- **Source:** `pages/History.tsx`.

**4. Network badges are too small to identify reliably.**  
**Screens/element:** Calendar, Agenda, History, composer account stacks.

- **Problem:** Small avatars are 20px; their network badge is 10px with a **6px glyph**. Repeated faces make the network mark the crucial differentiator, yet it is the least readable part.
- **User impact:** Users must expand rows or remember avatar colors to establish destinations.
- **Fix:** Use approximately 24px avatars, 14px badges, and 9px glyphs in compact rows. Show a network name alongside the handle in expanded and failure rows. Do not enlarge every surrounding control.
- **Source:** `components/Account.tsx`, `SIZES` and `AccountStack`.

**5. The phone account picker conceals group-selection scope.**  
**Screens/element:** Composer account-picker open state.

- **Problem:** Group names and counts are clear, but a partially selected group has no distinct visual state. The source checks a group only when every member is selected.
- **User impact:** Users cannot readily distinguish “none selected” from “some selected,” increasing uncertainty about who receives the post.
- **Fix:** Give partially selected groups an indeterminate checkbox and a label such as **“2 of 3 selected.”** Keep each individual account’s network label.
- **Source:** `components/AccountPicker.tsx`, group choices.

**6. Settings repeats structure more than it needs to.**  
**Screens/element:** Settings, section headings and passkey form.

- **Problem:** Group headings, card headings, row labels, and input placeholders repeat closely related information. “Passkey name” appears as both row label and placeholder.
- **User impact:** The page feels longer and more administrative than the tasks warrant, especially on phone.
- **Fix:** Keep one section title and one field label. Use an illustrative placeholder such as **“Work laptop.”** Standardize section spacing at 24px on phone and row padding at 12–16px.
- **Source:** `pages/Settings.tsx`; shared structure in `components/SettingsCard.tsx`.

### Larger changes

**7. Calendar collision summaries hide the information users need to triage.**  
**Screens/element:** Desktop week calendar, “+N more” stacks and their popover.

- **Problem:** “+2 more” communicates volume but not whether the hidden posts are scheduled, awaiting approval, or failed. The popover supplies useful detail only after opening it.
- **User impact:** A seemingly quiet week can conceal a problem inside a neutral stack.
- **Fix:** Add a compact state summary to the stack, such as **“+2 more · 1 failed.”** Give hidden failures or approval holds an explicit indicator. Keep the detailed popover and full account information.
- **Source:** `pages/Calendar.tsx`, `stackBlocks`, `MoreOnDay`, and event rendering.

**8. Phone Calendar starts with history rather than today’s work.**  
**Screens/element:** Calendar-week phone, day-list ordering.

- **Problem:** Monday and Tuesday consume most of the first viewport before Wednesday’s current activity appears.
- **User impact:** The user enters a scheduling surface and first encounters already completed work.
- **Fix:** Preserve chronological ordering, but initially position the current week at **Today**, with a visible **“Earlier this week · 2 days”** disclosure above it. Show the complete list when viewing a past week.
- **Source:** `pages/Calendar.tsx`, `DayList`.

**9. Phone Review gives too much permanent space to decisions.**  
**Screens/element:** Review phone, fixed bottom decision bar.

- **Problem:** Viewed count, scope explanation, Review next, Approve all, and Request changes occupy about 169px continuously. Combined with the introductory form, little of the actual post fits comfortably.
- **User impact:** Reviewing the content becomes a narrow-window task, especially for image-heavy posts.
- **Fix:** While versions remain unread, use a roughly **104–112px** bar: one progress line, one 44px **Review next** button, and a quieter secondary decision entry point. Expand the approval/change controls after all versions have been opened. Retain the unread-approval confirmation.
- **Source:** `pages/Review.tsx`, `createFeedback` and `bar`.

**10. Accounts uses too much container weight for routine connection information.**  
**Screens/element:** Accounts desktop and phone, healthy account cards and Groups.

- **Problem:** Five healthy accounts each receive a separate rounded panel, followed by another visual system for groups. Connection status is easy to scan; actual publishing organization is less prominent.
- **User impact:** Space favors reassuring repetition over understanding which accounts belong together.
- **Fix:** Put healthy accounts in one divided list with approximately 64–72px desktop rows. Retain a distinct warning panel for reconnect states. In Groups, show labeled members or a clear member count rather than tiny avatars followed by a comma-separated handle string.
- **Source:** `pages/Accounts.tsx`, `Row`, `Groups`, and `GroupCard`.

## Keep-list

- **More explicit operational states than the supplied references demonstrate.** Published, Publishing, Scheduled, failures, approval holds, and per-account outcomes are expressed in words. Keep that clarity.
- **Post-level grouping with delivery-level detail.** “Published 2/2” and expandable accounts avoid repeating the same post while preserving accountability.
- **A genuinely adapted phone interface.** The calendar becomes a day list; composer previews fold away; send controls remain reachable. Neither reference provides phone evidence to match this.
- **Better failure explanation than the reference images show.** Real provider messages remain visible instead of collapsing into an unexplained red icon.
- **A distinctive but restrained identity.** Fraunces headings, Work Sans content, warm surfaces, blue actions, and the ferry mark make J-Post recognizable without promotional decoration.
- **A focused public review surface.** No workspace navigation, clear sender and planned time, network-specific previews, and explicit all-version approval scope.
- **Measured baseline discipline.** Preserve the current zero-overflow, zero-essential-truncation, and measured phone-target results while improving density. Buffer’s spacious marketing compositions are not a reason to discard J-Post’s useful operational detail.
