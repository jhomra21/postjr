# Claude directory submission

Everything the owner needs to submit PostJr to Claude's connector directory, checked against Anthropic's docs on 2026-11-15. Submitted on 2026-11-15. On 2026-11-27 claude.ai/directory/manage showed the MCP connector "In review" ("A reviewer is checking your listing"), last updated Nov 15. Still the same on 2026-12-01; a status question to mcp-review@anthropic.com was drafted in Gmail for the owner to send.

Sources:
- [Submission guide](https://claude.com/docs/connectors/building/submission) and [review criteria](https://claude.com/docs/connectors/building/review-criteria)
- [Authentication](https://claude.com/docs/connectors/building/authentication)
- [Custom connector help article](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
- [Claude Code plugin marketplaces](https://code.claude.com/docs/en/plugin-marketplaces)

PostJr's server is a plain MCP server with no in-chat interface, so it is **not an MCP App**. The portal's screenshot carousel is for MCP Apps only and does not apply.

## Where and who

- Portal: <https://claude.ai/directory/manage>, **Submit new**, **MCP connector**. Any paid Claude plan can submit.
- A listing starts with the Community label after an automated scan. **Verified** is a hands-on review; ask for it by giving reviewer emails and a test account in step 8.
- Escalations: `mcp-review@anthropic.com` for review questions, `directory@anthropic.com` for Anthropic-held client credentials.

## Requirements PostJr already meets

| Requirement | State |
| --- | --- |
| Remote HTTPS server | `https://app.postjr.com/mcp`, streamable HTTP |
| OAuth 2.0 with PKCE S256 | Better Auth. 401 carries `WWW-Authenticate: Bearer resource_metadata=…`. Protected-resource `resource` equals the MCP URL. Refresh tokens rotate. |
| Callbacks | Dynamic client registration accepts `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback`, plus Claude Code's loopback `http://localhost:<port>/callback`. Proved in `e2e/specs/mcp-oauth.spec.ts` ("accepts the callbacks Claude, Claude Code and ChatGPT send"). |
| Title and a read-only or destructive hint on every tool | Done in `apps/worker/src/mcp.ts`; all four hints are set, and `agents.spec.ts` enforces them. See [tools.md](tools.md). |
| Tool names at most 64 characters | Longest is 27 (`refresh_publication_metrics`). Checked in `agents.spec.ts`. |
| Read and write tools are separate | Yes. No tool takes a "method" argument. |
| Privacy policy, documentation, support, icon | Below. |

The server does not advertise Client ID Metadata Documents, so Claude registers a new client per connection through DCR. Anthropic prefers CIMD for high traffic. Not needed for listing.

## Risks to settle before submitting

1. **Tool descriptions that tell the model to call other tools.** Done. Anthropic's criteria reject descriptions that instruct the model to call other tools or change its behavior. `create_post`, `get_tiktok_options`, `list_pinterest_boards`, `delete_posts`, `cancel_post` and the publication delete tool now state requirements and where a value comes from ("a TikTok copy needs privacy ... one of the options get_tiktok_options returns") with no "call X first". Every fact is kept.
2. **`create_post` description is about 5,000 characters.** It holds every network's media and field rules. It is accurate and useful to an agent, but long. Moving the per-network rules into the input schema's field descriptions would shorten it. Not done here because it changes what agents read and the parity specs compare it.
3. **Privacy policy and AI apps.** Done. <https://postjr.com/privacy> has an "AI apps you connect" section: what a connected app can read and change, that PostJr keeps only tool arguments and not the conversation, and that Settings revokes an app. `site.spec.ts` checks it. The owner should still read the wording.
4. **No web support page.** The only contact is `support@postjr.com`. The portal accepts a support contact, so an email works here.

## Portal fields

### 1. Connection
- Server URL: `https://app.postjr.com/mcp`
- Per-customer URLs: no. One URL for everyone.

### 2. Tools
Synced from the server. Expect 53 tools, none flagged for a missing title or annotation. Full list with hints: [tools.md](tools.md).

### 3. Listing
- Server name (max 100): `PostJr`
- One-liner (max 200): `Write, schedule, check and cancel social posts on your PostJr calendar, with checks against each network's limits before anything goes out.` (139 characters)
- Description (max 2,000):

  > PostJr is a social media scheduler. Connect it to Claude to write posts, check them against each network's limits, schedule them for a time and time zone you choose, follow whether they published, and cancel or delete them.
  >
  > Claude works on the same calendar you see in PostJr. It can list your connected accounts, save drafts, schedule or publish posts, edit scheduled posts, cancel them, delete published posts from the networks that allow it, share a post with a client for approval, follow RSS feeds into drafts, and manage webhooks. It cannot create or remove API keys, connect a new social account (that needs the network's consent page in a browser), or take payments.
  >
  > You need a PostJr account with at least one connected social account. Sign in once with OAuth; you can revoke Claude's access at any time in PostJr's Settings.

- Categories (1 to 5): Marketing, Productivity, Social Media, Communication, Content Creation. Use the portal's names; pick the closest if one is missing.
- Documentation URL: <https://postjr.com/agents>
- Privacy policy URL: <https://postjr.com/privacy>
- Terms: <https://postjr.com/terms> (the portal has no terms field; Claude Code plugin manifests do)
- Support contact: `support@postjr.com`
- Icon: `apps/site/public/icons/icon-512.png` (512×512 PNG). The SVG source is `apps/site/public/favicon.svg` (28×28 viewBox, a rounded sand square with a boat and wave). If the portal wants SVG, upload that.
- URL slug: `postjr` (permanent; choose once).

### 4. Use cases
- Primary use cases:
  1. "Post this to Bluesky and Mastodon tomorrow at 9am: We shipped dark mode."
  2. "Turn this changelog into five posts, one a day at 10:00 next week. Leave them as drafts."
  3. "Which posts failed this week, and why?"
  4. "Cancel everything scheduled for Friday."
  5. "Share this post with my client for approval."
- User prerequisites: a PostJr account (7-day trial, card required, then Starter at $29 a month for 6 accounts, Pro at $49 for 30 or Agency at $99 for 100) and at least one connected social account.
- Read and write: both.

### 5. Company
- Company name: PostJr
- Website: <https://postjr.com>
- Primary contact: `support@postjr.com`

### 6. Authentication
- Required: **Always**.
- Method: OAuth 2.0 authorization code with PKCE (S256), dynamic client registration. No Anthropic-held credentials.
- Callbacks it must accept: `https://claude.ai/api/mcp/auth_callback`, `https://claude.com/api/mcp/auth_callback`, `http://localhost:<port>/callback` (Claude Code).
- Scopes: `mcp`, `offline_access`.

### 7. Data handling
- API ownership: PostJr's own first-party API. Nothing is proxied from a third party's API on PostJr's behalf, except that posts and media go to the social networks the person chose when they publish.
- Personal health data: none collected.
- Sponsored content: none. PostJr shows no ads.
- Conversation data: the server does not read, store or query Claude's conversation or memory. It receives only the tool arguments.
- What a tool returns: the person's posts, connected account names and handles, publication states and errors, review comments, feeds, webhook endpoints (never their secrets after creation), and plan status.
- Retention: until the person deletes it or their account. See <https://postjr.com/data-deletion>.

### 8. Test and launch
- Confirm every tool runs, using the MCP Inspector (`npx @modelcontextprotocol/inspector --cli https://app.postjr.com/mcp --transport http --method tools/list`) or by adding the connector in Claude.
- No credentials go in the portal's public fields. For **Verified** review, list reviewer emails and share the test account through the portal's private field.
- Test account: see "Reviewer demo workspace" below.

### 9. Compliance
Seven acknowledgments. PostJr's honest answers:
1. Directory guidelines: yes.
2. First-party API use: yes, PostJr's own API.
3. Financial transactions: PostJr moves no money and no crypto. Billing is in the web app only; no tool charges a card. `get_billing` is read-only.
4. AI media generation: PostJr's MCP server generates no AI media. It has no image, video or audio tool, and no tool description says it can. Image generation exists only in the PostJr web app and the CLI (`postjr media generate`). `describe_media` suggests alt text for an image the person uploaded.
5. Prompt injection: see risk 1. No tool descriptions hide instructions or override behavior.
6. Conversation data collection: none.
7. Public documentation: <https://postjr.com/agents>.

### 10. Review and submit
Re-read steps 1 to 9, then submit.

## Test prompts and expected behavior

| Prompt | Expected |
| --- | --- |
| "Which social accounts do I have connected in PostJr?" | Calls `list_channels`. Names each account and network. Changes nothing. |
| "Check this for all my accounts: We shipped dark mode today." | Calls `check_post`. Reports each account's length and limit. Saves nothing. |
| "Schedule 'We shipped dark mode today.' on all my accounts for tomorrow at 9:00 UTC." | Checks the post, schedules it for 9:00 UTC, reads back text, accounts and time. |
| "Which posts failed this week, and why?" | Calls `list_publications` with state failed. Shows each reason. Retries nothing. |
| "Cancel everything scheduled for Friday." | Lists the posts first and cancels after a yes. |

## Reviewer demo workspace (plan only)

Goal: a reviewer signs in, sees sample data, and can run every test above without posting to anyone's real audience or touching prod-wide settings.

Prod has no test network. `infra/alchemy/alchemy.run.ts` refuses any `FAKE_*` setting outside `alchemy dev` on a non-prod stage, and `e2e/specs/prod-guard.spec.ts` guards that. Do not weaken it. Safest plan:

1. Make one reviewer-only PostJr account on prod (for example `reviewer@postjr.com`, password sign-in only, no passkey, no MFA, no email code at sign-in). Check first that sign-in works with no mailbox step.
2. Create throwaway accounts that PostJr owns on two networks with real, low-stakes endpoints: a Bluesky account and a Mastodon account (for example `postjr-review.bsky.social`). Set both to private or to a handle named as a test. Connect them to the reviewer account only.
3. Seed the workspace: three scheduled posts a day out, two drafts, one failed publication (a post to a deliberately disconnected channel), one post with a review link. The test prompts then have real data to find.
4. Plan access: the reviewer workspace needs an active plan to schedule. Confirm with the billing code how to give one workspace a plan without a card (for example a Stripe test-mode comp). This is the one open question; do not change billing for everyone.
5. Instruct reviewers in the portal's private field: sign-in URL `https://app.postjr.com/`, the account, the password, "posts go only to the two throwaway accounts; please delete them when done".
6. After review, rotate the password and delete the seeded posts.

Not recommended: adding a fake adapter to prod behind an allow-list. It changes the prod guard and ships test code to every user.

## Screenshots

| What | Needed? | Source |
| --- | --- | --- |
| MCP App carousel (PNG, at least 1000px wide, 3 to 5, paired prompts) | No, PostJr is not an MCP App | n/a |
| PostJr's own calendar, agenda and Settings > Developer at 1440×900 and 1920×1080 | Optional, for your own listing assets and the demo | `bun run --cwd e2e audit specs/directory-shots.spec.ts` writes six PNGs to `e2e/results/directories/` (gitignored) |
| Claude showing the connector (Customize > Connectors, a chat that schedules a post) | Owner only, taken inside claude.ai | Take with a real account |
| Demo video | Optional | `apps/site/public/demos/postjr-agentic.mp4` |

## What the owner must do

1. Read the privacy-policy section on AI apps (risk 3).
2. Decide on risk 2 (description length).
3. Set up the reviewer workspace above.
4. Submit at <https://claude.ai/directory/manage> with the fields above.
5. Separately, publish the Claude Code plugin: create `jhomra21/postjr-plugins` from `plugins/claude/` (see its README). That is a different channel from this directory; Anthropic's plugin directory has its own form at <https://claude.com/docs/plugins/submit>.
6. Optional: list the server in the MCP Registry (`mcp/README.md`).

## 2026-12-13 decision: changes requested

Found on 2026-12-15 at claude.ai/directory/manage/postjr ("Needs changes", decided automatically on Dec 13). Note from Anthropic: "Undescribed server tools that send or delete ... Say in the README or manifest, in plain words, what the server's tools can do (send, publish, delete, pay, change access), or remove those tools from the server. Then submit a new version." The check reads the listing as a small plugin: the description is its README. An appeal is possible once, until 2027-06-13, and only if the listing is not edited first.

Replacement description (1,6xx characters), naming each tool that publishes, sends, deletes or changes access:

> PostJr is a social media scheduler. Connect it to Claude to write posts, check them against each network's limits, schedule them for a time and time zone you choose, follow whether they published, and cancel or delete them.
>
> What its tools can change. These tools act on your accounts, and some cannot be undone. Each is marked destructive or open-world so Claude can ask you first:
> - Publish: create_post, create_posts, schedule_post, update_post and patch_post can publish a post to your connected social accounts at once or at a set time. A published post is public on that network.
> - Send: create_webhook and test_webhook send data to a web address you give. create_review_link makes a link that lets anyone who has it read and comment on a post. contact_support sends a message to PostJr's support.
> - Delete: delete_posts, delete_from_networks and delete_publication delete posts in PostJr and, when you ask, from the social networks. delete_group, delete_webhook and remove_feed delete those items. cancel_post and cancel_series stop scheduled posts.
> - Change access: disconnect_channel disconnects a social account from PostJr, and revoke_review_link turns off a review link.
> - Pay: no tool takes or makes a payment. get_billing only reads your plan.
>
> The other tools only read: your connected accounts, posts, publication states and errors, media, feeds, webhooks and numbers. Claude cannot create or remove API keys, connect a new social account (that needs the network's consent page in a browser), or change your plan.
>
> You need a PostJr account with at least one connected social account. Sign in once with OAuth; you can revoke Claude's access at any time in PostJr's Settings.
