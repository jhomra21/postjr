# Slack

PostJr posts text and images to a Slack channel as the PostJr app, at the time the person chose. One PostJr account is one Slack channel. The person signs a workspace in once, ticks the channels they want, and each one becomes an account. Later parts of a thread are replies in the first message's thread. Direct messages, Slack Connect invitations, scheduled messages on Slack's side, reactions, edits, video and non-image files are not built.

The adapter is `packages/providers/src/slack.ts`; the fake network is `e2e/fake/slack.ts`; the end-to-end check is `e2e/specs/slack.spec.ts`. Facts below were read from Slack's documentation (docs.slack.dev) and from Postiz's Slack provider in November 2026. Every page of docs.slack.dev can be read as Markdown by adding `.md` to its address, which is how they were fetched.

## Slack's agent skills

Slack publishes skills for coding agents. The index is <https://docs.slack.dev/.well-known/skills/index.json> (the folder address `/.well-known/skills/` returns 404). They were fetched and read, not installed; the installer steps in <https://docs.slack.dev/agent-setup/prompt.md> were not followed. The index lists `block-kit`, `create-slack-app`, `deploy-slack-app`, `slack-api`, `slack-cli`, `slack-docs`, `slack-messaging`, `slack-search` and `test-slack-app`. None is about OAuth distribution, scopes, file uploads or rate limits alone; `slack-api` covers them by pointing to the method and guide pages cited below.

- `slack-api` (<https://docs.slack.dev/.well-known/skills/slack-api/SKILL.md>): read each method's contract (scopes, token type, rate tier) from `https://docs.slack.dev/reference/methods/<method>.md`; always check the top-level `ok`; `missing_scope` carries `needed` and `provided`; `files.upload` is deprecated in favour of the external upload flow; honour `Retry-After` on 429 and never loop tightly; paginate with `response_metadata.next_cursor`. PostJr does each of these.
- `block-kit` (<https://docs.slack.dev/.well-known/skills/block-kit/SKILL.md>, `references/design-principles.md`): a message needs a top-level `text` fallback; `mrkdwn` is `*bold*`, and the `markdown` block does not keep its `block_id`, so PostJr uses a `section` with `mrkdwn` (its `block_id` carries the lost-answer marker); images need descriptive `alt_text`; 50 blocks per message. `blocks.validate` checks shape only and needs no token; PostJr's payload (a `section` with a custom `block_id`, then an image block with `slack_file`) returned `ok: true` on 15 November 2026.
- `slack-messaging` (<https://docs.slack.dev/.well-known/skills/slack-messaging/SKILL.md>) covers the Slack MCP message tools, which use standard markdown. It does not apply to bot-token posting through the Web API.
- `slack-docs` (<https://docs.slack.dev/.well-known/skills/slack-docs/SKILL.md>): where the docs live (`.md` pages, `/llms.txt`).

## What PostJr does

| Person does | PostJr does |
| --- | --- |
| Presses Connect Slack | Sends them to `https://slack.com/oauth/v2/authorize` with the bot scopes below and a one-use `state`. |
| Approves the app in a workspace | Trades the code at `oauth.v2.access`, lists the channels it can post in (`conversations.list`), and asks which to connect. Nothing is an account until the person chooses; the choice lasts 10 minutes. |
| Ticks channels | Makes one account per channel: `external_id` is the channel id, `handle` is `#channel`, `display_name` is the workspace's name. Every account of a workspace shares its bot token. |
| Schedules a post | Uploads each image as a private file of the app, then sends one `chat.postMessage` with a text block and one image block per image. |
| Adds thread parts | Sends each as a reply with `thread_ts` set to the first message's `ts`. |
| Deletes from the network | Calls `chat.delete`. A message that is already gone (`message_not_found`) counts as deleted. |

Text is sent as `mrkdwn` with `&`, `<` and `>` escaped, so a post can never mention `@channel` or open a link by accident; `*bold*`, `_italic_` and `` `code` `` still format. The limit PostJr checks is 3,000 characters, the most a text block holds. Up to 10 PNG, JPEG or GIF images of at most 20 MB each; each takes alt text, which Slack requires for an image block. There is no video.

## Facts and where they come from

Rate limits (<https://docs.slack.dev/apis/web-api/rate-limits>):

- Limits are per method, per workspace, per app. A burst is allowed, and a 429 carries `Retry-After` in seconds.
- `chat.postMessage` is "special": about one message a second per channel with short bursts, and a few hundred a minute per workspace. `conversations.list` is Tier 2 (20+ a minute); `chat.delete` Tier 3; the `files.*` upload methods Tier 4; `oauth.v2.access` 600 a minute.
- Since 29 May 2025, apps distributed commercially that are not in the Marketplace get **1 request a minute and 15 messages per request** on `conversations.history` and `conversations.replies`, for new installs (<https://docs.slack.dev/changelog/2025/05/29/rate-limit-changes-for-non-marketplace-apps>). Internal customer-built apps are not affected. PostJr is a commercial app, so this applies to it until it is listed.

Posting (<https://docs.slack.dev/reference/methods/chat.postMessage>):

- Scope `chat:write`. A public channel the app has not joined also needs `chat:write.public`; a private channel needs the app invited (`/invite @PostJr`).
- Slack recommends at most 4,000 characters of `text` and cuts at 40,000; a section block's text holds 3,000. `thread_ts` makes a reply. The answer is `{ok, channel, ts, message}`.
- There is no idempotency key. A lost answer cannot be replayed safely, which is why PostJr marks the message and looks for it (below).
- Errors come as **HTTP 200 with `{ok: false, error}`**, except a rate limit (429). The adapter reads the body of every answer.
- `chat.delete` with a bot token removes only that bot's messages (<https://docs.slack.dev/reference/methods/chat.delete>).

Files (<https://docs.slack.dev/reference/methods/files.getUploadURLExternal>, <https://docs.slack.dev/reference/methods/files.completeUploadExternal>): `files.upload` is gone; the way is a ticket (`filename`, `length`, optional `alt_txt`), a POST of the bytes to the returned URL, then one `files.completeUploadExternal` (it can be called once per file). Without `channel_id` the file stays private, and PostJr shows it through an image block with `slack_file` (<https://docs.slack.dev/reference/block-kit/blocks/image-block>: PNG, JPEG, GIF; `alt_text` required, up to 2,000 characters).

Reading (<https://docs.slack.dev/reference/methods/conversations.history>): needs `channels:history` for public and `groups:history` for private channels. Slack's Marketplace rules say broad `*:history` scopes get an enhanced review and are unlikely to be approved without a clear need (<https://docs.slack.dev/slack-marketplace/slack-marketplace-app-guidelines-and-requirements>).

Install (<https://docs.slack.dev/authentication/installing-with-oauth>, <https://docs.slack.dev/reference/methods/oauth.v2.access>): `oauth.v2.access` takes Basic auth with the client id and secret and answers `access_token` (`xoxb-`), `bot_user_id`, `scope` and `team {id, name}`. The `state` must be checked. A code expires in 10 minutes. Bot tokens do not expire unless token rotation is on. An app that is not distributed installs only on its own workspace (`invalid_team_for_non_distributed_app`). Uninstalling revokes the token (`token_revoked`, `account_inactive`).

Distribution and policy (<https://docs.slack.dev/slack-marketplace/slack-marketplace-app-guidelines-and-requirements>, <https://docs.slack.dev/developer-policy>): the Marketplace is the intended route for commercial distribution. It asks for a privacy policy, a support page that answers in two business days, a landing page, an icon, 1600×1000 screenshots, least-privilege scopes each with a reason, no posting to #general by default, no joining every channel, no impersonating users, and at least 10 active workspaces and 20 monthly active users before a listing. The developer policy forbids training language models on Slack data, contacting users from Slack data, and keeping data after an uninstall (delete within 14 business days). PostJr uses no Event Subscriptions, Interactivity or slash commands, so it needs no request signing and no signing secret.

Agent guidance (<https://docs.slack.dev/llms.txt>) points at the Web API docs above, the AI apps and agents pages, and the Slack MCP server. None of it changes how a scheduler posts: the Web API with a bot token is the supported route; the MCP server is for agents that read a person's Slack, not for an app that posts on a schedule.

## Scopes and why

PostJr asks for these bot scopes, on one consent page:

| Scope | Why |
| --- | --- |
| `chat:write` | Post and delete its own messages. |
| `chat:write.public` | Post to a public channel without joining it, so PostJr never joins channels on its own. |
| `files:write` | Upload the images. |
| `channels:read` | List the public channels to choose from, and read a channel's name and whether it is archived. |
| `groups:read` | List the private channels the app was invited to. |
| `channels:history`, `groups:history` | **Only to find a message whose answer was lost**, so it is never posted twice. |

`chat:write.customize` (changing the name and picture per message) is not asked for: messages are from the PostJr app, and a message sent that way cannot be deleted with `chat.delete`.

PostJr refuses a consent that lacks `chat:write`, `files:write` or `channels:read` (it asks the person to connect again and allow them). It does not refuse for the history scopes, so a workspace admin who removes them still gets posts; only the lost-answer lookup stops working (the copy then waits as unconfirmed, for the owner, and is never re-sent).

**The history scopes are the one open risk.** They are the only scopes Slack's review is likely to question, and an app outside the Marketplace may read at most 15 messages a minute that way. The lookup needs only the newest few messages of one channel, once, so the 15-message window is enough. If Slack refuses the scopes in review, remove `channels:history` and `groups:history` from `SCOPES` in `packages/providers/src/slack.ts`: publishing is unchanged, and a lost answer is left to the owner, as it is for LinkedIn.

## How a lost answer is settled

The state machine is `docs/state-machines/publishing.md`. Before `chat.postMessage`, PostJr saves a reference for the attempt. The message's first block carries `block_id = "postjr-<idempotency key>"`, which Slack keeps. If the answer is lost, the copy is unconfirmed and never sent blindly again; after the settle wait the adapter reads the channel's newest 15 messages since the attempt began (`conversations.replies` for a thread part) and looks for that `block_id`. Found: the copy is published with that message's `ts` and permalink. Not found: it is treated as not posted and sent again. If the read fails or the scope is missing, the copy stays for the owner.

A rate limit (429 or `ratelimited`) is never a failure: the copy goes back to scheduled, due at `Retry-After`, and the wait does not spend its attempts.

What a refusal says (the composer leads with the fix): too long or unreadable text, a workspace that blocks files or this file type, a channel that takes only threads or is read-only, or an archived channel each get a sentence that says what to change. Slack's `channel_not_found` and `not_in_channel` say to invite the app with `/invite @PostJr`. A token Slack no longer accepts (`token_revoked`, `account_inactive`, `invalid_auth`, `missing_scope`) is `Unauthorized`: the copy fails, every channel of that workspace is marked "needs reconnecting", and one Reconnect renews the token for all of them.

## What Postiz does, and where PostJr differs

Read from `libraries/nestjs-libraries/src/integrations/social/slack.provider.ts` in Postiz (AGPL-3.0). Behaviour only; no code was used.

| | Postiz | PostJr |
| --- | --- | --- |
| Account | One integration per workspace; the channel is chosen per post. | One account per channel, chosen at connect. |
| Scopes | `channels:read`, `chat:write`, `users:read`, `channels:join`, `chat:write.customize`. | The scopes above. No `channels:join`, no `chat:write.customize`, no `users:read`. |
| Channels | Lists public channels only (no `groups:read`). | Public channels and private ones the app was invited to. |
| Joining | Calls `conversations.join` before posting. | Never joins; uses `chat:write.public`. |
| Sender | Impersonates the integration's name and picture (`username`, `icon_url`). | The PostJr app. Nothing is impersonated, and every message can be deleted. |
| Images | Image blocks with a **public `image_url`**, so the picture must be reachable on the web. | Files uploaded with the current upload methods and shown with `slack_file`, so private PostJr media works. |
| Video | Refused ("No video support"). | Not sent. |
| Threads | `thread_ts` from the last comment or post. | `thread_ts` from the first message. |
| Errors | Reads `ok: false`; `invalid_auth`, `token_revoked`, `token_expired`, `account_inactive` ask to refresh or reconnect; `ratelimited` is a generic error. | Same reading, with a typed outcome per error, waiting on `ratelimited`. |
| Lost answers | None. A reported bug, "Slack integration persists posts but never delivered" (issue #2019), was a missing check of `ok: false`. | Marker plus history lookup; never resent blindly. |
| Token | Treated as a 100-year token; no refresh. | Same: bot tokens do not expire. A rotation-enabled app is refused. |

Where Postiz and the official docs disagree, PostJr follows the docs: Postiz's public-URL images and `channels:join` avoid the file-upload methods and posting rules the docs now describe, but they do not work for media PostJr keeps private, and joining channels unasked is something Slack's Marketplace guidelines reject.

## What the owner sets up (once, in Slack)

1. Go to <https://api.slack.com/apps> and choose **Create New App** > **From scratch**. Name it `PostJr` and pick the owner's own workspace as the development workspace. (A manifest is not needed.)
2. **Basic Information** > **Display Information**: upload the PostJr icon, write the short and long descriptions, background colour.
3. **OAuth & Permissions** > **Redirect URLs** > Add New Redirect URL, exactly `https://app.postjr.com/v1/channels/oauth/slack/callback`, and Save URLs.
4. Same page > **Scopes** > **Bot Token Scopes**: add `chat:write`, `chat:write.public`, `files:write`, `channels:read`, `groups:read`, `channels:history`, `groups:history`. Add no User Token Scopes. The authorize URL asks for exactly these seven, so an app created from a manifest must list the same seven (the first five alone are enough to post; without the two history scopes, change `SCOPES` in `slack.ts` to match and a lost answer is left to the owner).
5. Leave **Token Rotation** (OAuth & Permissions) **off**. PostJr does not refresh tokens and refuses an app that has rotation on.
6. Do **not** turn on Event Subscriptions, Interactivity or slash commands. PostJr has no inbound Slack endpoint, so there is no webhook URL or signing secret to set.
7. **Manage Distribution** (Basic Information) > complete the checklist (the redirect URL, no hard-coded secrets) and **Activate Public Distribution**. Until this is on, the app installs only on the owner's workspace.
8. **Basic Information** > **App Credentials**: copy the **Client ID** and **Client Secret**. Put them in the deploy's environment (the owner's `.env.prod`) as `SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET`, the names in `.env.example` and `infra/alchemy/alchemy.run.ts`. Without both, Slack is absent from "Add an account" and `GET /v1/health` reports `networks.slack: false`. (The Signing Secret is not used.)
9. Install the app on the owner's own workspace (**Install App**) and check one real post: connect Slack in PostJr, tick a channel, post with an image, open it in Slack, and delete it from PostJr.
10. **Submit to the Slack Marketplace** (**Submit to Slack Marketplace** in the app's settings, after the app's listing is filled in). Slack asks for: a privacy policy and terms URL (PostJr's), a support page or address that answers within two business days, a landing page (the site page `/schedule-slack-posts`), the icon, 1600×1000 screenshots (the composer with a Slack preview and the channel picker), a reason for each scope (the table above), and the points the guidelines check: PostJr never joins channels, never impersonates a person and never posts to #general unless the person chose it. Slack lists an app only with 10 active workspaces and 20 monthly active users; until then the 1-request-a-minute limit on reading applies.
11. After approval, set the site's Slack page to live: remove `soon` and `waitingOn` from the Slack entry in `apps/site/src/network-pages.ts`, and move Slack up among the live networks in `apps/site/src/networks.ts` (the home page lists the first five as live).

Slack's review can ask to drop the history scopes; see the risk above.

## Not verified against a real workspace

- That an image block with `slack_file` of a file completed without `channel_id` renders for everyone in the channel. Slack's docs say an image block takes `slack_file` and that a file without a channel stays private to the app; they do not say who sees it. The first real post (step 9) settles it. If it does not render, change `uploadImage` to pass `channel_id` and the message's `thread_ts` to `files.completeUploadExternal` with `blocks`, which posts the message and the files in one call, and move the marker to that call.
- Whether Slack keeps a custom `block_id` on a section block in `conversations.history`. The docs describe `block_id` as a block's identifier and say it is returned; check it in step 9 with a forced lost answer.
- A free workspace's 90-day history cap does not matter for a lookup of the newest messages.

## Not covered

Direct messages, Slack Connect channels the app is not in, user tokens, Enterprise Grid org-wide installs (refused with a message to choose one workspace), edits, scheduled messages on Slack's side (`chat.scheduleMessage`), reactions, video and non-image files.
