I scored J-Post at 7.9 overall, ahead of Buffer (7.6) and well ahead of Postiz (6.0). Its strongest areas are state clarity and the phone layouts. Its weakest are the desktop week calendar's narrow cards and a few places where a shared component breaks the rules in DESIGN.md.

The measured checks are all clean: contrast, overflow, overlap, tap targets and cut-off essential text are 0 on every screen, and no screen uses more than 7 type pairs. Every problem below therefore comes from looking at the screenshots and reading the source.

## 1. Category scores

| Category | J-Post | Postiz | Buffer |
|---|---|---|---|
| Visual hierarchy | 8.0 | 6.2 | 7.8 |
| Typography | 8.1 | 5.9 | 7.6 |
| Color and contrast | 8.1 | 5.6 (grey on dark, neon purple) | 7.8 |
| Spacing and layout | 7.5 | 6.0 | 8.0 |
| Consistency | 7.6 | 6.2 | 7.9 |
| Iconography | 7.2 | 6.8 | 7.7 |
| State and information clarity | 8.4 | 5.4 (state is almost never written out) | 6.8 (queue times are clear; approval only in the collaborate shot) |
| Mobile | 8.0 | Not shown | Not shown |
| **Overall** | **7.9** | **6.0** | **7.6** |

## 2. Per-screen scores

| Screen | Desktop | Phone | What holds it back |
|---|---|---|---|
| calendar-week | 7.0 | 8.2 | Desktop: cards are 97–131px wide, so the state is a dot only, titles show 3–4 words, and "announceme/nt" breaks mid-word. The 06:00–16:00 window hides Sunday's only post behind "+1 later". Phone: "1 publishing" wraps onto a line of its own. |
| agenda | 8.0 | 8.1 | Each row shows its accounts twice, as an avatar stack with "+1" and as a "3 accounts ▾" toggle. Single-account rows put the handle in the header, multi-account rows don't, so headers differ from row to row. |
| composer | 7.9 | 7.6 | Phone: the sticky footer is two rows (about 120px), and the send time appears twice ("Thu Mar 13, 09:00 UTC" and "Schedule · Thu 09:00"). Desktop: the preview eyebrow still says "Tightest limit". |
| history | 7.8 | 7.9 | On desktop the "2 accounts ▾" toggle sits alone on its own line under the row's words. |
| accounts | 7.6 | 7.7 | A "Test network" row with a "Connect Test network" button is visible to users. Two rows both read "Jordan Ellis" on their first line. The Groups card fills half the width and leaves a dead area on the right. |
| settings | 8.0 | 8.0 | The email appears three times on one screen. Sign-in rows say "Not linked" with no action of their own. |
| review | 7.7 | 7.8 | Approving and commenting are two separate forms. Images are left-aligned with about 40px of gap on the right. The meta line reads backwards ("Jordan Ellis sent it", "Mar 13, 13:00 planned"). |

## 3. Ranked problems

### Quick wins

**1. Desktop week calendar: titles break mid-word and failures are a dot only.**
- **What's wrong:** On a 97px card, "announcement" is split as "announceme / nt" and the Japanese line breaks at random characters. The failed Tue 11:00 card shows a 6px red dot and the word goes to screen readers only. A failure is the one state people must never miss.
- **Fix:**
  - On the week-card title (`pages/Calendar.tsx:414`), replace `[overflow-wrap:anywhere]` with `[overflow-wrap:break-word] hyphens-auto`.
  - In `ui/badge.tsx:37`, keep the word for `failed` even under 170px: skip `@max-[170px]:sr-only` when the state is failed. "Failed" fits in about 40px.
  - When space runs out, drop the account stack on that card to 1 plus "+N".

**2. Week cards lose words to the picture.**
- **What's wrong:** Every card with a picture measures 97px of text width against 131px without one (`checks.json`), so the picture costs about 34px of words.
- **Fix:** In `Calendar.tsx:415`, show `<PostThumb size="xs">` only when the card is wider than 170px, for example `@max-[170px]:hidden` on the thumb. The colored left edge and the title carry the card.

**3. A post's accounts appear twice in list rows (Agenda and History).**
- **What's wrong:** The footer shows the avatars plus "+1", then "3 accounts ▾". This breaks the DESIGN.md rule that a set appears in one control. On desktop the toggle also gets its own grid row (`styles.css:370–372`, `"lead toggle thumb accounts state"`), which leaves "2 accounts ▾" alone on a line.
- **Fix:** In `components/PublicationItem.tsx`, make `AccountsToggle` render the `AccountStack` plus a chevron as one button, and remove the separate `accounts` part. In `styles.css:366–431`, drop the toggle row from the wide grid. It becomes 3 rows: title, meta, detail.

**4. A fake network is shown to users.**
- **What's wrong:** Accounts → Not connected lists "Test network" with a "Connect Test network" button, from `NETWORK_LABELS.fake` in `format.ts:108`. It looks like a bug and invites a pointless click.
- **Fix:** Filter `"fake"` out of `unconnected()` in `pages/Accounts.tsx:430–434` unless a dev flag is set.

**5. Account rows lead with a name instead of the handle.**
- **What's wrong:** The Bluesky and Mastodon rows both read "Jordan Ellis" on their first line, and the handle is pushed to line 2 between the network and "Last post". DESIGN.md says the handle is what tells accounts apart.
- **Fix:** In `Accounts.tsx:101–105`, always put `c().handle` on line 1. Line 2 becomes "Name · Network · Last post".

**6. "Tightest limit · Bluesky" eyebrow in the composer preview.**
- **What's wrong:** This is the exact wording the Copy rule bans (`components/previews/PreviewColumn.tsx:63`).
- **Fix:** Use the toolbar's wording: `${named(lead)} limit · ${left} left`. Or remove the eyebrow, since the toolbar already says "X limit · 150 left".

**7. Settings: the email is repeated and sign-in rows have no actions.**
- **What's wrong:** "jordan@example.com" appears under the title, in the Email row, and in the sidebar footer. Password, Passkeys, GitHub and Google rows show values only, with one "Manage sign-in methods" link at the top right. Someone who wants to link Google has to guess that the link is the way in.
- **Fix:** In `pages/Settings.tsx`, remove the subtitle. Give each row a right-aligned secondary button: "Add passkey", "Link GitHub", "Link Google", "Change password".

**8. Review page meta line reads backwards.**
- **What's wrong:** "**Jordan Ellis** sent it · **Mar 13, 13:00** planned" puts the label after the bold value.
- **Fix:** Write "Sent by Jordan Ellis · Goes out Thu Mar 13, 13:00 UTC".
- **Also:** The X and Bluesky preview images are fixed at about 256px inside a 306px card, so the card looks lopsided. Set the media to `w-full` in `PreviewMedia`.

### Larger changes

**9. The desktop week shows only 06:00–16:00.**
- **What's wrong:** Wed and Sun show "+1 later". Sunday's column looks empty and its only post is below the fold. With 64px per hour, a 1440×900 week shows 10 hours.
- **Fix:** Fit the visible range to the week's posts (earliest minus 1h to latest plus 1h). Or use 48px per hour when the week has posts after 16:00, so the whole planned day fits.

**10. The review page uses two forms for one decision.**
- **What's wrong:** "Your name / Approve all 3 versions / Request changes" sits above a separate "Your feedback" box (96px, with a disabled "Send comment"). A client can't tell whether "Request changes" uses the comment, or whether they need to type their name again.
- **Fix:** In `components/ReviewPanel.tsx`, use one block: name, an optional comment (required for Request changes), then the two buttons. Show the comment thread above it.

**11. Phone composer footer is too tall and repeats the time.**
- **What's wrong:** The time field plus the Save/Schedule row take about 120px of 844px, and the time is shown twice.
- **Fix:** Move the time field into the form under "To". Keep the footer to one 64px row: "Save draft" and "Schedule · Thu 09:00" (or "Choose a time" while disabled).

**12. Network marks are too small on calendar cards.**
- **What's wrong:** `AccountStack size="xs"` (`Calendar.tsx:408`) draws a face with a network badge of about 7px, so on Wed 08:00 or Thu 09:00 you can't tell X from Threads. DESIGN.md says where a post goes must be visible at every width.
- **Fix:** At `xs`, draw the 12px network logos (`AccountMark`) without faces, since faces only matter when one network has two accounts. Or raise the badge to 10px with a 1.5px ring.

## 4. Keep these in a redesign

- **State is always written out.** The dot plus word Badge, the solid Publishing state, and the full failure reason with a fix-first button ("Fix image" ahead of Retry) beat both references. Postiz barely shows state at all, and Buffer shows it only in its approval view.
- **Phone layouts.** The day strip with dots, "Earlier this week · 2 days · 1 failed", the Needs attention card with the full rejection reason, and New post in the top bar. Neither reference shows a phone design.
- **The composer never fills in a time.** The send time is spelled out on the button ("Schedule · Thu 09:00"), and limits are in plain words ("X limit · 150 left").
- **The review page.** Real per-network previews (Instagram puts the image first, as the network does), "3 of 3 viewed", and "Approve all 3 versions". Buffer's approval flow is more generic.
- **Header summaries.** "14 posts this week · 3 published · 1 failed (link) · 1 publishing · Times in UTC" gives a one-line status that neither reference has.
- **The visual style.** Fraunces titles over Work Sans, with sea blue as the only hue and rust only for failures. It reads calmer and more distinct than Postiz's purple-on-black and less generic than Buffer's SaaS look, and contrast passes everywhere (0 failures).
- **Settings and Danger zone.** One section per tab, with Delete account in a Danger zone row behind a confirmation.
