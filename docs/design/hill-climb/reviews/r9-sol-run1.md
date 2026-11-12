| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.0 | 7.5 | 8.8 |
| Typography | 8.2 | 7.3 | 8.7 |
| Color and contrast | 8.7 | 7.5 | 8.5 |
| Spacing and layout | 7.9 | 7.4 | 8.8 |
| Consistency | 8.7 | 7.7 | 8.8 |
| Iconography | 8.1 | 7.8 | 8.5 |
| Clarity of state and information | 8.8 | 7.2 | 8.2 |
| Mobile | 7.8 | Not visible | Not visible |
| **Overall** | **8.3** | **7.5** | **8.6** |

Scores describe the supplied images, not the products’ unseen behavior. Reference overall scores exclude mobile. Postiz’s captures span different interface treatments; Buffer’s are more curated and sometimes cropped. Neither provides a settings or phone screen.

I inspected both contact sheets, the seven desktop and phone screens, relevant full-page and open-state captures, and all 16 reference PNGs. This was a read-only review.

**Bottom line:** J-Post already communicates publishing status better than the references show. Buffer still leads in effortless scanning and composition. J-Post needs targeted improvements, not a new visual identity.

## Per-screen scores

| J-Post screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | 7.9 | Narrow cards trade away post recognition; stacked posts require opening another layer. | 8.2 | Useful day-list adaptation, but destination stacks and clipped excerpts make similar posts difficult to distinguish. |
| Agenda | 8.4 | Strong attention handling; repeated account, disclosure, and status elements compete with the post text. | 7.6 | The time gutter, action slot, and nested metadata leave a narrow reading column and create tall rows. |
| Composer | 8.3 | The editor, media workspace, and previews divide attention rather than giving writing an unmistakable center. | 7.8 | Delivery notes occupy prime space while previews sit below the first viewport; network tabs disappear into a faded edge. |
| History | 8.5 | Good outcome reporting, but the relationship between post counts, delivery counts, and account counts takes interpretation. | 8.0 | Clear failures, but disclosure controls and outcome clusters fragment each row’s reading order. |
| Accounts | 8.4 | Reliable structure; inconsistent identity ordering and repeated connection labels add scanning work. | 8.1 | Good reflow, but long identities compete with menus and the “Not connected” list cuts a network label. |
| Settings | 8.2 | Orderly but sparse; the captured Account section mostly displays information rather than offering an evident task. | 7.9 | The section selector hides the scope of settings; the otherwise empty page offers little orientation. |
| Review | 8.6 | Side-by-side versions work well; the required name is separated from the decision controls. | 7.5 | “Add your name to approve” points to a field below the previews and comments, while decision buttons remain disabled. |

## Ranked problems

**Evidence boundary:** `checks.json` reports zero detected contrast failures, horizontal overflow, essential-text truncations, and phone targets below 44 × 44 px. It records 94 text-truncation instances across captures, including repeated content and open states. That is not 94 distinct defects. The issues below concern recognition, hierarchy, and workflow, not a failed accessibility baseline.

Source paths are relative to `apps/web/src/`.

### Larger changes

**1. Review: bring the required identity into the decision flow.**  
**Screens/element:** Review, especially phone; name field and fixed decision bar.  
The bar says “Add your name to approve,” but on phone that hint is not actionable. The field sits after the previews and conversation. A client sees disabled decisions without an immediate way to enable them.  
**Fix:** Put a compact name field before the versions, or make the bar’s hint a 44px-high “Add your name” button that focuses and scrolls to the field. Preserve the next-version guidance and unread-version safeguard.  
**Source:** `pages/Review.tsx`, `createFeedback`, `nameField`, and `bar`.

**2. Agenda: redesign the phone row rather than squeezing the desktop row.**  
**Screens/element:** Agenda phone; time gutter, post text, account disclosure, status cluster.  
The permanent 52px time track, gaps, and reserved menu space reduce the useful text width. A modest post becomes several lines, followed by a separate disclosure and destination/status row. The resulting agenda is much longer than its content warrants.  
**Fix:** On phone, put time and menu on one full-width header row. Give the excerpt the full width beneath it, then use one footer for account stack, status, and disclosure. Keep the existing desktop arrangement.  
**Source:** `pages/Agenda.tsx`, `AgendaRow`; `components/PublicationItem.tsx`, `PostEntry`.

**3. Calendar: improve post recognition without enlarging every card.**  
**Screens/element:** Calendar-week desktop; excerpt, thumbnail, stacked-event trigger.  
At 1440px, several posts become similarly shaped blocks of clipped text and account marks. The richer “+N more” list helps only after opening it. Users planning a campaign need to recognize content before entering each post.  
**Fix:** Give scheduled posts an optional short internal title, displayed above or instead of the excerpt. Retain exact time and state. As a smaller first step, provide a focus/hover detail card with the full excerpt, media, destinations, and state. Keep the hidden-failure count visible.  
**Source:** `pages/Calendar.tsx`, `Event` and `MoreOnDay`.

**4. Composer: prioritize writing, then verification, then supporting details.**  
**Screens/element:** Composer desktop and phone; editor, preview disclosure, delivery details.  
The phone capture shows cost, timezone, autosave explanation, and shortcut help before the preview disclosure. On desktop, the surrounding workspace competes with the writing surface. Buffer’s composer communicates its primary task more immediately.  
**Fix:** Keep a concise cost line visible when relevant, but collapse general help. Place “Preview 4 versions” immediately after the editable content and attachment tools. On desktop, give the editor the strongest surface emphasis and reduce the visual weight of supporting panels.  
**Source:** `components/compose/Composer.tsx`; `pages/Compose.tsx`.

### Quick wins

**5. Make hidden composer versions explicit on phone.**  
**Screens/element:** Composer phone; horizontally scrolling copy tabs.  
“All accounts,” X, and Bluesky are visible while the next label fades at the edge. The fade suggests scrolling, but does not clearly communicate all remaining destinations. This matters when a user must check network-specific copy.  
**Fix:** Ensure a persistent, opaque “+2 versions” control appears whenever tabs are offscreen, including on initial render. It should open a labeled version list. Preserve automatic scrolling to the selected tab.  
**Source:** `components/compose/CopyTabs.tsx`.

**6. Label delivery counts where users filter them.**  
**Screens/element:** History; “10 posts / 18 deliveries,” status counts, account breakdown.  
The page distinguishes posts from deliveries in the heading, but the phone selector reads “Status: All (18).” Users can reasonably expect 18 list items when the list groups those deliveries into 10 posts.  
**Fix:** Use “All deliveries · 18,” “Failed deliveries · 2,” and “Deliveries by account.” Keep grouped post rows and their published fractions.  
**Source:** `pages/History.tsx`.

**7. Standardize account identity order.**  
**Screens/element:** Accounts and account picker; display names, handles, network labels.  
Some accounts lead with a handle, others with “Jordan Ellis.” The secondary line then carries different combinations of handle and network. This slows comparison across accounts owned by the same person.  
**Fix:** In management and selection views, consistently lead with the handle and place display name plus network beneath it. Keep names in network previews, where they represent the actual published identity.  
**Source:** `pages/Accounts.tsx`; `components/AccountsBoard.tsx`; `components/AccountPicker.tsx`.

**8. Stop truncating the network name in connection rows.**  
**Screens/element:** Accounts phone; “Not connected” rows.  
“Test net…” sits beside a button that spells out “Connect Test network.” The duplicated wording consumes the space that causes the label to truncate.  
**Fix:** Keep the full network label and use a compact “Connect” button, with an accessible name such as “Connect TikTok.” Keep test-only providers out of production account discovery.  
**Source:** `pages/Accounts.tsx`, unconnected-network list. The test provider’s presence here is fixture evidence, not proof of a production leak.

**9. Give the account-group checkbox a clearer selection summary.**  
**Screens/element:** Composer account picker, desktop and phone; “Launch channels.”  
The group row says “3 accounts,” while the picker represents four selected accounts overall. The checkbox conveys group membership selection, but the text does not explicitly confirm what is selected.  
**Fix:** When fully selected, say “3 of 3 selected”; retain the existing partial-selection wording. Keep the group’s member list secondary.  
**Source:** `components/AccountPicker.tsx`, group choices.

**10. Make phone settings destinations discoverable without opening the selector.**  
**Screens/element:** Settings phone; “Section: Account.”  
The selector is compact and familiar, but a sparse Account screen does not reveal that Security, Publishing, and Developer settings exist. It can look like a page containing only a name and email.  
**Fix:** Add a short, wrapping section index beneath the selector, or use a vertically stacked settings index before entering a section. Keep destructive account deletion visually separate.  
**Source:** `pages/Settings.tsx`, section navigation.

**11. Strengthen text hierarchy through weight and spacing, not more sizes.**  
**Screens/element:** Agenda, History, Accounts; metadata around post content.  
The typography system is disciplined, but handle lines, counts, times, and controls sometimes have almost equal prominence. That makes rows feel busier than their actual information load.  
**Fix:** Preserve the existing 15/21 task and 13/18 desktop metadata roles. Use medium weight only for actionable or exceptional metadata; use regular weight for routine handles and counts. Keep 4px between text and metadata, and 12–16px between separate rows. Do not reduce contrast.  
**Source:** `styles.css`; `components/PublicationItem.tsx`; `pages/Agenda.tsx`.

## Keep-list

- **Explicit operational states.** J-Post distinguishes Scheduled, Publishing, Published, Failed, and Needs approval more clearly than the reference captures show. Preserve words alongside color.
- **Actionable failure recovery.** The Instagram aspect-ratio explanation and adjacent “Fix image” action are substantially more useful than a generic red badge.
- **Phone-specific calendar structure.** The day strip, folded earlier days, and chronological cards are a thoughtful adaptation, not a compressed desktop grid. Neither reference supplies comparable phone evidence.
- **Visible timezone context.** UTC appears where users make scheduling and review decisions. Keep that reassurance close to dates.
- **Distinctive but restrained identity.** Fraunces headings, Work Sans text, cream surfaces, and blue actions give J-Post more character than Buffer’s neutral interface without Postiz’s heavier visual density.
- **Grouped multi-network posts.** One post with destination-level outcomes is the right model. Improve its presentation rather than flattening every delivery into a separate row.
- **Review safeguards and scope.** “1 of 3 viewed,” explicit approval scope, and next-version guidance are valuable. Fix the identity prerequisite without weakening those protections.
- **The measured baseline.** Preserve the current target sizes, contrast, essential labels, and overflow handling while making the layouts easier to scan.
