# Break UI audit

The worst data PostJr's API accepts, shown on every screen at four widths. Report only: no app code changed.

- Spec: `e2e/specs/break-ui.spec.ts` (data goes in through the real API; nothing in the app is switched).
- Run on demand: `E2E_PORT_SHIFT=6100 E2E_WORKERS=3 bun run --cwd e2e audit specs/break-ui.spec.ts`, 4 passed (6.0 min). Typecheck and lint clean.
- Full output (about 330 PNGs plus `audit-<state>.json`, `notes-<state>.json`): `e2e/results/artifacts-s6100/break-ui-break-UI-<state>-data-on-every-screen-at-every-width/` (not committed). The shots cited below are copied to `docs/design/break-ui/<state>/`.
- Widths: 1440x900, 390x844, 320x700, 1440 with `html{font-size:200%}`. States: empty, one, worst, huge (34 accounts, 64 posts on one day, 25 keys, 12 groups).
- How I looked: I opened about 40 shots myself (the cited ones plus agenda, history, accounts, calendar, compose, sidebar and settings in worst, plus one/empty/huge samples). The rest I read from the machine audit (`documentWider`, elements past the right edge, boxes narrower than their text), so a finding from audit only is marked "audit".

## Phase 1: what the app renders, and the limit

| Field | Source | Limit | Optional |
| --- | --- | --- | --- |
| Post body | `CreatePostInput.body` | 100,000 (`LIMITS.textChars`, api.ts:108); each network judges its own copy (X 280, Bluesky 300, Mastodon 500 default, Instagram 2,200) | No (blank allowed on drafts) |
| Account handle | provider profile | none found; a Mastodon handle is `@user@server`, 70+ characters is real | No |
| Display name | provider profile | none found; can be empty | Yes |
| Group name, API key name | `LIMITS.nameChars` | 200 | No |
| Webhook URL | `/v1/webhooks` | 2,048 (checked in e2e) | No |
| Thread parts, media alt | `LIMITS.threadParts`, `LIMITS.altChars` | 24 parts, 5,000 alt (networks cut lower: Instagram 1,000) | alt is required per image |
| Failure reason | network's own error text | none found (API returns whatever the network sent; the fake's Instagram message is 330 characters with a URL) | Yes |
| Recipients on a post | `LIMITS.channels` | 100 | No |
| Calendar day | posts per day | none found | |
| Review comment author, comment | `REVIEW.nameChars`, `REVIEW.commentChars` | api.ts | |

Seeded data worth knowing: a 100,000-character draft with no recipient (no network takes it; only a draft can hold it), a 2,000-character draft, 330-character failure reason with a URL and token fingerprint, handles of 1 and 63/70 characters, a Thai display name of 70 characters, RTL, CJK, ZWJ emoji, newlines, `<script>`, a 24-part thread, a 1,000-character alt, a 200-character group name, 200-character key name, 1,900 and 2,048-character webhook URLs.

## Part 1: what broke

Worst first. Paths are in `docs/design/break-ui/<state>/` unless noted.

| # | Severity | Surface | Field | Worst-case value | What happens | Fix | Screenshot |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Broken | Accounts, at 320 and 1440 zoom | Handle on a Disconnected row | `reconnect.me.please.with.a.long.handle` (38 characters) beside the "Disconnected" badge and the Reconnect button | The handle column shrinks to one character wide: the handle reads as a vertical strip of letters 30 lines tall, the display name and "unauthorized" wrap the same way | The `Account` in the row has `flex-1` and `min-w-0`, so it yields everything to the badge and the button. Give it a floor: `flex-[1_1_12rem]` so the row wraps the badge and button to a second line instead. `apps/web/src/pages/Accounts.tsx:126-128` (row `flex-wrap`, `Account class="flex-1"`) | `worst/accounts-worst-320.png`, `worst/accounts-worst-1440-zoom200.png` |
| 2 | Broken | History, "Deliveries by account" (1440) | Handle, wrapped | Mastodon and Bluesky handles (70 and 63 characters) | The handle wraps to 3 lines inside a button fixed at `h-9` (36px), so the lines print over the row below: three handles overlap, none readable | `h-9` to `min-h-9 h-auto py-1`. `apps/web/src/pages/History.tsx:164` | `worst/history-worst-1440.png` |
| 3 | Broken | History rows at 390 and 320 | Failure reason | Instagram's 330-character reason with a URL (no break opportunities) | The reason runs past the right edge and is cut mid-URL ("media_publis", "access_token_fin"); the page is 821px wide in a 390px frame (audit: `main` 821>390). The reason also prints twice (summary row, then under the account) | Add `wrap-anywhere` (`overflow-wrap:anywhere`) to the reason paragraphs. `apps/web/src/components/PublicationItem.tsx:265` and `:324`. Agenda already wraps it; History does not | `worst/history-worst-390.png`, `worst/agenda-worst-390.png` (held up) |
| 4 | Broken | Accounts, phone widths | Account rows (390, 320) | same long handle | `main` is 646px wide in a 390px frame: the Disconnected row is wider than the screen, so the page scrolls sideways | Same fix as #1; also give the row `min-w-0` on its grid parent | `worst/accounts-worst-320.png` (audit: `main` 646>390, `documentWider` false only because of `overflow-x` on the shell) |
| 5 | Broken | Post again dialog (1440, zoom) | Recipient handles | Mastodon 70-character and Bluesky 63-character handles | Handles run past the dialog's right edge and are clipped ("…northwind-industri"); at zoom the `li` ends at x=1879 in a 1440 frame (audit: 12 elements past the edge) | The row's `Account` uses `truncate` on a `min-w-0` span, but its `li` is `flex flex-wrap` with no `max-w-full`/`min-w-0`. Add `min-w-0 max-w-full` to the `li` and let a labelled handle wrap (`wrap-anywhere`, no `truncate`) as DESIGN says a handle is never cut. `apps/web/src/components/PostAgain.tsx:97-98`, `apps/web/src/components/Account.tsx:96` | `worst/post-again-dialog-worst-1440.png` |
| 6 | Broken | Calendar week (1440), Mon 00:00 card | Mastodon handle under the logos | `@aleksandra.wisniewska-kowalczyk@social.northwind-industries-holdings.example` | The handle is one unbreakable word: it is 198px in a 155px card, runs under Tuesday's column and pushes the post text to 2 lines (audit: `calendar-column` 198>155) | The break opportunity after `@` only exists when the handle has a name before the `@` (`/^([^@]+@)(.+)$/` does not match a leading `@`). Add `[overflow-wrap:anywhere]` to the handle span. `apps/web/src/components/Account.tsx:120-122` | `worst/calendar-week-worst-1440.png` |
| 7 | Ugly | Accounts, groups | Member handles | same two long handles in a 200-character-named group | Handles are cut at the right edge of the card at 320 and 1440 (`ul[group-members]` 251>246 audit; 585>560 at 1440) with no ellipsis and no way to read them | `li` needs `max-w-full`; `Account` needs `wrap-anywhere`, or an ellipsis with the title already there. `apps/web/src/pages/Accounts.tsx:324` | `worst/accounts-worst-320.png`, `huge/accounts-huge-1440.png` |
| 8 | Ugly | Calendar month (1440) | State word on a card | any card in a cell about 150px wide | "Published" and "Scheduled" are cut to "Publis…" and "Sche…". DESIGN says the word is kept except on week cards under 170px | Month cards: drop the word below 170px like the week cards do (dot only, `Badge small`). `apps/web/src/pages/Calendar.tsx:630` (the badge row) | `worst/calendar-month-worst-1440.png` |
| 9 | Ugly | Settings, Developer | Webhook URL | 2,048-character path, and 1,900 `x` | The URL is a column about 110px wide beside the Send test and Delete buttons: 35 to 60 lines of text. The 28-character URLs wrap at about 28 per line in the same column. No way to collapse it | Show the first 60 characters in the row with the whole URL in `title` and in the delete dialog (which already wraps); or place the actions under the URL on narrow rows. `apps/web/src/components/Webhooks.tsx:26` and `:54` | `worst/settings-developer-worst-1440.png`, `huge/settings-developer-huge-1440.png` |
| 10 | Ugly | Agenda Drafts rail | Blank draft | body `""` | The row has an empty title line and no words; a whitespace-only draft shows "No text". Same state, two looks | Treat blank as `"No text"` in the same place the whitespace case does. `apps/web/src/pages/Agenda.tsx` (draft row near :298-331) | `worst/sidebar-expanded-worst-1440.png` (Drafts rail, 6th entry) |
| 11 | Ugly | History, empty | "Deliveries by account" | zero deliveries | The card shows its heading with nothing under it | Hide the aside when `perAccount()` is empty. `apps/web/src/pages/History.tsx:153-155` | `empty/history-empty-1440.png` |
| 12 | Ugly | Accounts, 320 | "Add an account" buttons | any Connect button at 320 | The network name is clipped ("Blu…", "Lin…", "M…") so the buttons do not say which network | Let the label wrap, or drop the word "Connect" at that width. `apps/web/src/pages/Accounts.tsx:574` (`ADD_ROW`) | `worst/accounts-worst-320.png` |
| 13 | Fragile | Command palette | Search for a URL in a post | `https://example.com` while 12 posts contain it | "No matches" although posts contain it (cause not traced: I did not read the palette's matching code) | Check what the palette indexes; if it is meant to search post text, a URL inside the body should match. `apps/web/src/components/CommandPalette.tsx:270` | `worst/palette-url-results-390.png` |
| 14 | Fragile | Delete dialog | Post name | any post | The dialog says "Delete this post?" with no words from the post, so with 8 similar drafts the person cannot tell which one | Put `excerpt(body, 60)` in the description. `apps/web/src/components/DeletePost.tsx:169-232` | `worst/delete-dialog-worst-1440.png` |
| 15 | Fragile | Handle, display name | any | no limit in the schema (`LIMITS` has none) | Every fix above relies on guessing a handle length; a Mastodon handle can legally reach 320 characters | Add a limit in the domain schema or test with 320 | n/a |

Audit-only items (not opened, flagged by the machine): at 1440 zoom the sidebar "Next scheduled post" card and the `+8no.display.name +9` span exceed their box by 17px and 18px on every page (`Sidebar.tsx`, the next-post card); the Drafts rail is 239px in a 224px box (`aside` 239>224). At 1440 the collapsed rail has `New post` 32>30 and the account button 42>32, which is the rail clipping its labels on purpose (DESIGN says the column clips them), so I did not count it.

## Part 2: decisions for the owner

1. Month cards at about 150px: drop the state word (dot only, as week cards do) or give month cells more room? I recommend dot only below 170px: one rule for both calendars.
2. A labelled handle in a row (Account.tsx:96 `truncate`): DESIGN says a handle is never cut, but `Account` truncates. Wrap everywhere (taller rows) or ellipsis plus `title`? I recommend wrapping in dialogs and cards, ellipsis only in the sidebar.
3. A 2,048-character webhook URL: show it in full (wraps to about 35 lines) or show a short form with the full URL in the delete dialog? I recommend a short form: the full URL is a secret-like value people rarely compare.
4. Handle and display-name limits: put a limit (I suggest 320 and 100) in the schema so the layouts have a bound, or leave it open?
5. The palette not matching a URL in a post: is post-text search meant to cover this? Needs your call on whether it is a bug.
6. Group member list at 34 accounts: the 12-group, 34-member case shows six members and "+N more" (fine), but the card has no way to see the rest short of Manage group. Keep.

## Part 3: what held up

- Pluralization: "1 account", "1 scheduled", "1 post in the next 14 days", "0 accounts" and "0 posts" all read correctly in the one and empty states (`one/accounts-one-1440.png`, `empty/accounts-empty-1440.png`).
- Agenda at 390 and 1440: the 330-character Instagram reason wraps in full, RTL (Arabic, Hebrew), Thai, Vietnamese stacked marks, CJK, emoji-first and ZWJ rows all render without clipping or wrong-side punctuation (`worst/agenda-worst-390.png`, `worst/sidebar-expanded-worst-1440.png`).
- Sidebar: the reconnect warning wraps a 38-character handle, the next-post card clamps to two lines, the account menu email ends in an ellipsis, the rail keeps every icon in place (`worst/sidebar-expanded-worst-1440.png`).
- Calendar with 64 posts on one day: week view stays usable with "+7 more from 06:15" stacks, a header count (113 this week), and no page overflow (`huge/calendar-week-huge-1440.png`). Month with 12 posts in a cell folds to "+2 more".
- Composer: 10 recipients show 6 chips and "+4"; a 24-part thread and a 1,000-character alt text lay out without overflow; the 100,000-character draft opens (`worst/compose-many-recipients-worst-1440.png`).
- Missing display name: `no.display.name` shows the handle only, never "null" or an empty line.
- Review page (public) with URL, Arabic and Thai text at 390: wraps (`overflow-wrap:anywhere`), no page errors.
- 25 API keys and 12 groups list cleanly; the 200-character key name and group name wrap and keep their menus in reach.
- No screen threw a page error in any state or width; `documentWider` was false on every shot.
- Escaping: `<script>alert(1)</script>`, `&amp;`, `**bold**` print literally.

## Not covered

- The soft-missed steps (listed in `notes-<state>.json`): the week "+N more" popover at phone widths (week is a list there), the Post again drag at phone widths (drag needs a pointer), and in the empty state every step that needs a row or draft. Each is a note, not a failure.
- Dark mode and RTL document direction: PostJr has neither.
- Mastodon posts of more than 500 characters: the default server limit refuses them, so the 100,000-character case is a recipient-less draft.

## Spec notes

The spec is the toggle: the project forbids dev-only switches in shipped code, so the worst data goes in through the API and the audit is a repeatable e2e run. Changes to the first draft of the spec: networks are applied before long posts (each network's own limit applies from then), the 100k body is a draft with no recipient, `many` leaves Instagram out (the shared photo is 3:1), `publishDue` waits only for posts due by NOW, every context has an 8s default timeout (an unreachable click had hung the run for 15 minutes), and delete opens from a draft's menu.

Say `fix all` or `fix 1, 3` and I will apply them.
