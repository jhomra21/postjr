| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.3 | 7.5 | 8.9 |
| Typography | 8.5 | 7.3 | 8.7 |
| Color and contrast | 8.7 | 7.7 | 8.7 |
| Spacing and layout | 8.0 | 7.4 | 8.9 |
| Consistency | 8.7 | 7.8 | 8.8 |
| Iconography | 8.4 | 7.9 | 8.6 |
| State and information clarity | 8.7 | 7.2 | 8.2 |
| Mobile | 8.2 | Not shown | Not shown |
| **Overall** | **8.4** | **7.5** | **8.7** |

Scores describe the supplied images, not tested interactions. Overall scores are the equal-weight averages of visible categories. Postiz and Buffer have no phone or settings references; their marketing crops also provide less evidence of failure handling than J-Post’s captures.

J-Post has the strongest explicit operational state language. Buffer has the cleanest composition. Postiz accommodates substantial functionality, but its dense dark surfaces and small secondary text make scanning harder.

The supplied [checks.json](/C:/Users/jhonr/Documents/j-post/docs/design/hill-climb/round-19/checks.json) reports zero measured contrast failures, overflow, overlaps, undersized phone targets, or essential truncations across 21 captures. The 45 general truncations include intentional excerpts and repeated open-state captures, not 45 distinct defects.

## Per-screen scores

| J-Post screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | 7.9 | Narrow columns turn post identification into a collection of short excerpts and symbols. | 8.4 | The summary, week strip, earlier-days fold, and cards make a busy opening. |
| Agenda | 8.7 | The drafts column competes with the working queue; repeated failure controls add weight. | 8.3 | The attention block occupies much of the first screen before today’s work begins. |
| Composer | 8.1 | Editor, previews, loose media, and canvas controls create several competing work areas. | 8.3 | Recipients and utility rows push preview access below the first screen. |
| History | 8.5 | Delivery counts and grouped post rows require some interpretation. | 8.1 | Multi-account footers wrap; image-bearing posts become considerably taller. |
| Accounts | 8.7 | Scheduled-count and failure links look too much like passive metadata. | 8.7 | Healthy rows are clear, but the account needing attention has little extra structural emphasis. |
| Settings | 8.6 | Routine values and actions could have a more economical row rhythm. | 8.0 | Name, email, and sign-in rows use visibly different alignment patterns. |
| Review | 8.8 | Version grouping and network appearance selection introduce two related concepts. | 8.2 | Version controls, preview content, and the eventual decision form require a long reading path. |

## Ranked problems

**Ranks run across both groups.** Larger changes deserve attention first; quick wins are separated for implementation planning.

### Larger changes

**1. Desktop calendar: too little recognizable content per card.**  
**Element:** Week cards, account summaries, and overflow list.  
**Problem:** At this width, account handles disappear from narrow cards and longer posts become four-line fragments. Logos identify networks, but not reliably which account or post the person wants. The checks record nine truncated text elements in this capture, including the sidebar excerpt.  
**Fix:** Preserve the seven-day grid, but provide a focused detail panel from a card: full text, every destination handle, explicit state, and actions. Target a **360–400px** panel. Keep the existing failure-aware overflow labels; do not shrink type or network marks to gain room.  
**Source:** [Calendar.tsx:403](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx:403), [Account.tsx:104](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Account.tsx:104).

**2. Desktop composer: the media library reads as loose objects rather than a managed collection.**  
**Element:** Canvas media below the editor and previews.  
**Problem:** Several differently sized images and a tiny note sit on the dotted stage. Their placement is expressive, but the distinction between available material and attached material is less immediate than Buffer’s contained composing surface.  
**Fix:** Keep the single canvas composer. Give the initial media group an orderly arrangement with **16px gaps**, a persistent readable label, and a clear **“In post”** marker on used assets. Keep selection and attachment labels at screen-readable size regardless of canvas zoom. Preserve free placement after the user moves an item.  
**Source:** [Compose.tsx:79](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Compose.tsx:79), [CanvasMedia.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/canvas/CanvasMedia.tsx).

**3. Phone composer: preview discovery comes too late.**  
**Element:** Preview disclosure beneath the editor.  
**Problem:** In the opening capture, recipients, copy, image, counter, delivery details, and cost consume the available height. The scheduling action is visible, but the way to inspect the outgoing versions is not.  
**Fix:** Add an in-flow **“Preview 4 versions”** control beside the time controls above the editor. It should open or jump to the existing previews, not introduce another composer mode. Retain a **44px** target and the current persistent send bar.  
**Source:** [Composer.tsx:348](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/Composer.tsx:348).

**4. Phone post rows: the footer has an abrupt wrapping threshold.**  
**Screens:** Agenda and History.  
**Element:** State, destination logos, handle, and expansion chevron.  
**Problem:** A single destination fits opposite the state. Several destinations make the accounts drop beneath it, leaving the state alone and increasing row height. This weakens scanning consistency even though nothing technically overflows.  
**Fix:** Make the shared footer respond to its **container width and content**, not only the viewport. Reduce the gap between the state and account set to **8px**; when the minimum content width still cannot fit, use a deliberate two-line arrangement rather than incidental wrapping. Preserve complete handles and visible logos.  
**Source:** [styles.css:283](/C:/Users/jhonr/Documents/j-post/apps/web/src/styles.css:283), [PublicationItem.tsx:66](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx:66).

### Quick wins

**5. Phone Agenda: the shared failure explanation dominates the opening.**  
**Element:** Needs attention group.  
**Problem:** The network’s ratio explanation takes three lines before the first failed post, followed by actions and another disclosure. The information is useful, but the explanatory block competes with the actual item to fix.  
**Fix:** Lead with **“2 Instagram posts need an image fix”**, then show the full reason in ordinary text: **“Image aspect ratio must be between 4:5 and 1.91:1.”** Remove the tinted rectangle around the explanation; retain the rust group edge and primary Fix image action.  
**Source:** [Agenda.tsx:421](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Agenda.tsx:421), `AttentionGroup` in the same file.

**6. Phone Settings: row alignment changes with incidental implementation details.**  
**Element:** Name, Email, Password, and Passkeys rows.  
**Problem:** Name stacks its label and value, while Email begins in two columns and places verification controls beneath the value. The reader must repeatedly relocate the value and action.  
**Fix:** At phone widths, standardize all these rows as **label first**, then a value/action row with **8px gap**. Put helper text beneath at full width. This is a shared `SettingRow` fix, not a Profile-only adjustment.  
**Source:** [SettingsCard.tsx:34](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/SettingsCard.tsx:34).

**7. Accounts: useful links do not consistently look actionable.**  
**Element:** “7 scheduled” and “2 failed this week.”  
**Problem:** Both resemble neighboring activity metadata. A person may read the failure count without realizing it opens the affected deliveries.  
**Fix:** Underline these links persistently, with **3px underline offset**. Use **“View 2 failed posts”** for the failure link. Keep the existing roomy hit areas.  
**Source:** [Accounts.tsx:86](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Accounts.tsx:86).

**8. Phone calendar: the opening summary mixes measures and demands attention twice.**  
**Element:** Counts above the week strip and “Earlier this week” fold.  
**Problem:** “1 failed · 14 posts · 3 published · 1 publishing” mixes a total with states, followed by another review-state line. The failure is then repeated in the earlier-days control. Users must parse rather than glance.  
**Fix:** Use two intentional lines: **“14 posts this week · Times in UTC”**, then the state summary. Keep failed and awaiting-approval counts actionable. Retain the earlier-days failure label because it identifies where that failure is hidden.  
**Source:** [Calendar.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx).

**9. Composer: the attached-image utility labels are visually cramped.**  
**Element:** ALT and View controls on the thumbnail.  
**Problem:** Small labels sit directly over a detailed image. The measured targets pass, but the visible affordances still look fiddly and obscure the attachment.  
**Fix:** Put **“Alt text”** and **“View image”** in a compact utility row immediately below the thumbnail, maintaining **44px** phone targets. Keep removal at the image’s upper-right corner.  
**Source:** Media attachment rendering used by [Composer.tsx:251](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/compose/Composer.tsx:251).

**10. Desktop sidebar: “Next scheduled post” is a weak identification aid.**  
**Element:** Bottom sidebar card.  
**Problem:** The short available width cuts the post to “Behind the scenes: our release checklist is 11…”. It consumes persistent navigation space while providing less useful context than the main queue.  
**Fix:** Prioritize **“Next · Today 11:30”**, destination marks, then a two-line excerpt. Make the entire card one obvious link. Keep its height stable and avoid adding more metadata.  
**Source:** [Sidebar.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Sidebar.tsx).

## Keep-list

- **Explicit failure recovery.** J-Post shows the reason and leads with Fix image rather than asking people to retry invalid content. Neither reference set communicates recovery as clearly.
- **A recognizable visual identity.** Fraunces headings, sand surfaces, and sea-blue actions feel authored without turning routine work into decoration.
- **Visible destination identity.** Network marks and readable handles provide more useful information than undifferentiated avatar stacks.
- **Distinct operational states.** Solid Publishing badges, quiet Scheduled badges, and rust reserved for failures make the queue easier to interpret than the supplied Postiz views.
- **Failure-aware disclosures.** “Earlier this week … 1 failed” and overflow failure counts disclose risk before the user opens anything.
- **Purpose-built phone layouts.** The calendar becomes readable cards, recipients wrap, and New post stays in the top bar without covering content.
- **A focused public review page.** Post previews, comments, and one decision form offer a clearer external-client task than the internal collaboration surfaces shown in the references.

No files were changed, and no state-changing commands were run.
