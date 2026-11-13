# Feature gaps: PostJr vs Buffer and Postiz (2026-11-13)

Research by a read-only assistant from public pages and this repo; spot-checked by the parent agent against the code (no thread field in api.ts, no web manifest, no webhooks, no analytics, single-owner workspaces, mail code present but needs MAIL_FROM and the sending credentials: all confirmed).

Correction to the report below: X is live-verified in production as of 2026-11-12 (app "PostJr", @jhomra21 connected, a post published and seen on x.com). Later the same day the owner set the launch networks (docs/product/launch-decisions.md): Bluesky, Mastodon, X and TikTok are live; Threads, Instagram and Facebook wait on Meta app review and show as "Coming soon".

## Summary

PostJr already covers more of a creator's scheduling needs than its own gap docs say. Its recurring-post, RSS-to-draft, client-review and customer-group code is in the repo, and the docs that call those missing are out of date. The real launch gaps were billing, network proof (only Bluesky and Mastodon were live-verified), password-reset email, deploy and ops, and team roles. Billing, network proof and password-reset email closed on 2026-11-13 (see the note under the gap table). Deploy and ops and team roles remain. Buffer and Postiz both have analytics, a mobile or team story, and webhooks or CSV import, which PostJr lacks. PostJr's sharper edge is its API safety: idempotent creates, a server-side check, a wait call, and real deletion from networks. I did not run the PostJr app. Its status comes from code, specs and docs.

## 1. Feature matrix

Source numbers are in the key below the table. Sources for PostJr are file or spec paths in this repo. "Unconfirmed" means I could not verify it from a public page. Buffer's `buffer.com/features` and `developers.buffer.com/guides/mcp.html` returned 404 today, so I used the pricing feature table and the prior evidence file instead.

| Feature | PostJr | Buffer (plan) | Postiz | Sources |
|---|---|---|---|---|
| **Publishing and scheduling** | | | | |
| Schedule for a set time, browser time zone, DST | Yes. `apps/web/src/compose/when.ts`, `e2e/specs/publish.spec.ts` | Yes, all plans | Yes | [1] [11] |
| Post now | Yes. Claim on the due path (`docs/implementation-plan.md`) | Unconfirmed | Yes | [11] [14] |
| Drafts | Yes. `components/DraftsRail.tsx`, drafts listed in Queue | Yes, all plans. Approval is Team only | Yes (`draft` status) | [1] [8] [13] |
| Queue or posting time slots | No. Slots were out of scope in the plan | Yes, all plans | Yes (posting time slots) | [1] [14] |
| Recurring posts | Yes, since 2026-11-13. `GET /v1/series` and `repeat` on schedule: daily, weekly or monthly in an IANA zone, ending on a date or after a count (`apps/worker/src/series.ts`, `e2e/specs/recurring.spec.ts`). Live in production (https://app.postjr.com) since the 2026-11-13 deploys | Not on pricing page: unconfirmed | Yes, all plans | [11] [14] |
| RSS or feed to drafts | Yes, since 2026-11-13. `feeds` API for RSS and Atom. New items become drafts only, never published (`apps/worker/src/feeds.ts`, `feed-check.ts`, `e2e/specs/feeds.spec.ts`). Live in production since the 2026-11-13 deploys | Not listed: unconfirmed | Yes, all plans (AI rewrite optional) | [11] [14] |
| Threaded posts | No (no thread field in `packages/domain/src/api.ts`) | Yes. Free 1, paid unlimited (X, Bluesky, Threads, Mastodon) | Yes (X, Threads) | [1] [11] |
| First or follow-up comment | No | Yes, Essentials and Team (Instagram, Facebook, LinkedIn) | Yes, all plans (follow-up comments) | [1] [11] |
| Bulk scheduling | Partial. API `POST /v1/posts/bulk`, up to 20 posts per call. UI selection in Queue. No CSV | CSV upload, all plans (Free 10 per channel, paid 100). Text and single-image only | Unconfirmed (no CSV found) | [1] [4] [13] |
| Delete from networks | Yes for Bluesky, Mastodon, Threads, Instagram, X (`POST /v1/publications/:id/delete`, batch `/publications/delete`). TikTok: "mark as deleted" | Unconfirmed | Delete post yes. Whether it removes the network copy: unconfirmed | [13] |
| Auto-repost or auto-comment (plugs) | No | Unconfirmed | Yes, all plans | [11] |
| **Networks and post types** | | | | |
| Bluesky | Yes, live-verified in production (text, images, video). `packages/domain/src/networks.ts` | Yes, free plan | Yes | [1] [12] |
| Mastodon | Yes, live-verified in production | Yes | Yes | [1] [12] |
| Threads | Built against fake network. Coming soon until Meta approves the app (launch decision, 2026-11-13) | Yes | Yes | [1] [12] |
| Instagram | Built against fake network (feed, carousel, Reels). Coming soon until Meta approves the app (launch decision, 2026-11-13) | Yes. Personal profiles limited | Yes | [1] [11] |
| X | Live at launch (2026-11-13). Live-verified in production on 2026-11-12 | Yes, free and premium profiles | Yes | [1] [11] |
| TikTok | Live at launch (2026-11-13). Video only, private until TikTok audits the app | Yes | Yes | [1] [11] |
| Facebook, LinkedIn, YouTube, Pinterest, Reddit, others | No (`networks.ts` lists 7 entries, one is test-only) | Yes (about 12 brands, 17 profile types) | Yes (32 to 34 platforms, count differs by page) | [1] [13] [14] |
| Images | Yes. Up to 4 on Bluesky, Mastodon and X. Browser crop and compress | Yes | Yes | [2] [12] |
| Mixed image and video in one post | Unconfirmed | Yes (changelog) | Unconfirmed | [2] |
| Video | Yes. Browser trim and crop (Mediabunny). 80 MB verified on iPhone Safari (`docs/handoff.md`) | Yes | Yes (video clipping, AI video) | [2] [11] |
| Alt text | Yes. Auto-generated and editable (`apps/worker/src/describe.ts`). Publish blocking conflicts between docs (see section 4) | Yes, AI-generated (changelog) | Yes (alt text, per gaps doc) | [2] |
| **Composer and media** | | | | |
| Per-network text and counters | Yes. Per-network rules and counters, `check_post` | Unconfirmed | Yes (global vs per-channel) | [14] |
| Location stripped from images and video | Yes, in browser and Worker (`docs/handoff.md`) | Unconfirmed | Unconfirmed | n/a |
| Image editor (crop, rotate) | Yes (crop and compress) | Yes, new editor with alt text (changelog) | Yes (picture editor, all plans) | [2] [11] |
| Templates | No | Yes, all plans (custom templates, changelog) | Unconfirmed | [1] [2] |
| Stock and cloud sources (Unsplash, Drive, Dropbox, Canva) | No | Yes, all plans | Unconfirmed | [1] |
| Media library, browsable | Partial. Stored assets, no list endpoint in `api.ts` | Unconfirmed | Yes (media library) | [14] |
| Media from URL | Yes. `POST /v1/media/from-url` | Unconfirmed | Yes (upload from URL) | [13] |
| Link shortening | No | Yes, all plans | Yes (short-link preference, per gaps doc) | [1] |
| Hashtag manager, tags | No | Hashtags on Essentials and Team. 250 tags, all plans | Unconfirmed | [1] |
| **Calendar and queue** | | | | |
| Calendar view | Yes (`apps/web/src/pages/Calendar.tsx`). View types unconfirmed | Yes (visual calendar, all plans) | Yes (day, week, month, list) | [1] [14] |
| Agenda or list | Yes (`Agenda.tsx`) | Queue, all plans | Yes (list view) | [14] |
| Drag to reschedule | Yes (`e2e/specs/calendar.spec.ts:126`) | Unconfirmed | Yes | [14] |
| Duplicate post | Yes (`e2e/specs/duplicate.spec.ts`) | Yes | Yes | [1] [14] |
| Reminder notifications (post by hand on phone) | No | Yes, all plans (Instagram, TikTok, YouTube) | Unconfirmed | [1] |
| **Approval and collaboration** | | | | |
| Client or reviewer approval link | Yes. `/posts/:id/review-links`, public `/review/:token` with decision and comments (`apps/worker/src/review.ts`) | Approval workflows: Team only | Yes (sharing a post for approval). Plan level unconfirmed | [1] [8] [14] |
| Internal approval workflow and roles | No | Team only | Unconfirmed | [1] [8] |
| Team members and invites | No. One owner per workspace (`workspace_member` role is `owner` only) | Team: unlimited users. Free and Essentials: 1 | Team, Pro, Ultimate (not Standard) | [1] [11] |
| Client or customer groups | Yes. `apps/worker/src/groups.ts`, `/v1/groups` | Channel groups, Essentials and Team | Yes, all plans | [1] [11] |
| Notes or comments on drafts | Yes (canvas notes, `Note` schema) | Notes, all plans | Unconfirmed | [1] |
| **Analytics** | | | | |
| Post and channel analytics | No | Yes. 30-day history on free, full on Essentials and Team | Yes, all plans (platform and post analytics API) | [1] [14] |
| Reports export (CSV, PDF, markdown) | No | Essentials and Team | Unconfirmed | [1] |
| UTM parameters | No | Essentials and Team | Unconfirmed | [1] |
| **Inbox and engagement** | | | | |
| Comment inbox, replies | No | Yes, all plans, 10 channels. AI replies capped on free (5 per week) | Unconfirmed (only "post comments" documented) | [1] [2] [14] |
| Mentions tracking (X) | No | Yes (changelog) | Unconfirmed | [2] |
| **AI** | | | | |
| AI copy assistant | No | Yes, all plans | Yes, all plans (copilot) | [1] [11] |
| AI image or video generation | No | Unconfirmed | Yes, Team and up for images. Video on all plans | [11] |
| AI alt text | Yes. Workers AI, Gemma model (`describe.ts`) | Yes (changelog) | Yes (alt text, per gaps doc) | [2] |
| AI video clipping | No | Unconfirmed | Yes (minutes per plan) | [11] |
| AI agent chat in app | No | No (works through Claude and ChatGPT connectors) | Yes, all plans (Smart Agent) | [1] [11] |
| **Link-in-bio and start page** | | | | |
| Link-in-bio page | No | Buffer Start Page retiring: no new pages since Nov 4, 2026; migration tools by Nov 30, 2026; takedown from Feb 2, 2027 | Not in docs index: unconfirmed | [7] [14] |
| **Integrations, API, CLI and MCP** | | | | |
| REST API | Yes. `/v1`, OpenAPI at `/v1/openapi.json`, API keys with `jp_` prefix (README) | Yes. Keys 1, 3, 5 by plan. 150, 450, 1,500 requests per 15 min | Yes. Keys on all plans. 90 creates per hour, global | [1] [13] |
| MCP server | Yes. `/mcp`. README lists 18 tool names. Strategy doc says 32 (conflict, see section 4) | Yes, OAuth, 17 tools | Yes, hosted (OAuth, Bearer, key in URL), 23 tools in source | [10] [14] |
| CLI | Yes. `apps/cli` (`bun run cli`), JSON output | Yes. npm `@bufferapp/cli`, `--dry-run` validates locally only | Yes. npm `postiz` | [5] [15] |
| Zapier, Make, n8n, IFTTT | No | Yes, all plans | Yes (n8n node, Make) | [1] [12] |
| Outbound webhooks | No. Only an in-call wait | Unconfirmed | Yes, all plans | [11] |
| Idempotent create | Yes. Client id and `mutation_key`, replay check in `e2e/specs/parity.spec.ts` | No idempotency key on MCP `create_post`. GraphQL key unconfirmed (CLI skill docs mention "idempotency" but not as a key) | None found (MCP create marked non-idempotent) | [5] [10] |
| Server-side dry run | Yes. `check_post` returns each network's text, length and problems | Partial. CLI dry run is local only. MCP `saveToDraft` | Validates on schedule (errors return, nothing saved). Drafts | [5] [10] [13] |
| Wait for publish results | Yes. `POST /v1/publications/wait`, up to 25 s | No wait tool. Poll `get_post` | No wait tool. Poll | [10] |
| Third-party app OAuth | Partial. MCP OAuth with workspace consent. No app platform | Yes, app clients | Yes (OAuth2 for apps) | [1] [10] [13] |
| **Mobile apps** | | | | |
| Native iOS and Android app | No | Yes (App Store and Google Play). Drafts on mobile | Unconfirmed (none found) | [6] |
| Mobile web | Yes. Phone layouts, iPhone Safari verified | Yes | Yes | [6] |
| Push notifications | No | Yes, with settings on web (changelog) | Unconfirmed | [2] |
| Installable web app (manifest) | No (no manifest in `apps/web`) | Unconfirmed | Unconfirmed | n/a |
| **Billing and plans** | | | | |
| Paid plans and checkout | Yes, since 2026-11-13: one plan, $29 a month for up to 6 accounts per workspace, 7-day trial, Stripe Checkout and customer portal. Off until `STRIPE_SECRET_KEY` is set (`docs/billing.md`) | Free (3 channels, 10 scheduled per channel). Essentials $5 per channel per month. Team $10 per channel per month. Annual 20% off. 14-day trial. Nonprofits 50% off | Standard $29 (5 channels), Team $39 (10), Pro $49 (30), Ultimate $99 (100). Annual $23, $31, $39, $79. 7-day trial. One-month refund within 120 days | [1] [11] |
| Usage limits in code | Partial. Feeds 20 per workspace, bulk 20 per call, bulk delete 100, 6 connected accounts per workspace on the plan (`docs/billing.md`) | Scheduled posts per channel, API rate limits | Channels, AI quotas, clipping minutes per plan | [1] [11] |
| **Onboarding** | | | | |
| Open sign-up | Yes. Email and password, passkeys, GitHub, Google (README) | Yes, free plan | Yes, 7-day trial | [1] [11] |
| First-run guidance | Yes (`apps/web/src/components/FirstRun.tsx`) | Unconfirmed | Yes (quickstart in docs) | [14] |
| **Import and export** | | | | |
| Import posts (CSV) | No. OPML import not built | Yes (CSV) | Unconfirmed | [4] |
| Export user data | No user export. Operator backup script only (`bun run backup`) | Reports export on Essentials and Team | Unconfirmed | [1] |
| Account deletion | Yes, with network-deletion warning (`e2e/specs/account-deletion.spec.ts`) | Unconfirmed | Unconfirmed | n/a |
| **Notifications** | | | | |
| Email | Auth mail only: password reset and verification, sent through Gmail SMTP since 2026-11-13 (`apps/worker/src/mail.ts`). Off until `MAIL_FROM`, `SMTP_USER` and `SMTP_PASSWORD` are set. No failure or digest emails | Unconfirmed | Yes (email notifications self-host doc, notifications API) | [14] |
| In-app live updates | Yes. Live queue over WebSocket (`apps/worker/src/events.ts`) | Yes | Yes (notifications list API) | [14] |
| Reconnect banner | Yes (`docs/implementation-plan.md` 9.2) | Unconfirmed | Unconfirmed | n/a |
| **Security and compliance** | | | | |
| Two-factor auth | Passkeys only. No TOTP or SMS (none found in code) | Yes (email or authenticator app) | Unconfirmed | [1] |
| SSO or OIDC | No | Unconfirmed | Self-host OIDC configuration page exists. Content not read (sign-in wall) | [14] [17] |
| Token encryption | Yes. AES-256-GCM, bound to workspace, channel and field (`apps/worker/src/crypto.ts`) | Unconfirmed | Unconfirmed. Postiz says it "does not collect, store, or proxy" tokens (its own claim, not checked) | [12] |
| Password handling | Browser-derived key (PBKDF2), server stores keyed HMAC (`docs/implementation-plan.md`) | Unconfirmed | Unconfirmed | n/a |
| Privacy, terms, deletion pages | Yes (`apps/web/src/pages/Legal.tsx`) | Yes (privacy and legal pages) | Yes (terms, refund policy) | [11] |
| GDPR statement, SOC 2 | No DPA or SOC 2 claim in repo | GDPR statement on legal page. SOC 2 unconfirmed | Unconfirmed | n/a |

**Source key**
1. https://buffer.com/pricing (fetched 2026-11-13)
2. https://buffer.com/changelog (fetched; latest entries Nov 2026)
3. https://support.buffer.com (help center index, fetched)
4. https://support.buffer.com/article/926-how-to-upload-posts-in-bulk-to-buffer (fetched; updated 2026-07-25)
5. https://developers.buffer.com/guides/cli.html (fetched)
6. https://buffer.com/mobile (fetched)
7. https://buffer.com/start-page (fetched; dated Nov 4, 2026)
8. https://support.buffer.com/article/665-managing-and-approving-draft-posts (search snippet only)
9. Buffer MCP tool list and idempotency notes: `docs/marketing/evidence-2026-11-12.md` (prior research; not re-fetched)
10. Competitor MCP and API comparison: `docs/marketing/evidence-2026-11-12.md` (prior research; Postiz rows partly re-checked)
11. https://postiz.com/pricing (fetched)
12. https://github.com/gitroomhq/postiz-app (fetched; AGPL-3.0, 41.5k stars, latest release v2.25.3)
13. https://docs.postiz.com/public-api/introduction (fetched)
14. https://docs.postiz.com/llms.txt (fetched; site map of Postiz docs, used to confirm page existence)
15. https://docs.postiz.com/cli/introduction (fetched)
16. Postiz analytics and webhook behavior: pages listed in [14]; contents not read individually
17. https://docs.postiz.com/configuration/oauth (sign-in wall, not read)

Pages I could not read: `buffer.com/features` (404), `developers.buffer.com/guides/mcp.html` (404), `docs.postiz.com/configuration/oauth` (sign-in).

## 2. Ranked launch gaps

| # | Gap | Why it matters | Smallest version that closes it | Size | Depends on |
|---|---|---|---|---|---|
| 1 | **Closed 2026-11-13.** No billing or plan limits | Nothing to charge with. Open sign-up with no caps means X credits, Workers AI and storage costs have no ceiling | One Solo plan through Stripe Checkout. A per-workspace entitlement row checked on channel connect and on schedule. A grace period so scheduled posts are never dropped (`docs/product-and-business.md`) | M to L | Stripe account, tax setup, price decision, downgrade policy |
| 2 | **Closed 2026-11-13.** Only Bluesky and Mastodon are proven live | The public promise names Instagram, Threads, X and TikTok. Creators will try those first | Launch with Bluesky and Mastodon marked live. Show the others as "coming" or owner-only until each live check passes | S to launch. M to L per network | Meta app review, TikTok audit (private only until then), X credits, owner-run live checks |
| 3 | **Closed 2026-11-13.** No password-reset or verification mail | A public account that loses its password has no way back. Support load and lockouts follow | Buy a domain, add its address as a Gmail send-as alias, set `MAIL_FROM`, `SMTP_USER` and `SMTP_PASSWORD`. The code already exists | S | Domain purchase, Gmail app password, owner decision on sender |
| 4 | Deploys only from the owner's machine | A public launch needs a second operator and a backup that runs without one person. Alchemy state is on one Windows machine | Follow the `ALCHEMY_STATE=cloudflare` steps in `docs/handoff.md` | S to M | Cloudflare API token scoped to the account, owner runs the first deploy |
| 5 | No team invites or roles | The target is "creators and small teams." Buffer and Postiz sell team tiers on this | Invite a member as editor into an existing workspace. Enforce the role on every write path. No seat billing yet | L | Role policy, billing tiers (gap 1) |
| 6 | No post performance | Creators judge a scheduler on "did it work." Both competitors have analytics | Show likes and replies per publication for Bluesky and Mastodon on History, using their public counts. Add others later | M for two networks | None beyond existing provider access (no app review for these two) |
| 7 | No installable or native app | Buffer ships iOS and Android apps and phone reminders. Phone users expect a home-screen icon | Add a web app manifest and icons (S). Push and native later (L) | S (PWA), L (native or push) | None for PWA |
| 8 | No data export or CSV import | The privacy page promises deletion but no export. Creators bring calendars from Buffer or Postiz as CSV | JSON export of a workspace's posts and publications (S). CSV import into `POST /v1/posts/bulk` with a preview step (M) | S and M | Legal review of any portability promise |
| 9 | No outbound webhooks | Automation tools (Zapier, Make, n8n) and agents expect push events. Postiz sells webhooks on every plan | One signed POST per publication state change, sent from the queue consumer with retries. Block private destinations | M | Signing key, destination safety rules |
| 10 | **Closed 2026-11-13.** Docs disagree with the code on what exists | Wrong "missing" claims lead to wrong comparisons and listings | Audit and confirm whether recurring, RSS feeds and client review are deployed. Update `docs/research/postiz-gaps-and-bugs.md` and the strategy claims | S | Owner check of production |

**Closed on 2026-11-13: rows 1, 2, 3 and 10.**
- Row 1 (billing): one plan, $29 a month for up to 6 accounts per workspace, with a 7-day trial, an entitlement check on connect and on schedule, and Stripe Checkout and the customer portal (`docs/billing.md`, `apps/worker/src/billing.ts`, `e2e/specs/billing.spec.ts`). It is off until `STRIPE_SECRET_KEY` is set on the deployment.
- Row 2 (networks): the owner made Bluesky, Mastodon, X and TikTok the live launch networks, and Threads, Instagram and Facebook "Coming soon" (`docs/product/launch-decisions.md`). X was live-verified in production on 2026-11-12 (see the note at the top of this file).
- Row 3 (mail): password reset and verification mail go through Gmail SMTP (`apps/worker/src/mail.ts`, `e2e/specs/smtp.spec.ts`). They are off until the domain address, `MAIL_FROM`, `SMTP_USER` and `SMTP_PASSWORD` are set on the deployment.
- Row 10 (docs): the claims about recurring posts, RSS feeds and client review were corrected in `docs/research/postiz-gaps-and-bugs.md`, `docs/product-and-business.md` and `docs/handoff.md` on 2026-11-13.

Lower priority, not for launch: comment inbox (L), first comment (M), link-in-bio (Buffer is retiring its own, so this is not a race to join), stock and cloud media sources (M each), TOTP two-factor (M, passkeys already cover much of this).

## 3. Things PostJr has that neither competitor has

Each of these is supported by PostJr code or specs. "Neither" is based on public pages I could read, so each competitor claim below is a claim to re-check, not a settled fact.

1. **Idempotent creates across REST, MCP and CLI.** A replayed create with the same client id cannot post twice (`e2e/specs/parity.spec.ts`, migration 0008). Buffer's MCP `create_post` has no idempotency key. Postiz's create is marked non-idempotent. Buffer's CLI docs mention idempotency in its agent skill, so I could not rule out a GraphQL key (unconfirmed).
2. **Server-side check before saving.** `check_post` returns each network's final text, length and problems without saving. Buffer's CLI dry run is local only. Postiz validates only when scheduling.
3. **One call that waits for results.** `POST /v1/publications/wait` returns links or errors within 25 s. Neither Buffer nor Postiz has a wait tool. Post Bridge has a results endpoint.
4. **Unconfirmed posts are never retried blindly.** A publish whose result is lost is marked unconfirmed, reconciled, then resolved by the owner (`docs/implementation-plan.md`, plan 2.7). Competitor retry behavior was not verified here.
5. **Real deletion from the networks, in batches, with a result per network.** `POST /v1/publications/delete` and `/v1/posts/delete` with `fromNetworks`. Whether Buffer or Postiz removes the network copy was not confirmed (PostJr's own notes say Postiz only hides posts; I did not verify that).
6. **One Cloudflare deployment.** One Worker, D1, R2 and Queues, declared in one Alchemy file. Postiz self-hosts with Postgres and Temporal per its README. Buffer is closed SaaS.
7. **Browser-side media preparation with location removed.** Images and video are cropped and compressed in the browser, and the server strips location again. Neither competitor's behavior is confirmed here.
8. **Password derived in the browser.** The raw password never reaches the server (`packages/domain/src/password.ts`). Competitor practice unconfirmed.
9. **A measured agent cost.** Five common agent jobs take 10 calls and about 3,100 tokens. The benchmark is PostJr only (`docs/marketing/evidence-2026-11-12.md`), so it cannot yet be used as a comparison.

## 4. Open questions for the owner

1. **Price.** The strategy says price at parity with Postiz ($29 for 5 accounts). Buffer's free tier (3 channels) and Postiz's 7-day trial set the bar. Do you want a free tier, a trial, or neither at launch? Answered 2026-11-13: paid only, one plan at $29, with a 7-day trial (`docs/product/launch-decisions.md`).
2. **License.** AGPL-3.0 (the current default) protects the managed tier. Apache-2.0 or MIT gives more adoption. This decides whether the repo goes public, which changes the directory and self-host channels in `docs/marketing/strategy.md`.
3. **Networks at launch.** Only Bluesky and Mastodon are proven live. Do you launch with those two, or wait for Meta, TikTok and X approvals? Answered 2026-11-13: Bluesky, Mastodon, X and TikTok are live at launch, and Threads, Instagram and Facebook show as "Coming soon" (`docs/product/launch-decisions.md`).
4. **Mail domain.** Password reset and sign-up verification need a domain and a Gmail account that sends as it (decided: postjr.com, Gmail SMTP). Which domain, and do you accept the roughly $11 per year cost? Answered 2026-11-13: postjr.com, with mail sent through Gmail SMTP (`docs/product/launch-decisions.md`).
5. **Team features at launch.** Creators only at launch, or invites and roles first?
6. **Shipped status.** Answered 2026-11-13: recurring posts, RSS feeds and client review links are live in production. Each deploy ships the whole Worker, and production has run this code since the 2026-11-13 deploys.
7. **MCP tool count.** `README.md` names 18 tools. `docs/marketing/strategy.md` says 32. Which is right, and which number goes in public copy?
8. **Alt text at publish.** `docs/handoff.md` says alt text is optional for API and MCP clients. `docs/research/postiz-gaps-and-bugs.md` says publish is blocked without it (`apps/worker/src/posts.ts:136-151`). One of these is out of date.
9. **Data export.** Do you want a user export before launch? It affects the privacy page and gap 8.
10. **Competitor claims.** Before any public comparison, someone should test each claim (idempotency, network deletion, dry run) with a real Buffer and Postiz account. Public docs alone are not enough.

## Stale or conflicting docs I found

- `docs/research/postiz-gaps-and-bugs.md` (2026-11-10) says PostJr has no client review, recurring posts or RSS. The code has all three. Its own correction section also says recurring posts do not exist. Corrected on 2026-11-13: the rows and the build-next list in that file now say all three exist.
- `docs/implementation-plan.md` lists calendar view and queue slots as out of scope. `apps/web/src/pages/Calendar.tsx` exists.
- `docs/marketing/evidence-2026-11-12.md` says Postiz has 23 MCP tools in source. I did not re-check the source count.
- Postiz's network count varies: 32 in its API docs, 34 in its docs index, "30+" on its homepage.
- Buffer's pricing FAQ says prices were last updated in November 2025. Its Start Page is being retired, so anything about Start Page is out of date.

