| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 7.3 | 7.6 | 8.7 |
| Typography | 7.5 | 7.3 | 8.6 |
| Color and contrast | 8.2 | 7.4 | 8.5 |
| Spacing and layout | 7.0 | 7.5 | 8.6 |
| Consistency | 8.3 | 7.7 | 8.6 |
| Iconography | 8.0 | 8.1 | 8.7 |
| Clarity of state and information | 8.1 | 7.2 | 8.3 |
| Mobile | 7.0 | Not shown | Not shown |
| **Overall** | **7.7** | **7.5** | **8.6** |

Overall scores are equal-weight averages of visible categories. Reviewed all 14 J-Post light captures and all 16 reference PNGs. Reference scores describe the supplied images, not the complete products. Neither reference set establishes mobile quality or settings usability; Buffer’s close-ups also make its typography easier to judge than Postiz’s smaller captures.

J-Post has a coherent identity and unusually useful operational states. Buffer is stronger at directing attention and presenting content as something recognizable, rather than another small text entry.

## Ranked problems

Paths below are relative to `apps/web/src/`. Rankings run across both groups.

### Larger changes

**1. Mobile Agenda lets failures displace the actual agenda.**
- **Screen/element:** Agenda, 390px, expanded “Needs attention” card.
- **Problem:** Two failures occupy roughly 385px. After the header and Drafts disclosure, only the first Today item fits. A recurring failure makes every visit feel like an error-management session.
- **Fix:** Keep the attention count visible, but show one compact failure initially, with **“View both issues”** expanding the rest. Preserve the account, reason and Retry action. Target approximately 140–160px for the initial card.
- **Source:** `pages/Agenda.tsx`, `Attention` and attention-section rendering.

**2. The mobile calendar removes destination information.**
- **Screen/element:** Calendar, 390px, post cards.
- **Problem:** Cards show time, excerpt and state, but not their networks. “Scheduled” does not answer whether this is going to X, Instagram or several accounts. The desktop calendar and Agenda communicate this better.
- **Fix:** Add a compact destination row below the excerpt: up to three 16px network marks, then `+N`. Include handles when several accounts share a network. Keep the status chip.
- **Source:** `pages/Calendar.tsx`, `Event`. Network marks currently render for month/week grid variants, not the phone list.

**3. Mobile Composer gives supporting controls too much vertical space.**
- **Screen/element:** Composer, 390px, media area, Add row and character-counter footer.
- **Problem:** The attachment, separate Add strip, paperclip strip and wrapped network counters consume much of the screen. Preview sits below the visible editor while the scheduling action remains prominent.
- **Fix:** Combine attachment actions into one 44px toolbar. Show the active account’s counter, or the tightest shared limit, with a disclosure for all limits. Place a clearly labelled **“Preview 4 versions”** control immediately above the send bar.
- **Source:** `components/compose/Composer.tsx`, `components/compose/MediaRow.tsx`.

**4. Desktop calendar cards are hard to recognize by content.**
- **Screen/element:** Weekly Calendar, 1440px, two-line post excerpts.
- **Problem:** Many posts end after generic openings such as “Launch day…” or “Behind the scenes…”. Narrow columns prioritize small metadata and badges, while most media thumbnails disappear. Users must open posts to distinguish them.
- **Fix:** Offer a comfortable week density: three excerpt lines, approximately 96px cards, and a 32px thumbnail where media exists. Recalculate overlap grouping accordingly. Keep the current compact density as an option.
- **Source:** `pages/Calendar.tsx`, `BLOCK_HEIGHT`, `Event`, thumbnail container-width conditions.

**5. Mobile Settings provides a section shortcut only at the beginning of a long page.**
- **Screen/element:** Settings, 390px, Section selector and stacked cards.
- **Problem:** Once users reach API keys or Agents, changing sections requires scrolling back through the page. Desktop already solves this with persistent section navigation.
- **Fix:** Make the phone Section selector sticky below the app header, with an opaque background and 8px vertical padding. Adjust section `scroll-margin-top` to clear both headers.
- **Source:** `pages/Settings.tsx`, settings navigation.

### Quick wins

**6. The account-group switch has a measured undersized hit area.**
- **Screen/element:** Accounts, 390px, “Show in composer”.
- **Problem:** `checks.json` reports a **168×20px** target. Its width is sufficient; its height is not. This is the only unique measured phone-target failure, duplicated in the ignored dark capture.
- **Fix:** Give the enclosing label `min-height: 44px`, keeping the switch itself visually small.
- **Source:** `pages/Accounts.tsx`, `GroupCard`, switch label.

**7. Hidden composer tabs are insufficiently discoverable.**
- **Screen/element:** Composer, 390px, account-copy tabs.
- **Problem:** Instagram is outside the visible tab strip. The fading right edge hints at overflow but does not clearly communicate another editable version.
- **Fix:** Add a persistent 44px **“More versions”** control, or an explicit trailing chevron button that advances the strip. Scroll the selected tab into view whenever selection changes.
- **Source:** `components/compose/CopyTabs.tsx`.

**8. Public review asks for a required name only after the reviewer acts.**
- **Screen/element:** Public Review, phone, decision bar and feedback form.
- **Problem:** The initial phone view hides the name field, although approval, change requests and comments require it. The first attempted action therefore introduces another step instead of completing.
- **Fix:** Show a labelled 44px name input above the feedback field from the start. Use the same value for decisions and comments; avoid inserting another name field into the fixed action bar.
- **Source:** `pages/Review.tsx`, `createFeedback`, `nameField`, `form` and `bar`.

**9. Ordinary publishing progress uses the same warning family as approval holds.**
- **Screen/element:** Calendar and Agenda, “Publishing” versus “Needs approval”.
- **Problem:** Both receive ochre treatment, although one is normal progress and the other blocks publication. Users scanning for intervention must read every label.
- **Fix:** Give Publishing a neutral or blue progress treatment. Reserve ochre for held approvals and reconnect requirements; retain rust for failures. Keep text labels so color is never the only signal.
- **Source:** `pages/Calendar.tsx`, `components/ReviewBadge.tsx`.

**10. Secondary operational text is too small relative to the available desktop space.**
- **Screen/element:** Desktop Composer, Agenda and shared navigation; handles, counters and supporting labels.
- **Problem:** Broad empty areas surround clusters of 12–13px information. Contrast passes, but reading and comparing destinations still takes effort. Buffer’s supplied composer makes this information easier to scan.
- **Fix:** Use **14/20px** for actionable metadata and counters; retain **12/16px** only for dense calendar coordinates and tertiary annotations. Keep the serif headings, rather than replacing the type system.
- **Source:** `styles.css`, `components/compose/CopyTabs.tsx`, `components/compose/Composer.tsx`, `components/Sidebar.tsx`.

**11. Composer’s saved state disappears when idle.**
- **Screen/element:** Composer, below the editing card.
- **Problem:** “Save draft” remains visible, but a settled autosave has no persistent reassurance. A user deciding whether it is safe to leave must understand the hidden Delivery details explanation.
- **Fix:** Show a quiet **“All changes saved”** status after successful autosave, switching in place to “Saving…” or the error state. Do not add a toast for every save.
- **Source:** `components/compose/Composer.tsx`, save-state rendering.

**Measured evidence:** Across the 14 relevant light captures, the supplied checks report **zero below-limit text-contrast findings, zero horizontal-overflow findings and one small phone target**. I would not spend the next pass broadly darkening text or repairing overflow. The bigger gains are prioritization, recognition and use of space.

## Keep-list

- **Keep explicit publication states.** J-Post distinguishes Published, Publishing, Failed, Scheduled and Needs approval more directly than the supplied reference calendars.
- **Keep mixed-result visibility.** History’s grouped post summaries and expanded failed-account details communicate partial success without repeating the whole post for every network.
- **Keep contextual recovery.** Retry appears beside the affected post. Reconnect information explains the effect on scheduled copies. These are more operationally useful than the reference images’ mostly happy-path presentation.
- **Keep the mobile day-list calendar.** It is a better narrow-screen foundation than squeezing seven columns onto a phone. Add destinations; do not restore the desktop grid.
- **Keep the warm palette, Fraunces headings and restrained ferry identity.** J-Post is more distinctive than either reference without turning the working interface into a marketing page.
- **Keep visible timezone information and the mobile scheduling bar.** They put consequential information close to the action.
- **Keep shared-copy versus account-specific editing explicit.** The labelled tabs and preview relationship support the product’s core promise better than an undifferentiated text box.

Read-only review. No files were changed.
