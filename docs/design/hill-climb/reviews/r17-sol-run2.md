| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.1 | 7.5 | 8.8 |
| Typography | 8.5 | 7.6 | 8.7 |
| Color and contrast | 8.7 | 7.5 | 8.6 |
| Spacing and layout | 7.9 | 7.4 | 8.8 |
| Consistency | 8.2 | 7.8 | 8.7 |
| Iconography | 7.8 | 7.8 | 8.4 |
| Clarity of state and information | 8.7 | 7.3 | 8.1 |
| Mobile | 8.2 | Not visible | Not visible |
| **Overall** | **8.3** | **7.6** | **8.6** |

Scores reflect the supplied images, not unobserved functionality. Reference overall scores exclude mobile. Postiz’s smaller marketing crops limit judgments about fine typography and contrast; neither reference establishes complete failure handling, settings, or public-review flows.

Inspected both contact sheets, detailed desktop and phone captures, all 16 reference PNGs, and the measured checks. No files changed or commands run.

## J-Post screen scores

| Screen | Desktop | What holds it back | Phone | What holds it back |
|---|---:|---|---:|---|
| Calendar-week | 7.6 | Narrow concurrent cards sacrifice recognizable post content; recipient marks remain crowded. | 8.0 | Overlapping portrait marks weaken network recognition; the summary/header is busy. |
| Agenda | 8.5 | Wide rows distribute related information too far apart; drafts compete with the working list. | 8.3 | Recipient handles disappear from multi-account summaries; attention content dominates the first viewport. |
| Composer | 7.8 | Canvas, editor and previews feel like competing regions rather than one composed workspace. | 8.4 | Recipient selection occupies substantial space before writing; open picker obscures context. |
| History | 8.5 | Reserved account/state columns reduce space for the actual post. | 8.5 | Clear recovery actions, but multi-account identity requires opening each row. |
| Accounts | 8.5 | Connection catalogue competes with management of existing accounts. | 8.4 | Connected rows work well; the full page becomes long with groups and connection options. |
| Settings | 8.6 | Strong organization, but some rows use more horizontal space than their information needs. | 7.9 | Sign-in actions wrap independently of their labels and values. |
| Review | 8.7 | Preview-switching explanation is heavier than necessary. | 8.3 | Icon-only appearance switching is less clear to an external client unfamiliar with networks. |

**Measured baseline:** Across 19 checked captures, the report records zero contrast failures, horizontal overflow, undersized phone targets, essential truncations, or detected overlaps. There are 64 general truncation instances across captures, including repeated shared elements. Type counts stay within 4–6 pairs. The remaining problems are primarily information hierarchy and component consistency, not basic accessibility failures.

## Ranked problems

Ranks run across both groups.

### Larger changes

**1. Calendar: concurrent posts become fragments rather than identifiable posts.**  
**Element:** Side-by-side week cards.  
At roughly half a day-column width, network marks, wrapped states and short text fragments consume almost all available room. Users must open posts merely to distinguish them.

**Fix:** Below **120px card width**, show one full-width lead card and an explicit overflow control for nearby posts. Keep failures visible or name them in that control. Preserve time-proportional positioning; do not enlarge everything indiscriminately.  
**Source:** [Calendar.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx), `SIDE_MAX`, `stackBlocks`, `Event`.

**3. Composer: the desktop workspace has competing focal points.**  
**Element:** Canvas assets, bottom editor dock and right preview column.  
The screenshot makes users inspect several copies or representations of the same material before knowing which one controls publication. Buffer’s composer communicates the editing task more immediately.

**Fix:** Keep the required single canvas, but establish a stable editor/preview alignment. Reserve a **24px gutter**, align the preview’s top with the editor’s top, and fit unattached canvas material into the remaining unobscured area. Give attachment state an explicit “In post” versus “On canvas” distinction. Do not introduce a Write/Canvas switch.  
**Source:** [Compose.tsx:72](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Compose.tsx:72), [Stage.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/canvas/Stage.tsx).

**6. Agenda and History: desktop row columns prioritize alignment over reading.**  
**Element:** Shared post-row grid.  
The account track and **148px state track** reserve considerable width even for short states. Post text wraps while related destination information sits farther away.

**Fix:** Keep aligned rows, but reduce the state track to approximately **128px**, with **12px column gaps**. Give the recovered width to post text. Validate “Changes requested” at its longest before fixing the final value.  
**Source:** [styles.css:390](/C:/Users/jhonr/Documents/j-post/apps/web/src/styles.css:390), [PublicationItem.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/PublicationItem.tsx).

**8. Accounts: connecting more networks competes with managing existing ones.**  
**Element:** Permanent “Add an account” catalogue below connected accounts and groups.  
The header already provides Add account. Repeating connection choices makes an established workspace feel partly like onboarding and extends the phone page.

**Fix:** Put the network catalogue inside the existing Add account flow. Keep connected accounts and groups on the main page; retain a prominent catalogue only for the zero-account state.  
**Source:** [Accounts.tsx:463](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Accounts.tsx:463), [Accounts.tsx:477](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Accounts.tsx:477).

### Quick wins

**2. Calendar: compact recipients still use overlapping portraits.**  
**Element:** Account stacks in cards and the overflow list.  
Repeated faces make the small network badges carry nearly all the meaning. The phone calendar is notably harder to decode than History’s separate network marks. This also conflicts with the project’s compact-account rule.

**Fix:** Use one shared compact recipient treatment: **20px network logos, 4px gaps, no overlap**. Use the first handle and one count where space permits; do not append a second independently rendered handle list in the overflow popover.  
**Source:** [Account.tsx:129](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Account.tsx:129), [Calendar.tsx](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Calendar.tsx), `Event` and `MoreOnDay`.

**4. Settings: phone sign-in actions lose their row association.**  
**Element:** Password and passkey rows.  
The action wraps beneath label/value content without a consistent alignment. The information is readable, but scanning “which action belongs to which method?” takes unnecessary effort.

**Fix:** Change the shared compact row to a two-column phone grid: label/value together on the left, action on the right. When it cannot fit, move the action to a deliberate second row aligned with the value. Keep **44px targets** and an **8px row gap**.  
**Source:** [SettingsCard.tsx:41](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/SettingsCard.tsx:41).

**5. Agenda and History: multi-account summaries hide account identity on phones.**  
**Element:** Recipient footer.  
Network logos answer “where?” but not “which account?” The current examples remain understandable because networks are mostly distinct; two accounts on the same network would be ambiguous.

**Fix:** Keep a visible first handle plus `+N`, without truncating or breaking the handle mid-word. Let the shared footer wrap as a group when necessary rather than hiding the handle through `max-md:hidden`.  
**Source:** [Account.tsx:108](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Account.tsx:108), `AccountSet`.

**7. Review: appearance switching asks clients to interpret icons and explanatory machinery.**  
**Element:** “Preview appearance · 3 networks · same text and image” and network buttons.  
The long explanation describes implementation details, while the actual phone choices lose their text labels. A client should understand exactly what changes when tapping.

**Fix:** Use **“Preview on”** followed by labeled **X / Bluesky / Instagram** choices, wrapping if needed. Put **“Same post goes to all 3 networks”** on one quiet supporting line. Preserve the explicit approval scope near the decision buttons.  
**Source:** [Review.tsx:386](/C:/Users/jhonr/Documents/j-post/apps/web/src/pages/Review.tsx:386).

**9. Shared desktop sidebar: the connected-account label truncates its own count.**  
**Element:** “Connected accounts · 5” disclosure.  
This is measured general truncation, not a reported essential-text failure. Nevertheless, clipping a navigation label at its default width makes the shared shell look unfinished.

**Fix:** Shorten the label to **“Connected”**, render the count in a separate nonshrinking text span, and reserve the chevron’s width. Do not widen the entire sidebar to fix one label.  
**Source:** [Sidebar.tsx:124](/C:/Users/jhonr/Documents/j-post/apps/web/src/components/Sidebar.tsx:124).

## Keep-list

- **State clarity:** Solid Publishing, quiet Scheduled and explicit Failed labels communicate more than the reference calendars demonstrate.
- **Useful failure recovery:** Full rejection reasons and “Fix image” ahead of Retry are stronger than generic error badges.
- **Distinctive typography:** Fraunces headings and Work Sans give J-Post a recognizable identity without making the working UI decorative.
- **Warm, restrained color:** Sand and sea blue feel coherent. Do not replace them with Postiz’s heavier dark panels or generic white dashboard styling.
- **Real phone layouts:** Calendar becomes a readable day list, composition stays in flow, and New post does not float over content. Neither reference provides comparable mobile evidence.
- **Account-management rows:** Full handles, network names, useful scheduling counts and a credible missing-picture fallback work well.
- **Public review structure:** Comments above one decision form, clear approval scope and a required changes comment are worth preserving.
- **Accessibility baseline:** Keep the measured contrast, target sizes, overflow control and restrained type-role system while improving composition.
