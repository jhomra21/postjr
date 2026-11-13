| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.0 | 7.2 | 8.7 |
| Typography | 8.3 | 7.2 | 8.5 |
| Color and contrast | 8.5 | 7.0 | 8.5 |
| Spacing and layout | 7.7 | 7.3 | 8.6 |
| Consistency | 8.7 | 7.5 | 8.5 |
| Iconography | 8.1 | 7.7 | 8.4 |
| Clarity of state and information | 8.5 | 6.9 | 7.9 |
| Mobile | 8.0 | Not visible | Not visible |
| **Overall** | **8.2** | **7.3** | **8.4** |

Scores reflect the supplied images, not live interaction. Reference overall scores exclude mobile. Neither reference establishes settings quality or a complete failure-recovery flow. Postiz’s stylized agent graphic provides little evidence of usable UI.

J-Post is close to Buffer in overall finish and clearer about operational problems. Buffer still presents the immediate task more cleanly. Postiz’s dark surfaces frequently make secondary text and boundaries harder to distinguish.

The supplied [checks.json](/C:/Users/jhonr/Documents/j-post/docs/design/hill-climb/round-19/checks.json) reports **zero detected contrast failures, horizontal overflow, undersized phone targets, essential truncation, or overlaps** across 21 captures. Its 45 text-truncation detections include repeated states and intentional excerpts, not 45 separate defects. Screens use four to six type pairs. These are strong foundations, not proof that every composition reads well.

## Per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| calendar-week | 7.6 | Narrow cards spend too much space on identity and state before revealing the post. | 8.3 | Header, statistics, timezone, day strip, and earlier-post disclosure delay the actual schedule. |
| agenda | 8.2 | Dense attention panel and quiet recipient information compete with an otherwise clear queue. | 7.8 | Two detailed failures occupy almost the entire first screen; upcoming work starts near the bottom. |
| composer | 7.7 | Editor, previews, and miniature canvas assets form three competing scales. | 8.0 | Recipient and version controls consume substantial space before writing begins. |
| history | 8.4 | Long rows and repeated metadata weaken scanning between posts. | 8.0 | A mixed-result post becomes a long stack of summary, account outcomes, and recovery actions. |
| accounts | 8.6 | Group cards are disproportionately prominent beside straightforward account management. | 8.5 | Group names and their management buttons squeeze each other at narrow widths. |
| settings | 8.2 | Broad cards separate labels, values, and actions more than necessary. | 8.2 | Simple settings become tall two-line arrangements; the page requires excessive scrolling. |
| review | 8.8 | The decision column is useful, but the comment field looks more prominent than its optional role warrants. | 8.2 | The image dominates the first screen; the decision destination appears only below the preview. |

## Ranked problems

Ranks are global. The sections distinguish implementation size.

### Larger changes

**1. Calendar cards do not have enough width for their information budget.**  
**Screen / element:** Desktop week calendar, especially simultaneous posts.

Time, state, network marks, handle, and post text must fit in approximately 70px-wide side-by-side cards. That turns post identification into reading fragments vertically. The checks record nine truncated text elements in this view, mostly intentional excerpts, but the visual cost remains.

**Fix:** Require at least **120px per visible card** before allowing side-by-side placement. Below that, show one full-column card and move additional posts into the existing descriptive overflow control. Keep network marks visible and retain failure/review words. Preserve the time grid rather than shrinking text.

**Source:** [Calendar.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx), `SIDE_MAX`, `stackBlocks`, and `Event`.

**2. Composer canvas assets look like incidental debris rather than usable material.**  
**Screen / element:** Desktop composer, media-library thumbnails and notes below the editor.

The editor and previews are readable, but the remaining canvas material appears at a much smaller scale. “Media library · drag onto the post” describes an interaction whose objects look too small to inspect comfortably. Buffer’s composer keeps its editable content and supporting tools at more coherent scales.

**Fix:** Keep the single canvas, but give its initial media arrangement readable bounds: approximately **144–160px-wide thumbnails**, **200px-wide notes**, and **16px gaps**. Fit fewer objects into the available region rather than fitting everything into miniatures. Keep zoom controls available for deliberate overview.

**Source:** [Compose.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Compose.tsx), the free-space calculation and canvas placement.

**3. Agenda’s failure block overwhelms the phone’s overview.**  
**Screen / element:** Phone agenda, “Needs attention.”

The full reason and repeated controls are useful, but together they occupy most of the first viewport. Someone checking what goes out next must first scroll through repair work they may already know about.

**Fix:** Preserve the full shared failure reason. Under it, present each affected post as one compact excerpt plus its fix action, with **12px vertical separation**. Move Retry into each row’s menu. Aim to show the attention block and at least one complete upcoming post in the first 844px screen, without hiding the error behind a generic disclosure.

**Source:** [Agenda.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Agenda.tsx), attention rendering; [PublicationItem.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx), shared failure presentation.

**4. Mixed-result history entries repeat the information hierarchy.**  
**Screen / element:** Phone history, posts with several account outcomes.

The post summary establishes one state, then account rows establish individual states, then recovery details introduce another action hierarchy. The resulting block is difficult to distinguish from several separate posts.

**Fix:** Make the parent summary explicit, such as **“2 published · 1 failed.”** Show failed account details first and open. Put successful copies behind one **“2 published copies”** control. Display the post’s words and media once.

**Source:** [PublicationItem.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx), `PostBlock`, `CopyItem`, and `FailureGroup`.

### Quick wins

**5. Calendar day headings are too tightly packed.**  
**Screen / element:** Desktop week calendar, weekday/date/post-count line.

“Wed,” the highlighted date, and the count read as a crowded cluster. Even without measured overlap, the date loses its visual independence.

**Fix:** Use two header lines: weekday and date together, post count underneath. Allow **8px between weekday and date**, and **4px before the count line**. Keep every column’s header height identical.

**Source:** [Calendar.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx), `calendar-week-day`.

**6. Too much secondary text uses the same blue as actions.**  
**Screens / element:** Agenda, history, accounts, settings; metadata and helper text.

Times, handles, descriptions, links, and controls share a similar sea-blue appearance. Contrast passes, but clickability and importance become less obvious. Buffer more consistently lets neutral metadata recede.

**Fix:** Shift ordinary `text-muted-foreground` toward a low-chroma slate, around **`#62666A`**, subject to contrast verification against both surfaces. Retain sea blue for links, active controls, and scheduled-state treatment. Do not recolor network marks.

**Source:** [styles.css](/C:/Users/jhonr/Documents/j-post/apps/web/src/styles.css), shared color tokens.

**7. The phone review page introduces its decision destination too late.**  
**Screen / element:** Public review, “Comments and decision” link.

The existing link is good, but it appears after the large preview. A client initially sees an image-led page without a clear indication of where to respond.

**Fix:** Move the existing **44px-high jump link** directly below the sender/requested-time information. Keep the actual comment thread above the decision form. Do not duplicate approval buttons above the content.

**Source:** [Review.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx), review context and the existing jump control.

**8. Settings uses too much vertical space for simple values.**  
**Screen / element:** Phone settings, Name, Password, and Passkeys rows.

Labels sit above another row containing the value and action. This is justified for complex settings, but “Password / Password set / Change password” becomes more layout than information.

**Fix:** In the shared setting row, group label and value into a left-hand stack with **4px separation**, beside the **44px action**. Stack the action below only when content genuinely requires it. Keep email verification’s longer explanation separate.

**Source:** [SettingsCard.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/SettingsCard.tsx), `SettingRow`.

**9. Group-management buttons compete with group names.**  
**Screen / element:** Accounts, group-card headings on phone.

The fixed-width “Manage group” button takes space from the group’s identifying text. Long names wrap into an unnecessarily narrow column.

**Fix:** Put the group name on a full-width heading line. Move “Manage group” to the card footer beside the group’s inclusion setting, with a **44px target**. Keep the membership summary between them.

**Source:** [Accounts.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Accounts.tsx), `GroupCard`.

## Keep-list

- **Failure recovery is clearer than either reference demonstrates.** Full reasons, “Fix image” before Retry, and shared-error grouping are valuable product design.
- **Publishing is unmistakable.** Its solid blue treatment separates active work from quiet Scheduled badges.
- **Destination information is unusually useful.** Separate network marks plus a handle are better than relying on near-identical profile photos.
- **The phone calendar is genuinely adapted.** A day list, week strip, and failure-aware earlier-post disclosure beat squeezing a desktop grid onto a phone.
- **Public review is focused.** Sender, requested time, network previews, comments, and one decision form form a coherent client task.
- **The visual identity is worth preserving.** Fraunces headings, Work Sans, sand surfaces, and restrained sea blue feel more distinctive than Buffer’s generic utility styling and calmer than Postiz’s dark promotional treatments.
- **The accessibility baseline is strong.** Preserve the measured target sizes, restrained type scale, readable essential text, and lack of horizontal overflow.

No project files were changed.
