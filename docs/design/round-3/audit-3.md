# Round 3 UI audit, part 3: shell, accounts, settings, consent, overlays, failure modes

Scope: sign-in, first run, shell, command palette, Accounts (list, board, groups, sheet, disconnect), Settings, agent consent, legal, 404, toasts and dialogs, offline and slow network, zoom, reduced motion. Overlay exit animations are being fixed elsewhere and are not reported.

**How it was run.** A throwaway Playwright spec (`zz-audit-3`, deleted afterwards) ran against the E2E instance (`E2E_PORT_SHIFT=300`), with 12 fake accounts, long handles (`@bartholomew.fitzgerald@very.long.instance.social`), a 78-character group name, RTL and emoji post text, aborted routes for offline and delayed routes for slow. Viewports 1440x900, 1280, 1024, 390x844, 360x740, and 720x450 at DPR 2 as a zoom stand-in. Captures, DOM facts (`scrollWidth`, overflowing elements, animations) and run logs are in `e2e/results/ui-audit-3/` (`NN-name.png` plus `.json`). Not reproducible here and not claimed: Safari autozoom, safe-area cutouts, sticky hover, real browser zoom, the toast stack (the audit's toast-stack test failed because toasts expired before the count; no toast finding is made from it).

Checked and fine: sign-in wrong-password alert (01), password mismatch keeps fields (25), expired reset link copy (03), legal pages on a phone (04), collapsed rail keeps accessible names (17), failed rename restores the old name with an alert (41), failed passkey delete shows an alert (40), long passkey name wraps (39), board scroll container is keyboard reachable (14), palette scrolls long results (19), Escape closes dialogs and returns focus (32).

## 1. Findings

Severity: broken (content unreadable or action unreachable, wrong data), ugly (readable but visibly wrong, or unsafe), rough (polish, copy, missing planned behaviour). Screenshot paths are under `e2e/results/ui-audit-3/`.

| ID | Surface | Viewport | Sev | Steps | Happens vs expected | Screenshot | Cause | Fix |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 3-01 | Accounts list, account card | 390, 360 | broken | Open `/accounts` with a Mastodon-shaped long handle | Handle has no break point; it overflows the card and runs under the ••• button; document `scrollWidth` 492 at 390. Expected: wraps inside the card | `56-account-long-geometry.png`, `09-accounts-390.png` | `apps/web/src/pages/Accounts.tsx:68-70` (`<p>` with name and handle, no `break-words`; the `min-w-0` column cannot shrink an unbreakable string) | `break-words` (`overflow-wrap:anywhere`) on both `<p>`s |
| 3-02 | Settings, API keys | 360 | broken | Create keys named like real ones ("Quarterly reporting agent, production"), open at 360 | Row does not wrap: "never used" ends at x=442 and **Revoke at x=533** on a 360 screen; page scrolls sideways, Revoke is off screen | `22-settings-key-list-phone.png`, `24-revoke-key-failure.png` | `Settings.tsx:250-254` (`<li class="flex items-center">`, no `flex-wrap`, name has no `min-w-0 break-words`; the passkey list at `:80` does it right) | `flex-wrap`, `min-w-0 break-words` on name, `shrink-0` on Revoke |
| 3-03 | Disconnect dialog | 360 | broken | More actions, Disconnect on an account with 4 long-text copies | Title (account handle), description and copy rows overflow the dialog; Keep and Disconnect buttons end at x=481 on a 360 screen. The copy list is the one place that names what will be cancelled, and it is clipped | `31-disconnect-long-phone.png` | `ui/dialog.tsx:156` title has no `break-words`; `Accounts.tsx:127-129` row `flex gap-2` with `truncate` span lacking `min-w-0`; `dialog.tsx:131` panel has `overflow-y-auto` but the children set the width | `break-words` on DialogTitle and DialogDescription, `min-w-0` on the truncating span, `overflow-x-hidden` on the panel |
| 3-04 | Accounts, Settings, Agenda | all (1440 shown) | broken | Make the data requests fail (offline, 5xx) | Page body is empty: no error, no Retry. Sidebar shows its pulse skeleton forever (an infinite 2000 ms animation is still running in the DOM). Shell and page header never appear | `30-offline-accounts.png`, `30-offline-settings.png`, `30-offline-agenda.png` | `apps/web/src/App.tsx:74` `Loading` has a fallback only; no `ErrorBoundary` anywhere (grep); a rejected resource neither renders nor retries | Wrap `main` children in an `ErrorBoundary` with "Could not load. Retry" and reset; stop the skeleton on error |
| 3-05 | Signed-in unknown route | 720x450 (any) | broken | Visit `/does-not-exist` signed in | Shell plus an empty `<main>`; no 404 text, no link back. The accessibility tree is `main` with nothing in it | `47-authenticated-404.png` | `router.ts:23-37` has no catch-all route | Add `{ path: "*", component: NotFound }` with a link to Agenda |
| 3-06 | Agent consent, offline | 1440 | broken | Open a valid consent URL, go offline | Page shows only "Loading…" and stays that way; an expired request shows a clear alert (36) so the user cannot tell offline from stuck. No Deny is reachable | `37-consent-offline.png` vs `36-consent-expired.png` | `AgentConsent.tsx:12-18` fetch rejection rejects the memo, `App.tsx:97` only has a Loading fallback; `:42` shows the "expired" alert only for `!response.ok` | Catch network errors to a distinct "Could not reach J-Post. Retry." with a Retry and a Deny-free exit |
| 3-07 | Group members popover | 390 | broken | 12 accounts, tap Edit members on the first group | Popover is 417 px tall, bottom at y=896.8 on an 844 screen, `maxHeight: none`, `scrollTop` stays 0 and `scrollHeight`=`clientHeight`; the last rows are below the screen and cannot be scrolled to | `42-members-crowded.png`, `57-members-last-focus.png` | `ui/popover.tsx:82` has `overflow-y-auto` but no `max-height` | `max-h-[min(24rem,calc(100dvh-1rem))]` on the popover |
| 3-08 | Settings, Create key | 1440 | ugly | Double-click Create key while the request is held | Two keys are created and persisted; the button stays enabled and shows no pending state | `26-create-key-pending.png`, `27-create-key-duplicates.png` | `Settings.tsx:219-237` has no busy signal (compare `Passkeys` `:19`, `PasswordChange` `:125`) | `busy` signal: disable the button, show "Creating…" |
| 3-09 | Settings, Revoke key | 360 | ugly | Click Revoke on a key, fail the request | Revoke fires at once with no confirmation, no pending state, and a failure is swallowed (no alert, key stays listed) | `24-revoke-key-failure.png` | `Settings.tsx:254` `void api.revokeKey(k.id)` has no `catch` | Await with `catch` into the existing `error()`; disable while pending; confirm in an AlertDialog like Disconnect |
| 3-10 | Settings, new key | 1440 | ugly | Create a key | The secret is printed inline in the page with no Copy button; the user must select a 40-character string by hand, and it stays there for the page's life. The round-2 plan asked for a Dialog with Copy | `23-created-key-no-copy.png` | `Settings.tsx:238-245` | Show it once in a Dialog with a Copy button; clear on close |
| 3-11 | Groups, Delete | 390 | ugly | Click Delete on a group holding accounts | Group disappears immediately; no confirmation, no Undo. Disconnect has a dialog; this does not, and "Offered when composing" targets go with it | `43-group-deleted-no-confirmation.png` | `Accounts.tsx:198` | AlertDialog naming the members, or a toast with Undo |
| 3-12 | Group card title | 390 | ugly | Clear the title, tab out | Field stays blank on screen (the save is skipped), reload restores the old name. Looks saved, is not | `11-empty-group-rename.png`, `12-group-rename-reload.png` | `Accounts.tsx:192-196` ignores an empty value but does not reset it | On empty, `e.currentTarget.value = g().name` |
| 3-13 | Group card, board column | 390, 1440 | ugly | Long group name and long handles | Title and member handles are cut ("Aleksandra Wiśniewska-Ko", handles end in "inst…") with no title attribute or other way to read them; on the board both headings and both lines of every card truncate | `12-group-rename-reload.png`, `13-board-desktop.png`, `15-board-phone.png` | `Accounts.tsx:187-197` (input, no `title`), `:204` `truncate`; `AccountsBoard.tsx:14-15,26` | Add `title`, or let the member list wrap and clamp to 2 lines |
| 3-14 | Sidebar reconnect notice | 1440 | ugly | Two accounts need reconnecting, one with the long handle | The bold handle runs past the notice text column; notice is wider than the sidebar's content | `16-shell-many-reconnect.png` | `Sidebar.tsx:121-126` `<strong>{c.handle}</strong>` with no wrap | `break-words` on the notice; list at most two handles then "and N more" |
| 3-15 | Settings header, account card | 360 | ugly | Sign in with a long email | Email runs beyond the title row and the Account card | `28-settings-identity-phone.png` | `PageHeader.tsx:13` and `Settings.tsx:199` (`<p>` unwrapped) | `break-words` |
| 3-16 | Sign-in, Add account (Bluesky), Disconnect | 390, 360 | ugly | Go offline and try | Raw browser text "Failed to fetch" as the error: sign-in (46), Bluesky connect (50), group menu error on the account card (33) | `46-signin-offline-no-webauthn.png`, `50-bluesky-offline.png`, `33-disconnect-failure.png` | `SignIn.tsx:91`, `form.ts` `useAction`, `Accounts.tsx:79` all render `err.message` | One `friendlyError(err)` that maps `TypeError`/fetch failures to "Can't reach J-Post. Check your connection." |
| 3-17 | Accounts card menu | 360 | rough | Disconnect fails | The ••• menu stays open over the card after the dialog closes, covering the error line context | `33-disconnect-failure.png` | `Accounts.tsx:85-141` the Disconnect `DialogClose` closes the dialog only; `closeMenu` is used for Check and Reconnect (`:95,107`) but not here | Call `closeMenu` in the Disconnect handler |
| 3-18 | Sign-in | 1440 | rough | Browser without WebAuthn (or offline) | "Sign in with a passkey" is still offered and fails | `46-signin-offline-no-webauthn.png` | `SignIn.tsx:160` no `PublicKeyCredential` check (audit.md asked to hide it) | `<Show when={"PublicKeyCredential" in window}>` |
| 3-19 | Sign-in, short password | 390 | rough | Fail a login, then type 3 characters and press Enter | The browser's native `minlength` bubble blocks the submit, the old server error stays on screen as if current | `02-signin-short-password.png` | `SignIn.tsx:145` `minlength` with the error cleared only inside `submit` (`:62`) | Clear `error()` on input, or drop `minlength` on sign-in mode (keep it for sign-up and reset) |
| 3-20 | Command palette | 390 | rough | Type "Create API key" | "No matches". The plan lists Create API key under Actions; Settings is the only way | `20-palette-create-key-missing.png` | `CommandPalette.tsx:103-147` commands list | Add an Actions entry that goes to `/settings#api-keys` |
| 3-21 | Data deletion page | 390 | rough | Read `/data-deletion` | Tells the user to go to "Channels"; the app calls them Accounts | `04-public-data-deletion.png` | `pages/Legal.tsx:58` | Replace with "Accounts" |
| 3-22 | Slow loads | 1440 | rough | Delay data 3 s | Sidebar lists and page body show a bare "Loading…" line, no skeleton, layout jumps when content lands | `44-slow-accounts.png`, `44-slow-settings.png` | `App.tsx:74,93,97` plain text fallbacks; a `Skeleton` exists in `ui/skeleton.tsx` | Page-shaped skeleton rows (see motion M-6) |

Counts: 7 broken, 8 ugly, 7 rough (22).

## 2. Motion

Tokens in `styles.css`: `--ease-out` `cubic-bezier(.23,1,.32,1)`, `--ease-in-out` `cubic-bezier(.77,0,.175,1)`, `--ease-drawer` `cubic-bezier(.32,.72,0,1)`. Overlay exits are out of scope.

### Existing motion, improve-animations categories and the remove-animations gate

| # | Where | Category | Observation | Gate verdict | Change |
| --- | --- | --- | --- | --- | --- |
| M-1 | `button.tsx:6` press | Easing and tokens | `duration-100 ease-out` uses Tailwind's built-in `ease-out`, not `--ease-out`; `transition-[background-color,color,scale]` is correct | Keep (feedback, tens per day) | Use `ease-[var(--ease-out)]`, keep 100 ms and `active:scale-[.97]`; reduced motion already gated (`motion-reduce:*`) |
| M-2 | `styles.css:293-300` reduced motion for dialog, sheet, tooltip | Accessibility | `transition-duration: 0s` removes the fade as well as the movement; verified in `38-reduced-motion-sheet.png` (no running animations). The guidance is fewer and gentler, not zero | Keep the motion, fix the fallback | Under reduce: `transform/translate/scale` none, `opacity 120ms var(--ease-out)` kept |
| M-3 | Add-account sheet via keyboard (`06-add-account-keyboard.json`: 250 ms `cubic-bezier(.32,.72,0,1)`, translate 100% to none) | Purpose and frequency | Occasional, mouse or Enter on a button, same edge in and out | Keep. The shortcut `A` from the plan does not exist; if added, the sheet becomes keyboard-initiated and should open without the slide | None now |
| M-4 | Skeleton pulse (`ui/skeleton.tsx`, `animate-pulse`, infinite 2 s) | Purpose, Performance | Runs forever on a failed load (3-04); opacity only, `motion-reduce:animate-none` present | Keep for loading, delete when settled | Remove with the `ErrorBoundary` fix, no CSS change |
| M-5 | Departure toast (`styles.css:239-253`): rise 300 ms `--ease-out`, exit 200 ms `--ease-in-out`, ferry 14 px 600 ms after 400 ms, marks 200 ms stepped 60 ms; reduced motion fades 200 ms and drops the sail | Cohesion, Interruptibility | Rare tier, same edge in and out, the stepped marks are 3 or fewer. Keyframes, but toasts are not retargeted (key updates in place at `toast.tsx:57`), so OK. Not observed live in this run | Keep | None |
| M-6 | Sidebar width, command palette, nav | Frequency | No transition, correct | Keep still | None |

### Additions (find-animation-opportunities), each through the four-part gate

| # | Location | Today | Purpose | Frequency | Motion (exact) | Reduced motion |
| --- | --- | --- | --- | --- | --- | --- |
| A-1 | Error and Retry states from 3-04, 3-06 | New state appears instantly | Preventing a jarring change | Rare (failure) | `opacity 0 to 1`, `translateY(4px) to 0`, 180 ms `var(--ease-out)`, via `@starting-style` | opacity only, 120 ms |
| A-2 | Settings new key block (`Settings.tsx:240`) | Pops in | State indication | Occasional (key creation) | `opacity 0 to 1`, 180 ms `var(--ease-out)`; becomes a Dialog (3-10), which already animates | n/a |
| A-3 | Page content landing after a skeleton (3-22) | Teleports | Preventing a jarring change | Tens a day | `opacity 0 to 1` only, 150 ms `var(--ease-out)`, no movement | none |
| A-4 | First-run step tick (`FirstRun.tsx`) | Instant swap (previous audit) | State indication | Rare, first-time | `scale(.92) to 1` plus opacity, 280 ms `var(--ease-out)` | opacity 120 ms |
| A-5 | Group card removal (3-11, after confirm) | Disappears | Preventing a jarring change | Rare | Row `opacity 1 to 0` 150 ms then siblings move up; or use Undo toast and skip motion | opacity only |

### Rejected

- Command palette open/close and result list: keyboard, 100+ per day.
- Sidebar collapse and rail tooltips (first has no transition; tooltips already 150 ms): frequent, layout.
- Stagger on account rows or board columns: functional list, seen tens of times a day.
- Board card hover lift: tens of times a day on data users act on; no purpose.
- Add-account network grid entrance: one entrance per container, the sheet carries it (choreograph rule 1).
- Shake on failed sign-in: error text with `role="alert"` is the feedback; shake adds noise at no frequency tier that earns it.

## 3. Top 10 to fix, in order

1. **3-04** Failed loads leave a blank page with an endless skeleton; add an `ErrorBoundary` with Retry.
2. **3-02** API key rows push Revoke off screen at 360.
3. **3-01** Long handle overflows and sits under the ••• button on every account card.
4. **3-03** Disconnect dialog clips the copies it will cancel and its buttons.
5. **3-07** Members popover is taller than the screen with no scroll.
6. **3-05** Signed-in unknown route is a blank page; add a 404.
7. **3-09** and **3-08** Revoke has no confirm or error, Create key duplicates on double-click.
8. **3-10** Key shown inline with no Copy; move to a Dialog with Copy.
9. **3-06** Consent offline is stuck on "Loading…"; show a reachable error.
10. **3-11** and **3-12** Group Delete has no confirm, blank rename looks saved.

Done

## Parent verification (2026-11-10)

Checked against the PNGs and code at `cf67981`: 3-01 (`56-account-long-geometry.png`: handle runs under •••), 3-02 (`22-settings-key-list-phone.png`: Revoke cut at the right edge, the first key's Revoke off screen; `Settings.tsx:250` no wrap), 3-03 (`31-disconnect-long-phone.png`: title, copies and buttons clipped), 3-04 (`30-offline-accounts.png`: the page body stays on "Loading…" rather than blank; no `ErrorBoundary`/`Errored` anywhere in `apps/web/src`), 3-05 (`47-authenticated-404.png`; `router.ts:23-37` has no catch-all), 3-07 (`42-members-crowded.png`: popover runs past the screen bottom), 3-08 and 3-09 (`Settings.tsx:219-237` no busy state, `:254` `void api.revokeKey` with no catch), 3-10 (`:238-245` inline key, no Copy), 3-11 (`Accounts.tsx:198` deletes at once), 3-12 (`:192-196` skips an empty name without resetting the field). All confirmed.
