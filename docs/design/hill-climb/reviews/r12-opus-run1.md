# J-Post round 12 design review

J-Post now ties Buffer overall at 7.6. It beats both references on showing what is scheduled, published or failed, and it trails Buffer on calm spacing and on icons. Most of what holds it back sits in a few shared parts: account avatars, the calendar card title, the account row, and the actions on a failed post. This was a read-only review; I changed no files.

## 1. Category scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.6 | 6.4 | 7.8 |
| Typography | 8.0 | 6.0 | 7.4 |
| Color and contrast | 7.8 | 6.2 | 8.0 |
| Spacing and layout | 7.3 | 6.2 | 8.0 |
| Consistency | 7.1 | 6.5 | 7.8 |
| Iconography | 6.8 | 6.8 | 7.8 |
| Clarity of state and information | 8.3 | 5.0 | 6.4 |
| Mobile | 7.6 | not shown | not shown |
| **Overall** | **7.6** | **6.2** | **7.6** |

- **Postiz** is only shown in a dark theme. Its gray-on-purple text is low in contrast, and the calendar and composer are dense. None of its shots shows a failure state, and they show little difference between scheduled and published posts.
- **Buffer's** shots are polished marketing captures. They show the composer, calendar, queue, analytics and approvals, but no failed or needs-attention state. That is why its state score stays low.

## 2. Per-screen scores

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 7.1 | 7.5 | Accounts appear as tiny 14px faces with network badges you can barely read. Titles break mid-word ("announceme/nt"). The failed card shows a dot and no word. On a repeating post, the repeat icon pushes the title in from the left edge. |
| agenda | 8.0 | 7.9 | On multi-account rows, "3 accounts ⌄" sits alone on a line under the text. Some header lines carry a handle and some do not, so the second line changes from row to row. |
| composer | 7.5 | 7.8 | "Tightest limit · X" breaks the copy rule. A saved draft opens under the title "New post", with a send time already filled in (check where it came from). |
| history | 7.8 | 7.4 | Each failed Instagram row gets its own solid "Fix image" button, even though the failures are identical. Rows posted to several accounts lose the handle from their header. |
| accounts | 7.5 | 7.0 | Where a display name exists, it takes the first line and the handle moves down to the metadata. Mastodon then wraps into three lines that start with "·". "7 scheduled" sits alone on a line. |
| settings | 7.4 | 7.6 | Rows are sparse and wide on desktop. It is the only phone screen with an extra off-scale type pair (16/24). |
| review | 7.9 | 7.7 | Heavy for a client who only needs to approve. The phone shows version buttons and "Show all versions" before the decision. |

## 3. Problems, ranked by impact

### Quick wins

1. **History shows several solid "Fix image" buttons (History, phone and desktop).** Two Instagram failures with the same reason each get a solid primary button. This breaks the rule that identical failures do not each get one, and it leaves the eye nowhere to land. Agenda already handles this correctly. `PublicationItem.tsx:197` calls `<PostActions … inline persist>` without `quiet`.
   - **Fix:** pass `quiet` to every failed copy after the first that shares the same `errorMessage` in the list. Use the same rule Agenda uses, and move it into a helper that both screens share.

2. **Calendar card titles break words in the middle (week calendar, desktop).** "Q2 launch announceme / nt:" is the clearest case. The class `[overflow-wrap:anywhere]` on the week card title (`Calendar.tsx:414`) breaks ordinary English words in 97–131px columns. The phone list has the same class at line 392.
   - **Fix:** use `break-words` (overflow-wrap: break-word) together with `hyphens-auto` and a `lang` attribute on the page. A word then only breaks when it is wider than the card.

3. **"Tightest limit · X" (composer preview header).** The copy rule names this exact phrase as shorthand. It comes from `PreviewColumn.tsx:63`.
   - **Fix:** change it to `Shortest limit: X · 150 left`, or `Preview for X (shortest limit)`.

4. **The account row puts the display name above the handle (Accounts, phone and desktop).** The Mastodon row reads "Jordan Ellis / Mastodon / · jordan@hachyderm.io / · Last post 3 d ago". That is four lines, two of them starting with a dot. The design rule says the handle gets its own line. Two accounts both named "Jordan Ellis" also look identical on line 1. The handle carries `wrap-anywhere` at `Accounts.tsx:105`, which allows the mid-word break the rule forbids.
   - **Fix:** line 1 is always `c().handle`. Line 2 is `Network · Display name · Last post …`. Drop `wrap-anywhere` from the handle.

5. **A lone toggle and a lone count sit on their own lines (Agenda desktop "3 accounts ⌄"; Accounts phone "7 scheduled").** Both break the rule that nothing sits alone on a line, and each row grows by about 28px.
   - **Fix:** in `PostEntry`'s wide layout (the `lead toggle …` areas in `styles.css` around line 370), place the toggle in the meta line after the time or handle. On a phone account row, add "· 7 scheduled" to the end of the line 2 metadata.

6. **The repeat icon shifts the title's left edge (week calendar card, Thursday 07:30).** The icon sits beside the title (`Calendar.tsx:413`), so that card's words start about 18px further right than every other card's. Ragged left edges slow scanning.
   - **Fix:** move `RepeatMark` into the header line after the time, matching the agenda's "↻ Every day at 07:30".

7. **A failed card shows a dot and no word (week calendar, desktop).** Tuesday's failed Instagram post shows a 6px rust dot and a pink tint. "Failed" is short and fits in a 150px card, and a failure is the one state the user must not miss.
   - **Fix:** in the `PostChip small` path, keep the word when the state is `failed` or `unconfirmed`. Only Scheduled and Published fall back to the dot.

### Larger changes

8. **Profile photos carry little information in compact account stacks (calendar cards, row footers on every screen).** Every account here is the same person, so the faces repeat. The network badge is about 8px and is the only thing that tells them apart. In week cards, "+3" next to tiny faces does not answer "which networks?"
   - **Fix:** in `components/Account.tsx` `AccountStack`, add a compact mode for stacks under 20px that draws network glyphs at 14px on a 18px tinted circle, with the photo only in tooltips and expanded lists. Use photos only at 24px and up, with a badge of at least 12px.

9. **The second line of a row changes shape (Agenda and History).** Single-account rows show "time · handle". Multi-account rows show only the time, then "N accounts" somewhere else. The reader cannot rely on where the destination appears.
   - **Fix:** the `PostEntry` header always shows the destination: the handle for one account, or "3 accounts" (with the toggle) for several, so the footer keeps only the stack and the state.

10. **The composer title is wrong for a saved draft (composer).** Opening the "Big news from the studio" draft shows "New post / Draft", and the Schedule button already reads "Thu 09:00". If that time came from the draft, the screen is fine but the title is wrong. If the composer filled it in, it breaks the rule that the composer never fills in a send time.
   - **Fix:** use the title "Edit draft" when a draft is loaded, and confirm the time comes from the saved draft.

11. **The "Next departure" sidebar card repeats what is on screen (every desktop screen).** It is about 100px of truncated text that repeats Today's next row, and it is one of the 72 places the measured checks found cut-off text.
   - **Fix:** shrink it to one line, "Next · 11:30 today", that links to the post, or remove it on Calendar and Agenda, where the same information is already on screen.

12. **Two nearly identical type sizes (all screens).** `t-task` 15/21 and `t-body` 15/22 differ by 1px of line height, which brings back the slightly different rows that the type roles were meant to remove. `settings-390` also adds 16/24.
   - **Fix:** set `t-body` to line height 21px, or `t-task` to 22px. Find the 16/24 element in Settings and give it `t-field`.

## 4. What to keep

- **The "Needs attention" block in Agenda.** It groups failures that share a reason ("2 posts · Instagram rejected the image: aspect ratio…"), leads with "Fix image" and puts Retry second. Neither reference has anything like it.
- **State shown as a dot plus a word**, with a solid "Publishing" pill and a quiet "Scheduled" one. "Published 3/3" counts in History tell you at a glance whether every copy went out.
- **The week calendar header summary:** "14 posts this week · 3 published · 1 failed (link) · 1 publishing · Times in UTC". The time zone is always visible.
- **"+1 at 11:15" and "+1 later" overflow links**, and the "+N more" popover that lists each post with its state and accounts in full.
- **Per-network character counts in plain words** ("X 150 left · Bluesky 170 left"), the network-named previews, and a Schedule button that says exactly when it will send.
- **The Ferry visual identity:** Fraunces titles with the wave underline, the sand background, one sea-blue hue, and rust kept for failures. It looks like its own product, where Postiz looks generic dark purple and Buffer looks generic white.
- **The phone layout:** New post in the top bar, nothing floating over content, no tap target under 44px, no overflow, and every page opening on its title.
- **Clean measured checks:** 0 contrast failures, 0 overlaps and 0 cut-off essential text across 19 screens. Keep these as gates.
