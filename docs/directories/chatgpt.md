# ChatGPT plugin directory submission

Everything the owner needs to submit PostJr to OpenAI's plugin directory (shared by ChatGPT and Codex), checked against OpenAI's docs on 2026-11-15. Submitted on 2026-11-15 (OpenAI's receipt: case C-k6xRdiUPHl9y). On 2026-11-27 platform.openai.com/plugins showed version 0.1.3 "In review", estimated completion Nov 29, not published. OpenAI approved it on 2026-11-30 ("ChatGPT Plugin Submission Approved", plugin asdk_app_6afa38bd175c8191a62e09581cf534df), and it was published on 2026-12-01: "Listed publicly" at <https://chatgpt.com/plugins/plugin_asdk_app_6afa38bd175c8191a62e09581cf534df>. The portal's daily MCP scan still says "Needs attention": its sign-in had expired, Reconnect signed it in again, and the rescan then ended with "The review service could not complete the scan ... this is not a finding against your tools." Rescan again later. On 2026-12-02 OpenAI emailed "Reconnect your plugin PostJr for daily MCP scans": the scanner's client (registered 2026-11-15, before the 401 challenge named offline_access) still asked for "mcp" alone, so each Reconnect gave it a five-minute token and no refresh token. The Worker now adds offline_access to such requests (`withOfflineAccess`); after the deploy, Reconnect issued a refresh token (expires 2027-01-01) and the scanner refreshed it at once.

Sources:
- [Upload and submit](https://developers.openai.com/plugins/deploy/submission)
- [MCP server review requirements](https://developers.openai.com/plugins/deploy/app-review)
- [Plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines)
- [Package your plugin](https://developers.openai.com/plugins/build/plugins)
- [Authenticate users](https://developers.openai.com/plugins/build/auth)
- [Submit a Claude Code plugin](https://developers.openai.com/plugins/guides/submit-claude-plugin)

The package is `plugins/chatgpt/`. Build the zip with `bun run plugin:chatgpt`; it writes `plugins/chatgpt/dist/postjr-chatgpt-plugin.zip` (gitignored).

## Before the portal

1. An OpenAI organization with identity verification (individual or business) at <https://platform.openai.com/settings/organization/general>. Owners can submit; others need **Apps Management Write**. Use a global project: EU data residency projects cannot submit.
2. **Domain verification.** The portal shows a token. `https://app.postjr.com/.well-known/openai-apps-challenge` must return that exact token as plain text, nothing else. PostJr has no such route yet. When the portal shows the token, add a Worker route or static file for it (this needs a code change and a deploy; a small follow-up). The challenge can also sit on an allowed parent host.
3. Reviewer account and demo video (below).

## Portal flow

1. <https://platform.openai.com/plugins>, **Upload new or existing plugin**, pick the developer identity, upload the zip. The MCP server must be in the first zip; it cannot be added later.
2. **Metadata & Skills**: fix any findings, re-upload if needed.
3. **MCPs**: Connect `https://app.postjr.com/mcp`, complete domain verification, sign in with the reviewer account (OAuth via DCR), wait for the tool scan.
4. **Review details**: enter reviewer credentials (never in the zip). Test cases and release notes are imported from `plugin.json`. The demo video URL is not set in the zip yet: add `review.demo_recording_url` to `plugin.json` once the video is hosted (it is required for MCP review).
5. **Submit for review**, tick the attestations. Feedback comes by email. After approval, **Publish plugin**.

After publishing, OpenAI rescans the server daily. Tool changes need no new zip. Changes to listing text or skills need a new zip with a higher `version`.

## Listing fields (all from `plugins/chatgpt/plugin.json`)

| Field | Value | Limit |
| --- | --- | --- |
| Name (`displayName`) | PostJr | 30 |
| Subtitle (`shortDescription`) | Schedule social posts | 30 |
| Description (`longDescription`) | See the file. About 520 characters. | 4000 |
| Developer (`developerName`) | PostJr | 80 |
| Category | Productivity (match the portal's list at upload) | n/a |
| Capabilities | Read, Write | 20 labels |
| Website | <https://postjr.com> | HTTPS |
| Support | <https://postjr.com/terms> (holds `support@postjr.com`; PostJr has no support page, and the field must be HTTPS, so `mailto:` is not allowed) | HTTPS |
| Privacy policy | <https://postjr.com/privacy> | HTTPS |
| Terms | <https://postjr.com/terms> | HTTPS |
| Starter prompts | Three, under 128 characters each, no @mention | 3 |
| Brand colour | `#2b6c9c` (PostJr's sea blue; 2:1 contrast on white holds) | `#RRGGBB` |
| Logo and composer icon | `assets/icon.png`, 512×512 PNG, square, 13.7 KB | at least 48, at most 4096, 5 MiB |
| Dark icons | None. Optional. | n/a |
| Countries | Not set (no restriction) | n/a |
| Commerce | `false` | n/a |

Brand source: `apps/site/public/icons/icon-512.png`. A dedicated support page would be better than the terms page; adding one is the owner's call.

## Tools and annotations

OpenAI needs explicit `readOnlyHint`, `destructiveHint` and `openWorldHint` booleans on every tool. All 49 have them, with `idempotentHint` and a title too. Full list: [tools.md](tools.md). Rules applied from the guidelines:

- Anything that changes state, queues work or sends outward is `readOnlyHint: false`.
- Delete, cancel, disconnect, revoke, and publishing or scheduling a post are `destructiveHint: true`. Undo-ability does not justify `false`.
- Reaching a public network, feed, link or webhook address is `openWorldHint: true`.

## Test cases (in `plugin.json`)

Five positive, three negative, as OpenAI requires. `tools_triggered` is a comma-separated string.

| # | Prompt | Tools | Expected |
| --- | --- | --- | --- |
| 1 | Which social accounts do I have connected in PostJr? | `list_channels` | Names each account and network. Changes nothing. |
| 2 | Check this post for all my accounts: "We shipped dark mode today. Try it and tell us what you think." | `list_channels`, `check_post` | Per-account limit report. Saves nothing. |
| 3 | Schedule "We shipped dark mode today." on all my accounts for tomorrow at 9:00 in UTC. | `list_channels`, `check_post`, `create_post` | Schedules for 9:00 UTC and reads back text, accounts, time with zone. |
| 4 | Which of my posts failed this week, and why? | `list_publications` | Lists each failure and its reason. Retries nothing. |
| 5 | Cancel everything scheduled for Friday. | `list_posts`, `cancel_post` | Lists the posts and waits for a yes. |

Negative: the weather in Madrid; generating a picture and posting it (no AI generation); a paid Facebook ad campaign (no ads).

Run all eight with the reviewer account before submitting, and fix `plugin.json` if the real behavior differs.

## Authentication facts

- Registration: DCR. The server advertises `registration_endpoint` and not CIMD, so ChatGPT registers once per connection with redirect `https://chatgpt.com/connector/oauth/{callback_id}` (callback ID varies). Those are HTTPS, so PostJr accepts them without a fixed allow-list. `e2e/specs/mcp-oauth.spec.ts` registers `https://chatgpt.com/connector_platform_oauth_redirect` and a `/connector/oauth/<id>` form.
- PKCE S256, `resource` echoed into the token audience, refresh tokens: yes. The authorization response carries `iss`.
- Optional follow-ups, not blockers: advertise `authorization_response_iss_parameter_supported: true` (gets ChatGPT's stable redirect), support CIMD, and expose `openid` and `email` scopes with a UserInfo endpoint (ChatGPT Enterprise workspace domain restrictions). Mark `whoami` with `_meta["openai/profile"]` plus an `outputSchema` to let ChatGPT tell several PostJr accounts apart.

## Risks to settle before submitting

1. **Privacy policy must say what the plugin returns to ChatGPT.** Done. <https://postjr.com/privacy> has an "AI apps you connect" section listing the data types a connected app can reach.
2. **Tool descriptions.** OpenAI wants descriptions that say when to use the tool and are accurate, with no instructions that favor or steer. The "call X first" wording is gone; descriptions now state requirements and where a value comes from. `create_post` is still about 5,000 characters. A scan may flag the length.
3. **Minimal outputs.** OpenAI asks tools not to return session, trace or internal IDs. PostJr returns its own post and publication IDs, which later calls need. If flagged, explain they are needed to refer to a post.
4. **Age suitability (13 to 17).** The plugin posts what the user writes; it generates no content. Say so in the review note if asked.
5. **Plan limits.** On ChatGPT Business only admins and owners can add a custom MCP server (OpenAI's help article 12584461). The page at `/agents` links to it instead of repeating plan rules.

## Reviewer demo workspace (plan only)

Same plan as [claude.md](claude.md#reviewer-demo-workspace-plan-only): one reviewer-only prod account, password sign-in with no MFA, email code or magic link (OpenAI's rule), connected to two throwaway Bluesky and Mastodon accounts PostJr owns, seeded with scheduled posts, drafts, one failed publication and one review link, and an active plan granted to that workspace alone. No change to the prod guard against `FAKE_*` settings. Credentials go in the portal's Review details only; rotate them after review.

## Screenshots and video

| What | Needed? | Source |
| --- | --- | --- |
| Plugin screenshots | The portal and manifest take none; only icons | n/a |
| Demo recording URL | Required for MCP review | Host `apps/site/public/demos/postjr-agentic.mp4` (or a new walkthrough of the five test cases) at a reviewer-accessible URL, then set `review.demo_recording_url` |
| PostJr app shots | Optional, for the video and your site | `bun run --cwd e2e audit specs/directory-shots.spec.ts` writes PNGs to `e2e/results/directories/` |
| ChatGPT showing the plugin working | Owner only, taken inside ChatGPT | Record in the video |

## What the owner must do

1. Verify the OpenAI organization and grant Apps Management Write.
2. Set the token the portal shows as the `OPENAI_APPS_CHALLENGE` variable and deploy. The route `/.well-known/openai-apps-challenge` already serves it as plain text (404 while unset).
3. Read the privacy-policy section on AI apps (risk 1).
4. Build the reviewer workspace and run the eight test cases.
5. Host the demo video and add its URL to `plugin.json`.
6. Run `bun run plugin:chatgpt`, upload the zip, connect and scan, submit.
