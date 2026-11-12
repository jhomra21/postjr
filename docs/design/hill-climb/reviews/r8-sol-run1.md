| Category | J-Post | Postiz | Buffer |
|---|---:|---:|---:|
| Visual hierarchy | 8.2 | 7.6 | 8.9 |
| Typography | 8.3 | 7.5 | 8.7 |
| Color and contrast | 8.7 | 7.8 | 8.8 |
| Spacing and layout | 8.0 | 7.5 | 8.8 |
| Consistency | 8.6 | 7.8 | 8.9 |
| Iconography | 7.5 | 8.0 | 8.5 |
| Clarity of state and information | 8.5 | 7.6 | 8.4 |
| Mobile | 7.8 | Not shown | Not shown |
| **Overall** | **8.2** | **7.7** | **8.7** |

Scores assess the supplied images, not unseen functionality. Overall scores average the visible categories. Neither reference shows mobile, settings, or a directly comparable public review page. Their analytics images inform visual-system scores, not feature comparisons.

J-Post already looks coherent and credible. Buffer leads in effortless scanning and layout discipline. Postiz offers stronger channel recognition, but its dense dark surfaces and small secondary text are not improvements J-Post should copy.

## Per-screen scores

| Screen | Desktop | What holds desktop back | Phone | What holds phone back |
|---|---:|---|---:|---|
| Calendar-week | 8.0 | Narrow cards obscure post identity; the expanded collision list becomes disproportionately tall. | 7.5 | The week becomes a long chronological list starting with past days, rather than prioritizing today. |
| Agenda | 8.6 | Failure recovery emphasizes Retry even when the image needs correcting. | 8.0 | Header, attention panel, and drafts disclosure consume much of the first viewport before today's work. |
| Composer | 8.5 | Small destination marks and compact preview rows make cross-network checking harder than writing. | 8.2 | Versions, previews, and destination selection require several separate disclosures. |
| History | 8.1 | Dense metadata and small account marks weaken rapid delivery verification. | 7.4 | The long scheduler post expands into a wall of text, breaking the list's scanning rhythm. |
| Accounts | 8.5 | Scheduled counts describe workload but do not open that workload. | 8.4 | Healthy accounts consume substantial vertical space; the fifth account and groups require scrolling. |
| Settings | 8.0 | Routine identity settings, security forms, and developer tools remain one long document. | 7.6 | The section selector jumps within a very long page instead of reducing what is shown. |
| Review | 8.8 | Strong version comparison, but the name field and decision controls precede the content they concern. | 8.1 | The large fixed decision bar competes with the previews and repeats version-navigation choices. |

**Measured evidence:** Across 19 captures, `checks.json` reports zero contrast failures, horizontal overflows, undersized phone tap targets, or essential-text truncations. Its 61 general truncation findings are mostly excerpts, not 61 usability defects. Conversely, the visibly overlong History row and calendar popover still deserve correction despite those clean safety checks.

## Ranked problems

Ranks are global; quick wins and larger changes are separated below. Source paths are relative to `apps/web/src/`.

### Quick wins

**3. Reinstate bounded post excerpts in the rendered lists**

- **Screens / element:** Phone History, the long “We rebuilt the scheduler…” entry.
- **Problem:** One post shows a substantial paragraph while neighboring entries are compact. Users must scroll through copy to reach publication outcomes.
- **Fix:** Limit list copy to **3 lines at 15/21px**, followed by an explicit “Read post” link if needed. Keep failure reasons, delivery times, and outcomes outside that clamp.
- **Source:** `components/PublicationItem.tsx`, `PostEntry` and `PostBlock`.
- **Important:** Source already requests a three-line clamp. Investigate why the captured rendering does not honor it rather than adding another truncation abstraction.

**4. Make the calendar collision popover a list, not a reading panel**

- **Screens / element:** Desktop `calendar-more-open`, the first long post.
- **Problem:** The first entry occupies most of the popover, pushing the second entry down and covering several calendar columns. The user opened this to distinguish nearby posts.
- **Fix:** Use a **360px-wide** popover, **3-line excerpts**, **12px row padding**, and a maximum height of **min(480px, viewport height minus 32px)**. Retain time, account, and status for every entry.
- **Source:** `pages/Calendar.tsx`, `MoreOnDay`. It also already specifies a clamp that the screenshot does not reflect.

**5. Make destination networks recognizable without decoding miniature badges**

- **Screens / element:** Calendar, Agenda, History, composer destination stacks.
- **Problem:** Faces overlap while their network logos become tiny corner details. The source renders the small avatar's logo at **6px**. Users need to distinguish X from Threads, not recognize the same person's face repeatedly.
- **Fix:** In compact multi-account summaries, use **16px standalone network marks** with a destination count. Retain avatar-plus-network treatment in account selection and account management. Show handles in the expanded delivery list.
- **Source:** `components/Account.tsx`, `Avatar` and `AccountStack`; relevant callers in `pages/Calendar.tsx` and `components/PublicationItem.tsx`.

**7. Turn account workload counts into useful navigation**

- **Screens / element:** Accounts, “Connected · 7 scheduled” and equivalent counts.
- **Problem:** The screen tells users which account has work queued but gives no direct route to inspect it.
- **Fix:** Keep “Connected” quiet; make **“7 scheduled”** a separate link opening Calendar or Agenda filtered to that account. Preserve a **44px phone hit area**.
- **Source:** `pages/Accounts.tsx`, `Row`; account filtering lives in `components/CalendarFilter.tsx`.

### Larger changes

**1. Offer correction before retrying a deterministic failure**

- **Screens / element:** Agenda attention panel and failed History entries.
- **Problem:** The screenshot explicitly says Instagram rejected the image's aspect ratio, yet the prominent action is **Retry**. Sending unchanged media again is not a meaningful recovery path.
- **Fix:** For media-validation failures, make **“Fix image”** primary and open the failed account's version with its media controls. Explain: “Use an image between 4:5 and 1.91:1.” Offer Retry as primary only for failures that can plausibly recover unchanged.
- **Source:** `pages/Agenda.tsx`, `components/PostActions.tsx`, `components/PublicationItem.tsx`. Prefer structured failure categories over matching error-message text.

**2. Give the phone calendar a useful starting position**

- **Screens / element:** Phone Calendar-week, chronological day cards.
- **Problem:** The current week opens with Monday's already-published work. Today is farther down the page, although checking upcoming work is the scheduler's immediate job.
- **Fix:** Add a **44px-high weekday strip** showing dates and post indicators. Open the current week at today, with earlier days still accessible. Keep the full chronological list for browsing other weeks.
- **Source:** `pages/Calendar.tsx`, `DayList`, header controls.

**6. Simplify the phone review decision bar**

- **Screens / element:** Public Review, fixed footer and version controls.
- **Problem:** “Show all versions,” “Review next,” and “Approve all (2 unread)” present overlapping routes through the same task. The tall footer reduces the space available to inspect the actual post.
- **Fix:** Before all versions are viewed, show **“1 of 3 viewed”**, one **“Next version”** primary action, and a secondary changes action. Put approval-with-unread-versions behind a deliberate secondary option. After viewing all versions, replace Next with **“Approve all 3.”** Target a footer around **96–112px**, retaining 44px controls.
- **Source:** `pages/Review.tsx`, `createFeedback`.
- **Preserve:** The existing unread-version confirmation. This is a hierarchy issue, not an absence of safeguards.

**8. Make Settings sections actual destinations**

- **Screens / element:** Settings, desktop section navigation and phone section selector.
- **Problem:** Password fields, passkeys, feeds, API keys, connected apps, and account deletion remain stacked in one document. The navigation changes scroll position, not task scope.
- **Fix:** Show one selected section at a time: **Account**, **Security**, **Publishing**, **Developer access**, **Delete account**. Keep the phone selector and desktop navigation, but have them switch panels with linkable URLs. Keep deletion isolated from routine account details.
- **Source:** `pages/Settings.tsx`; existing cards can remain intact.

## Keep-list

- **The light visual identity.** Fraunces headings, Work Sans body copy, cream surfaces, blue actions, and restrained wave details give J-Post more character than Buffer's neutral utility UI without Postiz's visual density.
- **Explicit operational states.** Published, Publishing, Failed, Scheduled, and Needs approval are readable words, not just colored dots. These captures communicate exceptions better than the reference calendars.
- **The attention-first Agenda.** Failures have a dedicated, visible place. Improve the recovery action without hiding this panel.
- **Post-level grouping with delivery-level detail.** “Published 3/3” and expandable account outcomes prevent repeated copies of the same post from overwhelming History.
- **The composer’s shared-copy model and tightest-limit preview.** These directly support “write once, publish across networks.” Preserve them through any layout changes.
- **Real phone adaptation.** Day lists, collapsible drafts, a reachable scheduling footer, and large controls are deliberate adaptations, not a desktop interface squeezed narrower.
- **The public review page’s focus.** No application sidebar, clear planned time and timezone, network versions, and explicit approval scope. Neither supplied reference demonstrates this workflow as clearly.
- **The measured accessibility baseline and missing-picture fallback.** Preserve the clean contrast, overflow, tap-target, and essential-text checks. The initial avatar looks intentional rather than broken.
