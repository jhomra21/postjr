# More directories for PostJr

Research done on 2026-12-03. Nothing was submitted, no account was made, no email was sent. Every fact has a URL. Where I could not confirm something, the text says so.

## Why this list

Postiz says its biggest growth tactic is getting its MCP server into AI app directories. Its own page names where it is listed: the Claude directory, ChatGPT connectors, Manus and Cue connectors, the Cursor Marketplace, the Gemini CLI extensions gallery, the DeepSeek Harness plugin list, and the Grok Bot and Grok Build marketplaces ([postiz.com/agent](https://postiz.com/agent)). PostJr is already on ChatGPT, the official MCP Registry and Glama, and in review at Claude. This file covers the rest.

## Read this first: two problems, both resolved

1. **Claude does not accept connectors that generate images. Resolved on 2026-12-03.** Anthropic's review checklist says connectors that "Generate images, video, or audio through AI models" are not accepted ([review criteria](https://claude.com/docs/connectors/building/review-criteria)). The MCP server no longer lists `generate_image` or `list_image_models`, and no tool description says an agent can make images. It now has 53 tools. The web app, the HTTP API and the CLI keep image generation. The Claude compliance answer "PostJr's MCP server generates no AI media" is true again. OpenAI's plugin guidelines say nothing against image generation ([plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines)), but every directory now sees the same server.
2. **The OAuth server metadata is now served at the domain root. Resolved on 2026-12-03.** `/.well-known/oauth-authorization-server` used to return 404. `withIssuerPath` ([apps/worker/src/mcp-auth-options.ts](../../apps/worker/src/mcp-auth-options.ts)) now sends that path to the document Better Auth serves for the `/api/auth` issuer, so the root answers the same JSON, and `e2e/specs/mcp-oauth.spec.ts` checks it. There is no `/.well-known/openid-configuration`: Better Auth serves one only when the scopes include `openid`, and PostJr's are `mcp` and `offline_access`. The fix reaches production at the next deploy. HubSpot fetches the root form ([HubSpot docs](https://developers.hubspot.com/docs/apps/developer-platform/add-features/mcp-server)); its other blockers remain.

## Ranked table

Ranked by reach times effort. Effort is the owner's work plus any code.

| Rank | Directory | Reach | Effort | Status for PostJr | Main blocker |
| --- | --- | --- | --- | --- | --- |
| 1 | Grok Bot, Cursor and Grok marketplace | Grok Bot and Cursor users, Grok soon | Low: one form | Not submitted | Needs a reviewer test path and a square logo |
| 2 | Smithery | None now | None | Closed | Its accounts, CLI and proxy shut down on 2026-10-31; no submission path found |
| 3 | Free listing sites: mcp.so, mcpservers.org, mcp.directory | SEO and backlinks, some traffic | Low: forms | Not listed (unverified) | mcp.so form asks for a repository URL |
| 4 | Awesome Remote MCP Servers | GitHub list, backlink | Low | Not listed (unverified) | Needs a Glama connector listing and a backlink to it from postjr.com |
| 5 | Gemini Connected Apps Platform | Gemini app and Search, US preview | Medium: interest form, then console | Not applied | Waitlist, US only, access in phases |
| 6 | Gemini CLI extensions gallery | Gemini CLI users | Low: one GitHub repo | Not listed | Needs an extension repo |
| 7 | Meta Muse connectors | Muse users | Medium | Not submitted | Needs a test account with no MFA or email code; 1,500 applications in the first week |
| 8 | Composio toolkit partnership | Composio's developer base | Low: form | Not submitted | Partnership team decides |
| 9 | HubSpot Agent Marketplace | HubSpot users | High | Not started | Code change, standalone HubSpot app, demo video |
| 10 | Perplexity | Perplexity users | Low for custom, none for catalog | Custom connector works today | No submission form for the catalog |
| 11 | Mistral Le Chat | Le Chat admins | Low for custom, none for directory | Custom connector works today | No public form for the directory |
| 12 | Manus | Manus users | Low for custom | Custom connector works today | I found no public submission path |
| 13 | Microsoft 365 Copilot connectors | Enterprise tenants | High | Not a fit | Needs read-only search and fetch tools; PostJr has neither |
| 14 | Kimi | Kimi Code users | None found | Unverified | I found no third-party directory |
| 15 | Paperclip, Rakazo, OpenBot, Manusbot, Treg | Small | Unknown | Unverified | No submission path found |
| 16 | Vercel Marketplace | Vercel users | High | Not a fit | It lists products with an Integration API, not MCP servers |
| 17 | Canva | None | None | Closed | Canva takes no third-party connectors |
| Done | ChatGPT, official MCP Registry, Glama | n/a | n/a | Listed | n/a |
| In review | Claude directory | n/a | n/a | In review since 2026-11-15 | None known. The image tools are gone from the server |
| Auto | PulseMCP | n/a | None | Takes new servers from the official registry | Its own submissions are paused |

## What mcptop.com is

- It is a daily leaderboard of three marketplaces: the Claude Connectors Directory, the ChatGPT Plugin Directory and the Cursor Plugin Marketplace ([mcptop.com](https://mcptop.com)). It is not a ranking of MCP servers in general. mcptoplist.com is a different site and ranks servers by GitHub stars.
- It takes one snapshot a day and keeps all of them, so you can see a listing climb or slide ([about](https://mcptop.com/about)). It was made by @slmosl.
- It does not set the rank. The Claude view is ordered by the directory's own popularity score. The ChatGPT view is ordered by where OpenAI lists each plugin ("Ranked by where the directory itself lists each plugin") ([ChatGPT view](https://mcptop.com/chatgpt)). So you cannot buy or push a rank there.
- It sells sponsor slots from $199 a month and says sponsors never affect the ranking ([sponsor page](https://mcptop.com/sponsor)).
- Where Postiz stands: #593 of 14,930 Claude connectors by popularity, up 20 places in a week, with 8 tools ([Postiz page](https://mcptop.com/server/postiz), read 2026-12-03).
- Where PostJr stands: a search for "postjr" in the Claude view found nothing, which fits a listing still in review ([search](https://mcptop.com/?q=postjr)). I did not confirm whether PostJr appears in the ChatGPT view, because that list loads in the browser.
- What helps: the listing has to exist first, then the directory's own score decides. Each directory's score is not documented on mcptop.com, so I cannot say what moves it.

## Where Postiz, Buffer and Hootsuite are listed

| Directory | Postiz | Buffer | Hootsuite |
| --- | --- | --- | --- |
| Claude directory | Listed ([postiz.com/claude](https://postiz.com/claude)) | Listed ([Breakreach comparison](https://www.breakreach.com/best/social-media-tools-for-claude-and-chatgpt)) | Connects by URL, not listed (same source) |
| ChatGPT plugins | Listed ([postiz.com/chatgpt](https://postiz.com/chatgpt)) | Not listed as of 2026-09-29, developer mode only (same comparison) | Connects by URL (same comparison) |
| Cursor Marketplace | Listed ([postiz.com/agent](https://postiz.com/agent)) | Not found | Not found |
| Grok Bot and Grok Build marketplaces | Listed (same page) | Not found | Not found |
| Gemini CLI extensions gallery | Listed (same page) | Not found | Not found |
| Manus, Cue, DeepSeek Harness | Listed (same page) | Not found | Not found |

"Not found" means I did not find it. It does not prove it is absent. Buffer's server is at mcp.buffer.com/mcp and Hootsuite runs four servers at mcp.hootsuite.com, per the same comparison, dated 2026-09-29.

## OAuth readiness

How the server handles callbacks today:

- Registration accepts up to 128 callbacks, each at most 2,048 characters, and only HTTPS URLs or http on `localhost` or `127.0.0.1`. It refuses fragments and credentials ([apps/worker/src/auth.ts:107](../../apps/worker/src/auth.ts), [apps/worker/src/mcp-auth-options.ts:6](../../apps/worker/src/mcp-auth-options.ts)).
- A callback at authorize time must match a registered one exactly ([mcp-auth-options.ts:56](../../apps/worker/src/mcp-auth-options.ts)).
- Dynamic registration is on and needs no sign-in. Public clients and PKCE are required ([mcp-auth-options.ts:49](../../apps/worker/src/mcp-auth-options.ts)).
- Registration is limited to 10 per hour per IP ([auth.ts:197](../../apps/worker/src/auth.ts)). A directory scanner or a hosted client that shares an IP can hit this.
- A client with no consent and no token is deleted after one day, and the instance holds at most 1,000 clients ([auth.ts:117](../../apps/worker/src/auth.ts)).
- Custom schemes such as `cursor://` are refused ([mcp-auth-options.ts:11](../../apps/worker/src/mcp-auth-options.ts)).
- The authorization-server metadata already says `authorization_response_iss_parameter_supported: true` (read live on 2026-12-03).

| Directory | Callback it uses | Accepted today? | Change needed |
| --- | --- | --- | --- |
| Grok Bot and Cursor | `https://www.cursor.com/agents/mcp/oauth/callback` and `http://localhost:8787/callback` ([Cursor docs](https://cursor.com/docs/mcp)) | Yes | None |
| Perplexity | `https://www.perplexity.ai/rest/connections/oauth_callback` ([help article](https://www.perplexity.ai/help-center/en/articles/13915507-adding-custom-remote-connectors)) | Yes | None. A forum thread reports a failure when a public client gets no client_secret ([thread](https://community.perplexity.ai/t/how-do-we-submit-our-mcp-server-so-it-shows-up-in-the-connectors-database-officially-not-as-a-custom-connector/6043), title only). I did not test it, because a test registers a client on prod. |
| Mistral Le Chat | Not documented where I looked. Its docs say OAuth 2.1 with dynamic registration works ([docs](https://docs.mistral.ai/le-chat/knowledge-integrations/connectors/mcp-connectors)) | Yes for any HTTPS callback | None expected |
| Gemini app | Not documented where I looked. The app asks for client credentials only when the server has no dynamic registration ([support page](https://support.google.com/gemini/answer/17209137?hl=en&co=GENIE.Platform%3DDesktop)) | Yes for any HTTPS callback | None expected. The Connected Console may ask for fixed values. |
| Gemini CLI, Kimi Code, other CLIs | Loopback http | Yes | None |
| Manus | Not documented where I looked. The docs say OAuth 2.0 ([connectors doc](https://manus.im/docs/integrations/mcp-connectors)) | Yes for any HTTPS callback | None expected |
| Muse | Not documented. Meta asks for "OAuth client credentials or an API key" ([guidelines](https://platform.muse.ai/docs)) | Unknown | Likely a fixed client, see HubSpot below |
| HubSpot | `https://oauth-redirect.hubspot.com/callback/mcp_server`, fixed, and no dynamic registration ([docs](https://developers.hubspot.com/docs/apps/developer-platform/add-features/mcp-server)) | The callback passes the check, but the flow fails | Two changes left (root OAuth metadata is served now): keep a fixed client alive (`auth.ts:117` would delete it after a day), and confirm a public client with a client ID alone is enough for HubSpot |
| Microsoft 365 Copilot | Fixed OAuth credentials registered with Microsoft ([Microsoft Learn](https://learn.microsoft.com/en-us/microsoft-365/copilot/connectors/submit-federated-connector)) | Unknown | Same fixed-client change, plus the search and fetch tools |
| Claude, ChatGPT | Already proved in `e2e/specs/mcp-oauth.spec.ts:561` | Yes | None |

## Fields to paste

These come from [claude.md](claude.md). Use them in every form below unless a section says otherwise.

- **Name:** PostJr
- **Short name, under 60 characters:** Schedule social posts from chat
- **One-liner, 139 characters:** Write, schedule, check and cancel social posts on your PostJr calendar, with checks against each network's limits before anything goes out.
- **Description:**

  > PostJr is a social media scheduler. Connect it to your AI app to write posts, check them against each network's limits, schedule them for a time and time zone you choose, follow whether they published, and cancel or delete them.
  >
  > Your AI app works on the same calendar you see in PostJr. It can list your connected accounts, save drafts, schedule or publish posts, edit scheduled posts, cancel them, delete published posts from the networks that allow it, share a post with a client for approval, read post numbers, follow RSS feeds into drafts, and manage webhooks. It cannot create or remove API keys, connect a new social account, or take payments.
  >
  > You need a PostJr account with at least one connected social account. Sign in once with OAuth. You can revoke access at any time in PostJr's Settings.

  The server makes no images, so no directory gets a sentence about image generation.
- **Categories:** Marketing, Productivity, Social Media, Communication, Content Creation
- **Server URL:** `https://app.postjr.com/mcp`, streamable HTTP, 53 tools
- **Website:** https://postjr.com
- **Documentation:** https://postjr.com/agents
- **Privacy policy:** https://postjr.com/privacy
- **Terms:** https://postjr.com/terms
- **Support:** support@postjr.com
- **Logo:** `apps/site/public/icons/icon-512.png`, 512 by 512 PNG. SVG source: `apps/site/public/favicon.svg`.
- **Auth:** OAuth 2.0 authorization code with PKCE S256 and dynamic client registration. Registration endpoint `https://app.postjr.com/api/auth/oauth2/register`. Protected-resource metadata `https://app.postjr.com/.well-known/oauth-protected-resource`. Scopes `mcp` and `offline_access`. No CIMD. The server also takes an API key as a bearer token ([apps/worker/src/mcp.ts:472](../../apps/worker/src/mcp.ts)).
- **Use cases:**
  1. "Post this to Bluesky and Mastodon tomorrow at 9am: We shipped dark mode."
  2. "Turn this changelog into five posts, one a day at 10:00 next week. Leave them as drafts."
  3. "Which posts failed this week, and why?"
  4. "Cancel everything scheduled for Friday."
  5. "Share this post with my client for approval."
- **Prerequisites:** a PostJr account (7-day trial with a card, then Starter at $29 a month for 6 accounts, Pro at $49 for 30 or Agency at $99 for 100) and at least one connected social account.
- **Test account:** the reviewer workspace in [claude.md](claude.md#reviewer-demo-workspace-plan-only) is a plan. I did not check that it exists. Directories that review by hand need it.

## 1. Grok Bot, Cursor and Grok marketplace

- **What it is.** xAI opened its plugin marketplace to outside developers on 2026-10-14. One form covers Grok Bot and Cursor, and Grok soon ([submit form](https://grok.com/marketplace/submit-a-plugin), [Alpic guide](https://alpic.ai/blog/how-to-publish-mcp-server-grok)). Postiz is listed on the Grok Bot and Cursor side ([postiz.com/agent](https://postiz.com/agent)).
- **Who can submit.** Anyone with a work email. No plan or fee is stated. Submitting means accepting Cursor's Marketplace Publisher Terms.
- **Form fields.**
  - First name, last name, work email, organization.
  - Organization handle: unique, lowercase, no spaces. Paste: `postjr`.
  - MCP server URL or public GitHub repository: `https://app.postjr.com/mcp`.
  - Logo URL: a square SVG or PNG on a background plate. Paste a public URL for the icon, for example `https://postjr.com/icons/icon-512.png`. I did not check that this URL is live or that the icon counts as a plate.
  - Website, optional: https://postjr.com
  - What it does: the one-liner.
  - Where to list: tick Grok Bot and Cursor. Grok is "coming soon".
  - How to test it: reviewer sign-in, then the three prompts "Which accounts do I have connected?", "Check this post for all my accounts: We shipped dark mode today." and "Which posts failed this week, and why?"
  - A box confirming you tested it locally and in the app.
- **Auth.** Grok Bot registers dynamically as a public client ([Cursor docs](https://cursor.com/docs/mcp)). Both callbacks are accepted today.
- **Review time.** Not published ([Alpic guide](https://alpic.ai/blog/how-to-publish-mcp-server-grok)).
- **You do by hand.** Add the server in Grok Bot first, since the form asks you to confirm you tested it in the app. The Alpic guide says to ask a Bot to "Add a custom MCP server called postjr at https://app.postjr.com/mcp", then approve and sign in. Then fill in and submit the form.
- **Blockers.** The reviewer account. Review criteria are not public.

## 2. Smithery

- **What changed.** Research on 2026-12-03 found the earlier plan stale. Smithery shut down its MCP proxy, accounts, API keys, CLI and SDKs on 2026-10-31, and says it stays only as a public, non-proxied registry of a curated set of verified servers, now run by Arcade.dev ([Smithery's notice](https://www.smithery.ai/future)). `https://smithery.ai/new` returns 404. I found no way to submit a server.
- **Action.** None. If you find a submission path later, the paste block above has everything it would ask for.

## 3. Free listing sites

All three are low value on their own. They matter for backlinks and for people who search them.

- **mcp.so.** Form at https://mcp.so/submit asks for a repository URL and a name. Free with review, or $39 once to publish at once with a verified badge and a dofollow link. PostJr's repo may be private, and the form wants a repository URL. I did not confirm what it does without one.
- **mcpservers.org.** Form with name, category, repo or website, official registry name and a remote checkbox. Free with review in two weeks, or $39 for 24 hours ([survey](https://mentionagent.ai/blog/mcp-server-directories/)). Official registry name: `com.postjr/postjr`.
- **mcp.directory.** Form with a GitHub repository URL. It also imports from the official registry by itself ([survey](https://mentionagent.ai/blog/mcp-server-directories/)). Since PostJr is in the registry, wait a few days and search first.
- **You do by hand.** Fill the forms. Decide whether $39 is worth it.
- **Blockers.** Repository URL if the repo is private.

## 4. Awesome Remote MCP Servers

- **What it is.** A GitHub list of remote servers ([repo](https://github.com/punkpeye/awesome-remote-mcp-servers)).
- **Rules.** An entry must answer an MCP initialize call at a public URL, be usable by anyone, use streamable HTTP or SSE, and carry a Glama connector badge. The PR is only merged if your website links back to your Glama connector listing, and the PR description gives the URL of that page. A GitHub README or the Glama page does not count ([CONTRIBUTING.md](https://raw.githubusercontent.com/punkpeye/awesome-remote-mcp-servers/main/CONTRIBUTING.md)).
- **Entry to paste.**
  ```markdown
  - [PostJr](https://postjr.com) `https://app.postjr.com/mcp`
    [badge from your Glama connector page]
    🔐 - Schedule, check and cancel social posts on your PostJr calendar.
  ```
  The description has to end in a period and stay under 120 characters. The marker 🔐 means OAuth. The exact entry is under "Ready to submit".
- **You do by hand.** Confirm the Glama listing is a connector listing at glama.ai/mcp/connectors and copy its badge. Add a link to it on a postjr.com page, for example /agents. Open the pull request.
- **Blockers.** I did not check whether postjr.com already links to the Glama listing. If it does not, this needs a small site change in apps/site.

## 5. Gemini Connected Apps Platform

- **What it is.** Google's program for putting a remote MCP server in the Gemini app and Search, launched as a preview on 2026-10-28 ([developer guide](https://developers.google.com/connected-apps/mcp), [summary](https://eseospace.com/blog/google-connected-apps-platform-mcp/)).
- **Who can submit.** Access opens in phases. A secondary report says a public preview for US developers who join a waitlist ([same summary](https://eseospace.com/blog/google-connected-apps-platform-mcp/)). Google's own page names no country limit.
- **How.** Fill in the interest form linked from the developer guide. Then, in the Google Connected Console, set app details, authentication and endpoints, discover tools, add testers, and submit for review. Test first in Gemini Developer Mode.
- **Fields.** The console's exact fields are not on the page I could read. Expect the paste block. Google asks for server instructions, annotations on every tool, typed schemas and OAuth with PKCE. PostJr has annotations and PKCE ([tools.md](tools.md)). Server-level instructions: I did not check whether the server sets them.
- **Review time.** Not published.
- **Users today.** Any US user 18 or over with a personal Google account can add PostJr as a custom app by URL in the Gemini web app, no review ([support page](https://support.google.com/gemini/answer/17209137?hl=en&co=GENIE.Platform%3DDesktop)). Say so in the docs page.
- **You do by hand.** Submit the interest form with a company email. Wait for access.
- **Blockers.** Waitlist.

## 6. Gemini CLI extensions gallery

- **What it is.** The gallery indexes public extensions on GitHub on its own, with no submission ([releasing docs](https://geminicli.com/docs/extensions/releasing/)). Postiz is in it ([postiz.com/agent](https://postiz.com/agent)).
- **How.** Publish a small public GitHub repo with an extension manifest that points at `https://app.postjr.com/mcp`. The exact manifest fields and the GitHub topic the gallery looks for are on the releasing page, which I did not read in full.
- **Auth.** The CLI uses loopback http, which is accepted.
- **You do by hand.** Create the repo (the plugins folder in this repo has the Claude and ChatGPT versions to copy from), tag a release, check the gallery after a day.
- **Blockers.** None known.

## 7. Meta Muse connectors

- **What it is.** Muse opened connectors to outside developers on 2026-09-18 ([Technspire](https://technspire.com/en/blog/muse-connectors-decoded-meta-directory-vs-open-mcp)). Submit at https://muse.ai/platform ("Submit a connector"). The three steps are: describe the product, pass review for functional, security and legal requirements with end-to-end testing by Meta, then appear in the directory.
- **Who can submit.** No plan or fee is published. Technspire says Meta published no fee structure or timeline. It also says more than 1,500 applications arrived in the first week.
- **Requirements.** From [Meta's guidelines](https://platform.muse.ai/docs):
  - Muse must be able to finish what the connector starts. For PostJr that means schedule, check, cancel and confirm.
  - A read-only connector can qualify, but a wrapper around public pages does not.
  - Meta classifies each tool as read, write or sensitive write, and approves tools one by one. Tools that mix read and write count as write. Publishing and scheduling are likely sensitive. Tool descriptions must be factual and must not steer the model.
  - Offer a read-only option when you use OAuth, where possible.
  - Give Meta the endpoint, auth setup, scopes and credentials, plus a test account whose access does not depend on SMS or email codes, magic links or multi-factor prompts. It must stay usable as long as the connector is listed.
  - Docs must give inputs and outputs, read and write classes, side effects, errors and rate limits.
- **Auth.** OAuth is fine. Meta may want a fixed client. See the OAuth table.
- **You do by hand.** Submit, then give Meta the reviewer account. Offering a read-only scope needs a code change: PostJr has only the `mcp` and `offline_access` scopes.
- **Blockers.** The no-MFA test account that stays alive. A read-only scope.

## 8. Composio

- **What it is.** Composio lists toolkits that agents use through its platform. The partnership form accepts a remote MCP server (HTTPS) as an integration surface ([form](https://composio.dev/partnerships/toolkit)). Composio also runs a public board for toolkit requests ([board](https://request.composio.dev/boards/tool-requests)).
- **Form fields.** Full name, work email, company name, role, website, partnership type (pick Composio Toolkit Partnership), company description, developer documentation, logo URL, technical contact, whether you want to offer your API through Composio Instant, integration surfaces (tick Remote MCP server), and auth methods (OAuth 2.0). A partial answer is accepted. Do not paste secrets.
- **Review time.** Not published. "Our partnerships team will follow up."
- **Blockers.** None. Low expected value until someone asks for it.

## 9. HubSpot Agent Marketplace

- **What it is.** HubSpot agents can use external MCP servers. The component is in public beta ([docs](https://developers.hubspot.com/docs/apps/developer-platform/add-features/mcp-server)). Listing is a separate review ([listing requirements](https://developers.hubspot.com/docs/apps/developer-platform/list-apps/mcp-server-listing-requirements)).
- **Requirements.**
  - A new standalone HubSpot app with user-level access, and its own Marketplace listing. Do not add the component to an existing listed app.
  - The server must be listed in the official MCP registry. PostJr is.
  - The URL must be HTTPS with no secrets in it. Scopes must match the app's.
  - The server must pass token refresh and have at least one tool that works with real data.
  - The server must carry low risk of data theft and tool poisoning, with no open critical or high flaws.
  - The URL must resolve to a server owned by the named platform. PostJr owns its own server.
  - A demo video of the connection flow and one tool call in Breeze, a website URL and a privacy policy URL, and a component name that names the platform.
  - It must not support high-risk uses under the EU AI Act.
- **Auth.** HubSpot does not support dynamic registration. You give it a client ID. The redirect is fixed at `https://oauth-redirect.hubspot.com/callback/mcp_server`. HubSpot reads `/.well-known/oauth-authorization-server` from the domain root, which now answers.
- **Review time.** Not published.
- **Code change needed.** Keep a fixed HubSpot client from being deleted ([auth.ts:117](../../apps/worker/src/auth.ts)). Confirm that a public client with no secret is enough.
- **You do by hand.** Make a HubSpot developer account, create the app, record the video.
- **Blockers.** The code change and the effort. Reach is limited to HubSpot users who also schedule social posts.

## 10. Perplexity

- **What exists.** Custom remote connectors, for one account or for an organization. An admin must turn on "Allow members to add custom connectors". It supports streamable HTTP and SSE, and OAuth with or without dynamic registration ([help article](https://www.perplexity.ai/help-center/en/articles/13915507-adding-custom-remote-connectors)).
- **Directory.** I found no submission form. Perplexity's API docs say to email api@perplexity.ai to request a managed connector ([API docs](https://docs.perplexity.ai/docs/agent-api/tools/connectors), [Satsuma guide](https://satsuma.ai/blog/perplexity-connector-guide)). A partnerships person asked on the forum in September and got no answer on the thread ([thread](https://community.perplexity.ai/t/how-do-we-submit-our-mcp-server-so-it-shows-up-in-the-connectors-database-officially-not-as-a-custom-connector/6043)).
- **Postiz.** Postiz says Perplexity Computer uses its skill and CLI with an API key, not a directory entry ([postiz.com/agent](https://postiz.com/agent)).
- **Done in this change.** /agents has a Perplexity section: Plugins, Add custom, Add MCP connector, Remote, name and URL, Advanced with OAuth and Streamable HTTP, acknowledge, Add, then select the card to sign in. Source: the [help article](https://www.perplexity.ai/help-center/en/articles/13915507-adding-custom-remote-connectors), read 2026-12-03. The article says OAuth discovery through `/.well-known/oauth-authorization-server` fills in the endpoints, which the root metadata now answers. An email to request a managed connector is still your call.
- **Blockers.** No form.

## 11. Mistral Le Chat

- **What exists.** Custom MCP connectors in Le Chat and Vibe Work, added by an administrator, with OAuth 2.1 and dynamic registration. On Free, Pro and Student plans the account owner is the administrator ([docs](https://docs.mistral.ai/le-chat/knowledge-integrations/connectors/mcp-connectors)).
- **Directory.** A curated directory of third-party connectors exists. Two guides say there is no public submission form ([Tallyfy](https://tallyfy.com/how-to-list-mcp-server-mistral-le-chat/), [Satsuma](https://satsuma.ai/blog/mistral-connector-guide)). Mistral's own docs do not say either way.
- **Done in this change.** /agents has a Mistral Le Chat section: Connectors, Add Connector, the Custom MCP Connector tab, a name with no spaces or special characters, the URL, Connect, then sign in. Source: the [connector docs](https://docs.mistral.ai/le-chat/knowledge-integrations/connectors/mcp-connectors), read 2026-12-03. That page is written for Work (Vibe) and does not say where the Connectors page sits, so the section does not either. Contact Mistral only after usage shows demand.
- **Blockers.** No form.

## 12. Manus

- **What exists.** Custom MCP servers by URL ([docs](https://manus.im/docs/integrations/custom-mcp)), and prebuilt connectors that use OAuth 2.0 ([docs](https://manus.im/docs/integrations/mcp-connectors)). Postiz has a Manus connector that uses an API key ([postiz.com/agent](https://postiz.com/agent)).
- **Directory.** I found no public submission process in Manus's docs.
- **Done in this change, with one doubt.** /agents has a Manus section: Connectors, Create, add an MCP server by URL, name and URL, and a bearer API key if Manus asks how to sign in. Sources read 2026-12-03: the [connectors FAQ](https://manus.im/docs/integrations/connectors) (Connectors, Create) and [Custom MCP Servers](https://manus.im/docs/integrations/custom-mcp). The second page names another path (Settings, Integrations, Custom MCP Servers, Add Server) and lists only API key and bearer credentials, with no mention of OAuth for a custom server. I used the connectors page, which a scheduled check keeps current, and the API key route, which the server accepts ([mcp.ts:472](../../apps/worker/src/mcp.ts)). Test both paths in a Manus account before you rely on the section.
- **Blockers.** Unknown how a connector gets listed.

## 13. Microsoft 365 Copilot connectors

- **What it is.** Partners submit a remote MCP server through Partner Center as a plugin package. Admins then approve it per tenant ([Microsoft Learn](https://learn.microsoft.com/en-us/microsoft-365/copilot/connectors/submit-federated-connector)). A separate path, Copilot Studio MCP certification, is in preview ([docs](https://learn.microsoft.com/en-us/microsoft-copilot-studio/mcp-server-certification)).
- **Requirements.** A Partner Center account, a public HTTPS endpoint, search and fetch tools marked read-only, every tool titled and marked read-only, OAuth 2.0 credentials registered with Microsoft, a test account, at least three sample prompts with expected answers, an 80-character description, a 192 by 192 color logo and a 32 by 32 outline logo. Review time varies, and submissions are accepted on a rolling basis.
- **Blockers.** The program is built for content connectors. It asks for every tool to be read-only. PostJr's tools schedule, cancel and delete. I read this as a poor fit but I did not find an exception rule. Fee: I did not find one stated.

## 14. Kimi

- I found Kimi Code CLI MCP setup docs ([docs](https://moonshotai.github.io/kimi-cli/en/customization/mcp.html)) and no third-party directory for the Kimi app. Postiz has a Kimi K3 guide that uses the MCP link or the CLI skill ([postiz.com/agent](https://postiz.com/agent)). Add a short "Kimi Code" section to /agents instead.

## 15. Paperclip, Rakazo, OpenBot, Manusbot, Treg

- **Paperclip.** An agent platform that attaches MCP servers to an agent ([docs](https://docs.paperclip.ing/how-to/add-mcp-server-to-agent/)). I found no directory with a submission process. Postiz lists a skill for it.
- **Rakazo.** An open-source Grok Bot alternative where users add their own MCP servers ([repo](https://github.com/elie222/rakazo)). No directory found.
- **OpenBot.** There is more than one project with this name. One has a plugins catalog at openbot.run ([example](https://openbot.run/plugins/parallel)) and docs on adding MCP servers by URL ([docs](https://github.com/CopilotKit/OpenBot/blob/main/docs/plugins/mcp-by-url.md)). I did not confirm which one Postiz means or how to submit.
- **Manusbot.** I found nothing under this name.
- **Treg.** A pay-per-call tool marketplace at https://treg.to. I found no public submission process.
- **Action.** None, other than a line on /agents that says the URL works anywhere custom MCP servers are accepted.

## 16. Vercel

- Vercel's Marketplace lists products that use its Integration API. You submit a create-integration form and, for a listing, email integrations@vercel.com after a minimum number of installs ([docs](https://vercel.com/docs/integrations/create-integration)). I found no MCP server directory there. Skip it.

## 17. Canva

- Canva says it is "not currently accepting submissions for connectors developed by third-parties" ([Canva docs](https://www.canva.dev/docs/apps/mcp/canva-ai/)). Nothing to do.

## Already done or automatic

- **Official MCP Registry.** `com.postjr/postjr`. Other sites copy from it ([survey](https://mentionagent.ai/blog/mcp-server-directories/)).
- **PulseMCP.** Closed to submissions, and says to publish to the official registry, which it picks up on its own ([submit page](https://www.pulsemcp.com/submit)). Search for PostJr there in a week.
- **Glama.** Done.
- **ChatGPT.** Listed 2026-12-01. Keep the daily scan green.
- **Claude.** In review. The image tools it would have refused are removed. The directory status is Community after the automatic scan, and Verified needs a hand review ([submission guide](https://claude.com/docs/connectors/building/submission)). Any paid Pro, Max, Ultra, Team or Enterprise plan can submit ([publish page](https://claude.com/docs/directory/publish)).

## Ready to submit

Final text for the four top submissions. Nothing here was sent. The server has 53 tools and makes no images, video or audio, so none of this text mentions image generation. Form fields were read again on 2026-12-03.

### Before you submit anything

- **Deploy this change first.** Until then the live server still lists the two image tools and the root OAuth metadata still returns 404.
- **Reviewer account.** The Grok form's test box and every hand review want one. It exists: reviewer@postjr.com, in its own workspace with billing waived, with test Bluesky and Mastodon accounts connected (set up for TikTok's review). Change its password before you share it, and fill the two bracketed values below with it.
- **Glama.** The listing exists at https://glama.ai/mcp/connectors/com.postjr/postjr. On 2026-12-03 at 15:48 it showed Unhealthy, 0.0% uptime, with the last two health checks failed. Glama says missing test credentials may be the cause. Claim the listing and add a test profile under Admin, then Test Profile.
- **postjr.com does not link to the Glama listing.** I searched `apps/site` and read the live home page and /agents on 2026-12-03: no Glama link on any of them. The awesome-list pull request needs one (see its section).
- **Public repository.** `github.com/jhomra21/j-post` returns 404, so it is private. The public one is `github.com/jhomra21/postjr-plugins` (the Claude and ChatGPT plugins).

### 1. Grok Bot and Cursor marketplace

Form: https://grok.com/marketplace/submit-a-plugin. The fields, in order:

| Field | Paste |
| --- | --- |
| First name, last name, work email | Yours. I did not invent them. |
| Organization | PostJr |
| Organization handle | `postjr` |
| MCP server URL or public GitHub repository | `https://app.postjr.com/mcp` |
| Logo URL | `https://postjr.com/icons/icon-512.png` (live on 2026-12-03, image/png, 512 by 512, drawn on a sand rounded square) |
| Website (optional) | `https://postjr.com` |
| What it does | Write, schedule, check and cancel social posts on your PostJr calendar, with checks against each network's limits before anything goes out. |
| Where should it be listed? | Grok Bot and Cursor. Tick Grok too if the box is enabled; the form marks it "Coming soon". |
| How to test it | The text below |
| Confirmation box | Tick it only after you have added the server in Grok Bot and tested it |
| Publisher Terms | Read, then submit |

How to test it:

> PostJr is a social media scheduler. Sign in at https://app.postjr.com/ with the reviewer account: email [reviewer email], password [reviewer password]. It is connected to two test accounts, one on Bluesky and one on Mastodon, and holds sample posts. Nothing you do here reaches a real audience.
>
> Add https://app.postjr.com/mcp as an MCP server and sign in with the same account when asked. Then try these three prompts:
> 1. "Which accounts do I have connected?"
> 2. "Check this post for all my accounts: We shipped dark mode today."
> 3. "Which posts failed this week, and why?"
>
> None of them publishes anything. The server has 53 tools. It makes no images, video or audio.

### 2. Smithery

Not submittable. Smithery shut down its accounts and proxy on 2026-10-31, and I found no submission path (see section 2). Skip it.

### 3. mcp.so, mcpservers.org and mcp.directory

**mcp.so** ([form](https://mcp.so/submit)). Fields: Repository URL (required), Name, and an optional $39 paid submission.

| Field | Paste |
| --- | --- |
| Repository URL | `https://github.com/jhomra21/postjr-plugins` (the only public repo; I did not check that mcp.so accepts a plugin repo for a remote server) |
| Name | PostJr |
| Paid submission | Leave off. The free route is reviewed. |

**mcpservers.org** ([form](https://mcpservers.org/submit)).

| Field | Paste |
| --- | --- |
| Server Name | PostJr |
| Category | Marketing (the list also has Communication) |
| Short Description | Write, schedule, check and cancel social posts on your PostJr calendar, with checks against each network's limits before anything goes out. |
| Repository, Website or Documentation | `https://postjr.com/agents` |
| Official MCP Registry Name (optional) | `com.postjr/postjr` |
| This server supports remote connections | Tick |
| Contact Email | `support@postjr.com` |
| Submission plan | Free ($0, reviewed within 2 weeks) |

**mcp.directory** ([form](https://mcp.directory/submit)). The form wants a GitHub repository and reads the tools from its code, which does not fit a remote server whose code is private. The site also imports from the official registry by itself, where PostJr is listed. Search it in a week. If PostJr is there, email hello@mcp.directory to claim it. If not, use the form:

| Field | Paste |
| --- | --- |
| GitHub Repository URL | `https://github.com/jhomra21/postjr-plugins` |
| npm Package, PyPI Package | Leave empty |
| Short Description | Write, schedule, check and cancel social posts on your PostJr calendar, with checks against each network's limits before anything goes out. |
| Your Email | `support@postjr.com` |

### 4. awesome-remote-mcp-servers pull request

Repository: https://github.com/punkpeye/awesome-remote-mcp-servers. Source of the rules: its [CONTRIBUTING.md](https://raw.githubusercontent.com/punkpeye/awesome-remote-mcp-servers/main/CONTRIBUTING.md), read 2026-12-03.

**What must be true first**

1. The Glama listing is healthy (see above). CI checks that the connector exists and that the endpoint answers an `initialize` call, and labels the pull request with what it finds.
2. A page on postjr.com links to https://glama.ai/mcp/connectors/com.postjr/postjr. None does today, so this needs a small change in `apps/site` (a line on /agents is enough), and a deploy. A README or the Glama page itself does not count.
3. The account that opens the pull request has starred the repository. Unstarred pull requests are not merged.

**The edit.** In `README.md`, under "Social Media", add this entry in alphabetical order, ignoring case:

```markdown
- [PostJr](https://postjr.com) `https://app.postjr.com/mcp`
  [![PostJr MCP connector](https://glama.ai/mcp/connectors/com.postjr/postjr/badges/score.svg)](https://glama.ai/mcp/connectors/com.postjr/postjr)
  🔐 - Schedule, check and cancel social posts on X, Bluesky, Mastodon, LinkedIn, YouTube Shorts, Discord, Telegram and Slack.
```

The description is 119 characters and ends in a period. The badge URL follows the pattern of the entries already in the list. 🔐 means OAuth. The network list matches /agents on 2026-12-03; update it if networks go live before you submit.

**Pull request title**

> Add PostJr to Social Media

**Pull request body**

> Adds PostJr, a social media scheduler with a hosted MCP server.
>
> - Endpoint: https://app.postjr.com/mcp (Streamable HTTP, answers `initialize`, public sign-up)
> - Auth: OAuth 2.0 with PKCE and dynamic client registration
> - Glama connector: https://glama.ai/mcp/connectors/com.postjr/postjr
> - Page on postjr.com that links to the Glama listing: [URL of the page, after the site change]
> - Tools: 53, none of which generates images, video or audio

## Order of work

1. Done 2026-12-03 (c1637773): the image tools are off the live server and the root metadata answers 200.
2. Add the Glama link to /agents, fix the Glama health check, then open the awesome-remote-mcp-servers pull request.
3. Submit the Grok Bot and Cursor form, then mcp.so and mcpservers.org. Search mcp.directory first.
4. Join the Gemini interest list and publish a Gemini CLI extension.
5. Add Kimi and Gemini sections to /agents. They need no review. Perplexity, Mistral Le Chat and Manus are done.
6. Muse and Composio when the reviewer account exists.
7. HubSpot only if HubSpot users ask for it.

## Status 2026-12-15

- **Claude directory:** the Dec 13 "changes requested" (undescribed send and delete tools) is fixed in the listing: new description naming each publish, send, delete and access tool, a permissions summary, and the five tool names the listing lacked. Resubmitted; "In review". See claude.md.
- **Glama:** signed up as support@postjr.com (sign-in by emailed code). Ownership verified through https://postjr.com/.well-known/glama.json (apps/site/public/.well-known/glama.json; Glama re-checks it daily, keep it published). Health checks still fail with 401: the test profile needs OAuth or an API key from the reviewer workspace. Glama's OAuth popup did not open in the preview browser, and the reviewer password in ~/.postjr/reviewer.txt was thought stale. Checked 2026-12-16: it works in the web sign-in, with no code or 2FA (a raw POST to /api/auth/sign-in/email fails because the browser sends a derived key, not the password). Fixed later on 2026-12-15: the owner authenticated the test profile with OAuth (PostJr's database shows the tokens on jhonra121@gmail.com, the owner's own account, not reviewer@postjr.com); the 11:44 check passed ("Healthy", 2.3 s). The public page still said Unhealthy right after, since it is based on the last checks; confirm it turns Healthy and that Glama refreshes the token past its first expiry.
- **Composio:** toolkit partnership form sent as support@postjr.com ("Application received", reply in 3 to 5 business days).
- **Gemini Connected Apps:** waitlist form sent from jhonra121@gmail.com (the Google account signed in): server-side MCP, Search and Gemini app, public, text only, ready now, category Content creation. Google answers only if selected.
- **Grok Bot / Cursor:** PostJr added as a custom connector on grok.com (account jhonra@icloud.com; OAuth signed in as jhonra121@gmail.com, tokens at 18:08 UTC) and shows Connected. After two "High Demand" refusals on Grok's free tier, a chat test passed: Grok called list_channels and listed the 8 connected accounts. Marketplace form submitted with the tested box ticked, at the owner's request (Juan Martinez, support@postjr.com, handle postjr, Grok Bot and Cursor): "In review", xAI follows up by email. On 2026-12-15 the Grok Marketplace team (marketplace-publishing@anysphere.co) asked for a test login with no email code or 2FA; on 2026-12-16 the reviewer@postjr.com login, the two test accounts and four test prompts were sent from postjrdev@gmail.com (the Gmail offers no support@postjr.com send-as).
- **Meta Muse:** submitted by the owner (login jhonra@icloud.com; contact and support support@postjr.com). Confirmation page: platform.muse.ai/submissions/ad1edc81-0fec-4d46-9657-1d002f30a7a7/confirmation.
