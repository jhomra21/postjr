# J-Post round 14: design review

J-Post is ahead of both references on telling people what is scheduled, published or failed, and on keeping text readable. It is held back by the week calendar's geometry and by the composer's layout at 1440px. The measured checks are clean on all 19 captures: no contrast failures, no overflow, no phone tap targets under 44px, nothing essential cut off, and at most 6 font-size/line-height pairs per screen. So the remaining problems are about layout and meaning, which those checks don't measure.

One caveat: by the time I wrote the scores, only the calendar, agenda, composer, phone accounts and phone settings shots were still in my working context. My earlier notes on history, review and desktop settings were brief, so treat those scores as lower-confidence.

## 1. Scores by category

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 7.6 | 6.4 | 7.6 |
| Typography | 7.9 | 6.2 | 7.3 |
| Color and contrast | 7.8 | 5.8 | 7.4 |
| Spacing and layout | 7.1 | 6.3 | 7.8 |
| Consistency | 7.8 | 6.0 | 7.6 |
| Iconography | 7.4 | 6.8 | 7.8 |
| Clarity of state | 8.3 | 4.0 | 5.5 |
| Mobile | 7.6 | not visible | not visible |
| **Overall** | **7.7** | **5.9** | **7.3** |

**Postiz.** Its calendar cards cut titles off ("Launch Tea…", "New Track…"). The README calendar shows only a time and an avatar. The purple and pink buttons compete for attention, and the grey labels on the dark background are faint. No published or failed state appears anywhere.

**Buffer.** Spacing and the channel tiles are the best in the set. But its main "Schedule Posts" button is pale green with white text, which is low contrast. Its calendar cards show network icons and tag bars, but nothing says whether a post went out.

## 2. J-Post scores by screen

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 7.2 | 7.6 | Desktop: the grid stops at about 17:30 and crops later cards. Cards are drawn taller than their time, which forces "+1 at 11:15". An orange edge has no label. |
| agenda | 7.9 | 7.8 | The account set appears twice per row (avatars plus "N accounts"), and the "Account states" label is jargon. |
| composer | 7.2 | 7.5 | The card fills only the top half of the page, and the recipients sit outside it. The X preview's "x" looks like a close button. Four character counters are always shown. |
| history | 7.6 | 7.5 | Rows are solid. Long posts are cut at 3 lines with no visible "more". |
| accounts | 7.8 | 8.0 | The subline "5 accounts · 5 connected" repeats itself, and the Instagram row's details don't match the others. |
| settings | 7.4 | 7.5 | On the phone, Sign-in methods squeeze a label, a value and a button onto one line. |
| review | 7.7 | 7.6 | Clear, and the decision form follows the rules. The phone page runs long before the decision form. |

## 3. Problems, ranked by impact

### Larger changes

1. **The week grid crops posts (calendar-week, 1440).** The grid ends at about 17:30 at 900px tall. The Wed 17:00 and Sun 16:45 cards are cut off at the frame, and "+1 at 17:00" sits in a footer under one column. Someone checking their evening posts sees half a card.
   - **Fix:** Make the grid body scroll inside its frame, with the day header sticky. Give each hour at least 48px instead of squeezing hours to fit the space (`scale()` around Calendar.tsx:549). On load, scroll to the earlier of "now" and the first post. Never draw a card past the frame edge.

2. **Week cards look like they have a duration (Calendar.tsx:416, "block height is time-proportional").** A post happens at one moment, but each card takes about 4 lines, roughly 1.5 hours of grid. Neighbours then collide: Fri shows "+1 at 11:15", and the Thu cards touch.
   - **Fix:** Anchor each card at its start time with a fixed size: a header line plus 2 lines of `t-post` (14/20), about 72px. Lay posts closer than about 30 minutes side by side in sub-columns instead of collapsing them to "+1".
   - **Related:** "+1 at 17:00" should follow the fold rule and say what it hides, for example "+1 · 17:00 Mastodon" (Calendar.tsx:739).

3. **An unlabeled orange state (Thu 13:00 "Q2 launch").** It has an orange left edge and dot, but no word. The week summary ("3 published · 1 failed · 1 publishing") doesn't list it either. The orange is also close to rust, which is reserved for failures. That breaks the "dot plus a word" rule for exactly the post that probably needs action.
   - **Fix:** Treat it like Failed: keep its word even on cards narrower than 170px, for example "Awaiting approval". Add it to the summary line. Move its colour away from rust in hue, or use a ring dot instead of a filled one. The change belongs in `Badge`/`PostChip`.

4. **The composer splits the post and wastes the page (composer-1440).** The "To" chips sit above and outside the "Shared copy" card. The card ends at about 45% of the page height, so the Save/time/Schedule bar floats mid-screen with empty sand below.
   - **Fix:** Make "To" the first row inside the card, with the same 16px inset. Make the action bar sticky at `bottom: 24px` in the composer column, so it stays in one place while the text field keeps its 160–220px auto-growing rule.
   - **Also:** The "…" at the far right of the To row has no meaning in context. Move it into the card header.

5. **Agenda rows show the account set twice, under a jargon label (PublicationItem.tsx:98–109).** The right side shows avatars, "+1" and "Account states ⌄", and the line under the post repeats "3 accounts". This breaks the "a set appears in one control" rule. "Account states" means nothing to someone who didn't build it.
   - **Fix:** Remove the "N accounts" line for multi-account posts and keep the handle line only for single-account posts. Replace the label with the lead handle plus a count ("jordan.makes +2 ⌄"). Keep "Show each account's state" as the aria-label.

### Quick wins

6. **The X preview header in the composer shows "x" at the top right**, where people expect a close button. Use the same 14px X mark used everywhere else. It belongs in the preview header in `components/previews/Preview.tsx`.

7. **The counter row always shows four counters** ("X 150 left · Bluesky 170 left · Threads 370 left · Instagram 2070 left"). Three of them are noise. Show one line per network only when it is under 20% of its limit or over it. Otherwise show the single nearest limit in the house wording, "X limit · 150 left", which Composer.tsx:323 already uses in another path.

8. **The sidebar's "Next scheduled post" card** cuts the post to "Behind the scenes: our …" (164px shown of 618px) on every desktop screen. Show the time plus network marks, and either clamp the words to 2 lines or drop them. The card is in Sidebar.tsx:172.

9. **The calendar's current-time line is a 1px line** (Calendar.tsx:721). On the tinted Wednesday column it is nearly lost. Make it 2px, extend the time label from the gutter into the line, and add a 6px dot.

10. **Settings on the phone, Sign-in methods:** "Password · On · [Change password]" squeezes three columns into 390px. Put the label and value on one line and the button on its own line below, aligned left at full row width. The fix goes in the shared row in SettingsCard.tsx, not just Settings.

11. **The accounts subline** "5 accounts · 5 connected" says the same thing twice. Say "5 accounts" when all are connected, and "5 accounts · 1 needs reconnecting" otherwise. The Instagram row says "Checked 5 min ago" while the others say "Last post". Use "Last post" everywhere and fall back to "Checked" only when an account has never posted.

## 4. What J-Post already does better (keep these)

- **State is always a dot plus a word, and rust means only failure.** Failed cards keep the word "Failed" and a rust fill even at 107px wide. Neither Postiz nor Buffer shows any state on its calendar.
- **Every post shows its networks**, as 12–14px logo marks on calendar cards and avatars with network badges in rows. Postiz shows one avatar and a cut-off title; Buffer shows icons but no text.
- **"Needs attention" puts the fix first.** It states the reason once in full ("Instagram rejected the image: aspect ratio must be between 4:5 and 1.91:1"). Only the first "Fix image" button is solid, and Retry comes second.
- **The time zone is always visible** ("Times in UTC" in the header, "UTC" beside the time picker), and the Schedule button repeats the chosen time ("Schedule · Thu 09:00").
- **Post words stay readable.** They wrap to 3–4 lines on cards, Japanese text renders cleanly, and handles are never cut.
- **The measured checks are disciplined:** no contrast failures, no tap targets under 44px, at most 6 type pairs per screen, and the Fraunces titles give each page a clear start.
- **The phone layout is native in spirit.** New post is a 44px icon in the top bar instead of a floating button, there is one title per page, and settings uses a section select instead of a long scroll.
