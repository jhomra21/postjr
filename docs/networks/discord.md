# Discord

PostJr posts a message (text, with up to 10 images or one video) to a text or announcement channel of a Discord server, as the PostJr bot. One connected account is one channel: its handle is `#channel`, its display name the server's name. Connecting a server lets the owner choose one or more of its channels, and each becomes an account. Later parts of a thread are sent as replies, each to the part before it. Embeds, polls, components, threads and forum posts, crossposting and reactions are not built.

The adapter is `packages/providers/src/discord.ts`; the connect and channel choice are `apps/worker/src/discord.ts`; the fake network is `e2e/fake/discord.ts`; the end-to-end check is `e2e/specs/discord.spec.ts`. Facts below were read from Discord's documentation (docs.discord.com/developers) in November 2026.

## What the owner sets up (once, in the Discord developer portal)

The app already exists: https://discord.com/developers/applications/1571568820479332503

1. **General Information**: set the name ("PostJr"), icon, description, and the privacy policy and terms of service URLs. Copy the **Application ID**: it is `DISCORD_CLIENT_ID`. PostJr also reads the app's own messages with it, because the bot's user id equals the application id.
2. **OAuth2**: copy the **Client Secret** (`DISCORD_CLIENT_SECRET`; reset it if it was ever shown). Under Redirects add exactly `https://app.postjr.com/v1/channels/oauth/discord/callback`.
3. **Installation**: Install Contexts: tick **Guild Install**, untick User Install. Default Install Settings, Guild Install: scopes `bot`, permissions **View Channels, Send Messages, Embed Links, Attach Files, Read Message History** (permissions integer `117760`). PostJr sends the same scopes and permissions in its own link, so these are only the defaults.
4. **Bot**: turn **Public Bot** on (otherwise only the app's owner can add the bot to a server, and no customer can connect). Reset and copy the **Token**: it is `DISCORD_BOT_TOKEN`. Leave every Privileged Gateway Intent off: PostJr uses the REST API only, never the Gateway, so it needs no Message Content, Server Members or Presence intent. Leave "Requires OAuth2 Code Grant" off; it is not needed (see "Connect").
5. Set the three secrets in the deploy's environment (the owner's `.env.prod`) so alchemy passes them to the Worker: `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN` (names in `.env.example` and `infra/alchemy/alchemy.run.ts`). Without all three, Discord is absent from "Add an account" and `GET /v1/health` reports `networks.discord: false`.
6. **Verification.** An unverified app can be in at most 100 servers. Before that, apply under Bot > "Verify" (Discord asks for identity and the app's details). A privileged intent is not needed, so verification is not held up by an intent review. No webhook URL, interactions endpoint or event webhook is used; leave them empty.
7. Until the owner's app is ready for customers, the site page `/schedule-discord-posts` says "Coming Soon" (`apps/site/src/network-pages.ts`, `soon: true`). Remove that flag when Discord approves.

## Connect

Discord's "advanced bot authorization" (https://docs.discord.com/developers/topics/oauth2): the link is `https://discord.com/oauth2/authorize?client_id=…&scope=bot identify&permissions=117760&integration_type=0&response_type=code&redirect_uri=…&state=…`. A link with only `scope=bot` has no redirect, so PostJr would never learn which server the bot joined. Adding any other scope (`identify`) makes `response_type=code` required and sends the browser to the registered redirect with `code`, `state`, `guild_id` and `permissions`.

- The server picker is Discord's: the person chooses a server where they can manage the server, and approves the five permissions.
- `guild_id` on the redirect is only a hint (Discord says so). PostJr exchanges the code at `POST /api/v10/oauth2/token` and takes the `guild` object from the answer. The user's access token in that answer is never stored.
- The code exchange proves the person approved this installation. It does not prove they are still a server manager later; "Requires OAuth2 Code Grant" would add a check at Discord's side and is not used.
- Then PostJr lists the server's channels with the bot token (`GET /api/v10/guilds/{id}/channels`) and shows a dialog: the text (type 0) and announcement (type 5) channels, with the ones already connected marked. Voice, stage, forum, media and category channels are not offered. Each channel the owner ticks becomes an account. Starting on 16 Nov 2026 Discord omits channels the bot cannot view from that list; a channel missing here needs View Channel for the bot's role.
- The choice is held for 10 minutes under an unguessable token in the address (`discordPick`) in the `oauth_state` table, tied to the workspace. It holds no secret.
- Reconnect repeats the same steps. A channel that needs reconnecting is not shown as connected, so choosing it again makes it active.
- No token is saved per account except the channel facts (server id, channel id and names). The bot token is the Worker's secret.

## Posting

`POST /api/v10/channels/{id}/messages` (https://docs.discord.com/developers/resources/message#create-message).

- `content` up to **2000 characters**. PostJr refuses longer text when scheduling ("Discord allows 2000 characters; this has 2001."). Nitro's 4000-character limit applies to people, not to bots.
- Files: up to 10 per message, as `multipart/form-data` with `payload_json` and `files[n]`; the `attachments` array carries each file's `filename` and `description` (the alt text, up to 1024 characters). Discord's default file size is **20 MiB per file** with a **25 MiB** request (reference.md and the message page). PostJr allows images up to 2 MiB each (so ten fit in a request) and one video up to 20 MB. It does not resize.
- `allowed_mentions: {"parse": []}` always: text containing `@everyone`, `@here`, a role or a user does not ping anyone.
- `nonce` (a random 25-character string) with `enforce_nonce: true`: "if another message was created by the same author with the same nonce, that message will be returned and no new message will be created" (Discord). PostJr saves the nonce before the call, so a retry cannot post twice.
- Replies: each later part answers the message before it with `message_reference: {message_id, fail_if_not_exists: true}`; this needs Read Message History, which is in the permission set.
- The message address is `https://discord.com/channels/{guild}/{channel}/{message}`.
- Messages are not crossposted from announcement channels; the owner can do that in Discord.

## Rate limits and errors

(https://docs.discord.com/developers/topics/rate-limits)

- Limits are per route and per channel (`X-RateLimit-Bucket`, `-Remaining`, `-Reset-After`), plus 50 requests a second per bot. A `429` carries `Retry-After` and `{message, retry_after, global}`; `retry_after` is seconds with decimals.
- A 429 is never a failure: the copy waits the time given and does not spend its attempts, and says "Discord's limit for this channel is reached; PostJr tries again in N seconds." (or "…for all of PostJr's bot" for a global one).
- Invalid requests (401, 403, 429 other than the shared scope) count against 10,000 in 10 minutes per IP; past that, Cloudflare blocks the address. PostJr stops using a channel the bot has lost instead of retrying it.
- 401: the bot token is refused (the secret is wrong). `50001` Missing Access and `10003` Unknown Channel: the bot was removed from the server or lost the channel: the account is set to "needs reconnecting" and the copy fails with `unauthorized` ("PostJr's bot can no longer see this channel. Add the bot to the server again and choose the channel."). `50013` Missing Permissions: the refusal tells the owner to give the bot's role Send Messages, Attach Files and Embed Links in that channel. `40005`: files too large. `50035`: the form was invalid, with Discord's field and reason in the message. 5xx and a lost answer are unknown outcomes.
- No per-workspace daily cap is added in `docs/abuse-limits.md`: Discord's limits are per channel and per route, not one small quota shared by every PostJr user (unlike YouTube's daily uploads, which all workspaces share). A single account's 100 posts a day (`POSTS_PER_DAY`) is PostJr's own guard.

## Unknown outcomes

If the answer to the create call is lost, or Discord answers 5xx, the copy is "unconfirmed" and is never sent again blindly. A later look reads the channel (`GET /channels/{id}/messages?limit=100`, needs View Channel and Read Message History) and looks for the message by its nonce, or by being the app's own message with the same text, sent no earlier than a minute before the try began and, for a reply, answering the same message. Found: the copy is published with its address. Not found after the settle wait: it is treated as not posted. The read failing leaves it for the owner (`docs/state-machines/publishing.md`).

Reading the app's own messages needs no Message Content intent: Discord returns `content` for messages the app itself sent even without it (https://docs.discord.com/developers/events/gateway).

## Delete

"Delete from the network" calls `DELETE /channels/{id}/messages/{id}` (204). A bot may delete its own messages with no extra permission. A message already gone (404, `10008`) counts as deleted.

## Policy

Discord Developer Policy (https://discord.com/developers/docs/policies-and-agreements/developer-policy, effective 8 July 2024). What applies to PostJr:

- Do not act on a person's or a server's behalf without permission: PostJr posts only what the owner wrote, only to channels the owner chose in a server where they approved the bot.
- Do not "automate messages to be sent for the purpose of maintaining activity in a Discord server": PostJr sends scheduled posts the owner wrote; it does not fill a server with generated activity.
- Do not use message content from the API to train machine-learning or AI models, and do not scrape or mine: PostJr reads only the recent messages of channels it posts in, only to find its own message after a lost answer, and does not store them.
- Use API data only for the functionality shown to the person; do not circumvent API limits (Discord can set and change them).
- Discord's Developer Terms of Service (support-dev.discord.com article 8562894815383) could not be fetched from a script (Cloudflare block). They were not read for this change; the owner should read them before launch.
- No guidance specific to AI agents or LLM clients was found. Discord publishes `llms.txt` and per-page Markdown for its documentation, but no rules on agent-written posts. PostJr's posts are written by the owner or by an agent the owner controls, and the policy above applies the same way.
- Discord has no review step for sending messages. It has the 100-server verification above; a bot that serves more servers than that needs it.

## How Postiz does it (behaviour only, no code copied)

Postiz is AGPL-3.0; this describes what its Discord provider does (`discord.provider.ts`, main branch).

| | Postiz | PostJr |
| --- | --- | --- |
| Account | the server (guild); the channel is chosen per post | one account per channel |
| Scopes | `bot identify guilds` | `bot identify` (no guild list needed: the guild comes with the code exchange) |
| Permissions | `377957124096` (a large set, including thread permissions) | `117760` (five permissions) |
| Channels | lists types 0, 5 and 15 | types 0 and 5 |
| Files | multipart `payload_json` + `files[i]` | the same |
| Length | 1980 | 2000, as the docs say |
| Replies | creates a public thread from the first message and posts the comments in it | replies with `message_reference` in the channel, no thread |
| Idempotence | none | `nonce` + `enforce_nonce`, and a look by nonce after a lost answer |
| Errors | maps 50001, 50013, 10003, 40005 and 20028 | the same, and a 429 waits without spending attempts |
| Checks status | a 403 was once reported as published, with a link ending `/undefined` (postiz-app#2017) | every status is checked; a refusal is a failure with its reason |

Where the two differ in a fact (message length: Postiz stops at 1980, Discord says 2000; scopes: Postiz asks for `guilds`, which the code exchange makes unnecessary) PostJr follows Discord's documentation.

## Owner's assumption that differs from the documentation

The owner expected 25 MiB per attachment. Discord's documentation says 25 MiB is the whole request and 20 MiB the default per file. PostJr follows the documentation.

## Not covered

Embeds, polls, buttons, threads and forum channels, crossposting, editing a sent message, reactions, direct messages, slash commands, scheduled events, and analytics.
