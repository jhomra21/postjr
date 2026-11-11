I reviewed all 14 light screenshots (7 screens at 1440 and 390), every reference PNG, and `checks.json`. The checks report zero contrast failures, zero overflow and zero small tap targets on all 28 captures, so the problems below are about design, not measurable defects.

Two limits on the comparison. The Postiz and Buffer images are marketing crops, so many categories are only partly visible. Neither reference shows a phone view, a history log or a public review page.

## Scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.4 | 6.8 | 8.0 |
| Typography | 7.6 | 6.5 | 7.8 |
| Color and contrast | 7.8 | 6.0 | 8.2 |
| Spacing and layout | 7.0 | 6.8 | 8.0 |
| Consistency | 7.2 | 6.0 | 8.0 |
| Iconography | 6.8 | 7.2 | 8.5 |
| Clarity of state | 8.4 | 4.5 | 6.0 |
| Mobile | 7.3 | not visible | not visible |
| **Overall** | **7.4** | **6.3** | **7.8** (mobile not counted) |

Notes on the reference scores:
- **Postiz:** dark UI only. The calendar cards show only a time and an avatar, or a "Personal" label, and never whether the post went out. Muted gray text on near-black is weak. The purple and pink buttons compete with each other ("Create Post" next to a pink AI button, "New Channel" next to "Generate Posts").
- **Buffer:** the cleanest visual system of the three. Network badges sit on avatars, and the calendar shows thumbnails first. But its calendar shows no post status, only colored tag dots. Status is only clear in the approval shot, which has green "Approve post" and red "Reject" buttons.

## J-Post problems, ranked by impact

### Quick wins

1. **Agenda, phone: the "Needs attention" rows hide the reason.** The handle gets up to 60% of the row, so the failure reason is cut off ("jordan.makes.st… · The …"). This is the most important text on the home screen, and a user has to open the post to learn why it failed. Fix: put the reason on its own line under the post excerpt with `line-clamp-2`, and keep only the network icon and a short handle on the meta line. File: `pages/Agenda.tsx:203-204`.

2. **Review, phone: the approve button looks ready while versions are still unread.** The sticky bar says "Viewed 1 of 3", but "Approve all 3 versions" looks like a normal, enabled primary button. Tapping it opens a confirmation instead, so the client gets an unexpected extra step. Fix: while `unviewed() > 0` on narrow screens, make "Review next" the primary button and the approve button an outline button labelled "Approve all (2 unread)". Do the confirm step up front instead of after the tap. File: `pages/Review.tsx:205` and `:354`.

3. **Composer, phone: the account picker overflows.** The "+2" circle overlaps a cut-off Threads tab, and the account chip is truncated to "jordan… · 4 accounts". The user cannot see where the post is going. Fix: show network icons only (20px, with a −6px overlap), then a count chip ("4 accounts"), and no handle text below `md`. Files: `components/AccountPicker.tsx` and `components/compose/CopyTabs.tsx`.

4. **History: two different counts on one screen.** The header says "10 posts", while the filter badges count publications (18). The numbers do not add up, which makes the log hard to trust. Fix: use the same unit in both places. Either change the subtitle to "18 deliveries across 10 posts", or label the badges "copies". File: `pages/History.tsx:110`, plus its subtitle.

5. **Calendar, desktop: two "New post" buttons.** One is in the sidebar and one is in the toolbar. Two identical primary actions weaken both and add a second accent block next to the week navigation. Fix: remove the toolbar button at widths of 1024px and up, and keep the sidebar button. Files: `pages/Calendar.tsx`, header actions in `components/PageHeader.tsx`.

6. **Review, desktop: the network is shown twice on each card.** Each preview card names its network in the header avatar and again in the footer label. Fix: remove the footer label. Also give all three cards the same media height (`aspect-[4/5]` with `object-cover`), so the Instagram card does not end lower than the others. File: `components/previews/Preview.tsx`.

7. **Composer: secondary actions look like plain text.** "Delivery details" and "Review" have no chevron and no button shape, so they read as paragraphs, not things to tap. Fix: make them disclosure rows with a 16px chevron, `h-11`, and a `border-t` divider. File: `components/compose/Composer.tsx:349`.

8. **Settings: disabled buttons look broken.** "Delete account" and "Send comment" (on Review) are disabled and very pale, with no reason given. A user cannot tell whether the button is broken or blocked. Fix: keep them at full contrast with an outline style, and add a hint line, for example "Type DELETE to enable" or "Write a comment first". Files: `components/DeleteAccount.tsx`, `pages/Review.tsx`.

### Larger changes

9. **Calendar, desktop: posts outside 07:00–16:00 are easy to miss.** The grid shows nine hours, and later posts collapse into a "+1 later" chip at the bottom edge. Evening posts, which are common for social media, look like overflow. Fix: fit the visible range to the week's earliest and latest post (±1 hour), or open the grid scrolled to the first post. Keep the chips, but put them in the day header ("3 · +1 after 16:00"). File: `pages/Calendar.tsx:473-522` and `:649`.

10. **Calendar cards are text-only.** Week cards clamp to two lines with no thumbnail. Buffer's calendar is easy to scan because media leads each card. Fix: when a post has media, show a 32×32 thumbnail on the right of the week card, using `PostThumb` that already exists. File: `pages/Calendar.tsx:368`.

11. **Iconography is the weakest area.** Network identity uses small monochrome glyphs or initials in places where Postiz and Buffer use avatars with a network badge. On the Accounts and Agenda screens, separate accounts on the same network look alike. Fix: use a 28px avatar with a 14px colored network badge at the bottom right, everywhere an account appears (Agenda rows, History "By account", the composer picker, Accounts). Files: `components/network-logos.ts`, then the call sites.

12. **Settings, desktop: the page wastes width.** The content column is `max-w-3xl` inside a 960px page, which leaves about 470px of empty space on the right. Inputs are `sm:max-w-sm`, so each card is half empty. Fix: either center the column next to the 160px nav, or use a two-column layout per card (label and help text on the left at 240px, control on the right). Files: `pages/Settings.tsx:240`, `:271`, `:166-174`.

13. **History rows have two layouts.** Single-account rows show an extra account line with a check, while multi-account rows show "N accounts ▾". The eye keeps re-learning the row shape. Fix: every row gets the same right-hand cluster (network badges, then a status pill), with the expand chevron on the left only for multi-account rows. File: `components/PublicationItem.tsx`.

14. **Agenda, phone: rows are too tall.** Accounts stack one per line, so only about three posts fit per screen. Fix: put the accounts on one line as overlapping network badges plus a count, and move the per-account status into the expanded view. File: `pages/Agenda.tsx:186-194`.

15. **The calendar heading's decoration draws attention to itself.** The serif title with a squiggle underline is the most eye-catching thing on a screen whose job is the grid. Fix: drop the underline and keep the serif at its current size. The summary line, with its red "1 failed" link, already does the work. File: `components/PageHeader.tsx`.

I left out the phone "New post" button covering a row. The `fab-clear` padding already keeps the last item clear, so overlap during a scroll is normal.

## What J-Post does better than the references (keep these)

- **Post state on every surface.** Status-colored left borders and pills on calendar cards, the red "1 failed" link in the calendar summary, and the "Needs attention" card at the top of Agenda. Neither reference shows a published or failed state on its calendar.
- **History as a delivery log.** Per-account results, status filters with counts, and the "By account" breakdown. Neither reference has an equivalent screen.
- **A review flow that will not approve unread versions.** The "Viewed N of M" counter, the confirmation for unopened versions, and "Applies to every version" are more careful than Buffer's one-click "Approve post". Keep the logic and fix only the button emphasis (item 2).
- **The composer's sticky bottom bar on phone,** which shows the date and time and "Schedule · Thu 09:00": the user sees exactly what will happen before tapping.
- **A calm light palette** with a single rust accent kept for failures and danger. This scores better on contrast than Postiz's dark purple and pink, and it measures zero contrast failures.
- **Settings structure:** the scroll-spy navigation on desktop, the "Section" select on phone, a clearly separated danger zone, and API keys that show when they were last used.
- **Phone tap targets and overflow:** zero failures across all screens. Do not lose this in a redesign.
