# Telegram

PostJr posts text, one photo, an album of 2 to 10 photos or one video to a Telegram **channel** or **group**, through one PostJr bot on the Bot API. One connected account is one chat: its `external_id` is the chat id, its handle is `@username` (or the title for a private chat), and its display name is the chat's title. Threads and replies are not sent: PostJr posts part 1 only. Polls, stickers, documents, topics, scheduled sends on Telegram's side and reading comments are not built.

The adapter is `packages/providers/src/telegram.ts`; the webhook and the connect flow are `apps/worker/src/telegram.ts`; the fake network is `e2e/fake/telegram.ts`; the end-to-end check is `e2e/specs/telegram.spec.ts`. Facts below were read from Telegram's documentation in November 2026.

## Sources

Official:

- Bot API reference: https://core.telegram.org/bots/api (requests, `setWebhook`, `sendMessage`, `sendPhoto`, `sendVideo`, `sendMediaGroup`, `deleteMessage`, `getChat`, `getChatMember`, `Update`, `ResponseParameters`, "Sending files")
- Bots FAQ (rate limits, broadcasting): https://core.telegram.org/bots/faq
- Deep links (`startchannel`, `startgroup`, `admin=`): https://core.telegram.org/api/links
- Bot features (BotFather, privacy mode): https://core.telegram.org/bots/features

Postiz, read for behaviour only (AGPL-3.0, nothing copied): `libraries/nestjs-libraries/src/integrations/social/telegram.provider.ts` in https://github.com/gitroomhq/postiz-app

## The facts PostJr relies on

- A call is `https://api.telegram.org/bot<token>/<METHOD>` with JSON or multipart. The answer is `{ok, result}` or `{ok: false, error_code, description, parameters}`. `parameters.retry_after` (429) is the seconds to wait; `parameters.migrate_to_chat_id` says a group became a supergroup.
- Updates come by webhook or by `getUpdates`, never both. `setWebhook` takes `url`, `secret_token` (1 to 256 characters of `A-Za-z0-9_-`, sent back as the header `X-Telegram-Bot-Api-Secret-Token`), `allowed_updates` and `drop_pending_updates`. It accepts ports 443, 80, 88 and 8443. A non-2xx answer makes Telegram retry and then give up. Updates wait at most 24 hours.
- An `Update` can hold `message`, `channel_post`, `edited_channel_post` and `my_chat_member` (the bot's own status in a chat changed, for example it was removed).
- `sendMessage` text is 1 to 4096 characters after entity parsing. A photo or video caption, and each album item's caption, is 0 to 1024 characters. `sendMediaGroup` takes 2 to 10 items. PostJr sends no `parse_mode`, so what the person typed is what Telegram shows: `*`, `_` and `<` are not read as markup.
- Uploads (multipart): photos up to 10 MB and other files up to 50 MB. By URL it would be 5 MB and 20 MB, so PostJr uploads the bytes itself.
- `deleteMessage` works only if the message was sent less than 48 hours ago. A bot with the right to post in a channel can delete its own messages there.
- **There is no way to read a message back.** No `getMessage`, no history for a bot, no idempotency key. After a lost answer the only evidence is a webhook update.
- Rate limits (FAQ): about 1 message a second in one chat, at most 20 messages a minute in one group, about 30 messages a second to different chats in a burst. Past that Telegram answers 429. Paid broadcasts allow up to 1,000 a second at 0.1 Star each beyond 30 a second and need 100,000 Stars and 100,000 monthly users; PostJr does not use them. See `docs/abuse-limits.md`.
- Deep links: a channel opens with `https://t.me/<bot>?startchannel&admin=post_messages+edit_messages+delete_messages` (the picker for adding the bot as administrator; a channel link carries no start parameter), a group with `https://t.me/<bot>?startgroup=<code>&admin=delete_messages` (the code, up to 64 base64url characters, arrives as `/start <code>`).
- **`my.telegram.org/apps` is not needed.** It issues `api_id` and `api_hash` for the MTProto client API (apps that sign in as a user). A bot using the Bot API needs only the token from @BotFather. PostJr uses no user account.

## How PostJr connects a chat

Telegram has no sign-in page, so the person proves the chat with a one-time code.

1. In "Add account" the person picks Telegram and presses "Get a code" (`POST /v1/channels/telegram/connect`). PostJr answers a code (30 minutes, one use, kept in `oauth_state`), the bot's @username and the two links above. It also makes sure the bot's webhook points at PostJr.
2. The person adds the bot to the channel or group as an administrator who can post messages (the channel link opens that dialog), then sends `/connect <code>` in the chat. The group link sends `/start <code>` by itself.
3. Telegram delivers that message to `POST /v1/channels/telegram/webhook`. PostJr checks the secret header, finds the code, asks `getChat` and `getChatMember` whether the bot may post there (a channel needs an administrator with `can_post_messages`; a group needs an administrator, a member or a restricted member who may send), spends the code, adds the account, tries to delete the code message and tells open tabs to refetch. A code that is not PostJr's, a chat the bot may not post in, or a second use is ignored without a word in the chat.
4. **Choosing one or more chats**: each chat is its own account and its own code, so the person repeats the steps for every channel or group. The code is bound to the workspace that asked for it.
5. **Reconnect** (the bot was removed, or lost the right to post): "Reconnect account" asks for a code with the account's id. The code connects only the same chat; a different chat is ignored and the account stays as it was.

The webhook knows a bot was removed from `my_chat_member` (status `left` or `kicked`) and sets the account to "needs reconnecting" at once. A removal Telegram never announced is found when a post fails with 403 or "chat not found", or at the daily health check (`getChat` and `getChatMember`).

## What a post is

- Text only: `sendMessage`, 1 to 4096 characters.
- One photo: `sendPhoto`, the text as its caption (up to 1024).
- 2 to 10 photos: one `sendMediaGroup`, the text as the first item's caption (up to 1024). Each photo becomes its own message. PostJr's link and delete handle all of them.
- One video: `sendVideo` with `supports_streaming`, width, height and duration from the upload, the text as its caption (up to 1024). The file is streamed from storage, never held whole.
- A caption over 1024 characters is refused when scheduling ("Telegram allows 1024 characters; this has 1025." or "... with a video"). The fix leads: shorten the text. Telegram would refuse it with `message caption is too long`.
- Photos are limited to 10 MB, shapes 1:20 to 20:1; videos to 50 MB.
- The link is `https://t.me/<username>/<message id>` for a public chat and `https://t.me/c/<id>/<message id>` for a private one (opens only for members). `external_id` of the copy holds the message ids joined by commas.

## Publishing, unknown outcomes and the state machine

The adapter follows `docs/state-machines/publishing.md`:

- Before the call it saves `{chatId}` as the provider reference, so a lost answer is a copy that may have posted.
- A timeout, a cut-off body or a 5xx is `Ambiguous`: the copy becomes **unconfirmed** and is never sent again blindly.
- A 429 is `RateLimited`: the copy goes back to scheduled, due after `retry_after` seconds, and the wait does not spend its attempts. A rate limit means nothing was sent.
- 401 (the bot's token refused), 403, "chat not found", "bot was kicked", "not enough rights" and a group that moved are `Unauthorized`: the account needs reconnecting, with the message "PostJr's bot can no longer post in this chat. Add it as an administrator who can post messages, then connect the chat again."
- Any other 400 is `Rejected` with a message that says what to change (`fixFor` in the adapter); the copy is marked content-rejected and is not retried unchanged.

**Reconcile.** Telegram offers no lookup, so the lookup is the webhook. The webhook stores every message and channel post it is delivered for a chat that has an active PostJr account in `telegram_post` (chat id, message id, album id, a SHA-256 of the text or caption, and the message's time), for 7 days; no one's words are kept. A reconcile finds a message in the chat since the attempt began (minus 60 seconds for clock differences) whose text hash matches; found is `Found` with the album's ids, and the copy is published.

Whether Telegram delivers a bot's own channel posts back to its webhook is not stated in the documentation PostJr was built from. If it does not, nothing is ever found and the copy stays unconfirmed. That is the safe side: **reconcile never answers `Absent`**, so a copy that may or may not have posted is not sent a second time. It waits as unconfirmed (the owner sees "Telegram cannot say whether the message was posted. Check the chat."), is looked at again every 6 hours, and fails after 48 hours as `unconfirmed_expired`. Check this on the first real post (see "Checks after the first real post").

## Deleting

PostJr deletes each message of a copy with `deleteMessage`. A message already gone counts as deleted. **Telegram lets a bot delete a message only within 48 hours of sending it**; after that the copy's deletion fails with "Telegram lets a bot delete a message only within 48 hours of sending it. Delete it in Telegram." and the person deletes it in the app. The composer and the Accounts page do not hide this: the message is shown on the failed deletion.

## How Postiz does it, and where PostJr differs

Postiz (`telegram.provider.ts`) uses one shared bot (`TELEGRAM_TOKEN`) through `node-telegram-bot-api` and:

- connects by **polling `getUpdates`** for `/connect <word>` in a `message` or `channel_post`, then calls `getChat` and `getChatMember` to check the bot is an administrator, deletes the command and posts "Connection Successful" (deleted after 10 seconds);
- identifies the chat by `chat.username` or `chat.id`;
- sends HTML (`parse_mode`) after stripping the editor's markup to `u`, `strong`, `p` (as bold), at most 4096 characters;
- classifies each upload by mime as photo, video or document, sends one media with its text as caption, and more than one as `sendMediaGroup` in chunks of 10 with the caption on the first;
- builds the post URL from `https://t.me/<username>/<message id>` or `c/<id>`;
- treats a 400 as a permanent error; has no delete and no reconcile.

PostJr differs on purpose:

- A **webhook with `secret_token`**, the way Telegram recommends, instead of polling `getUpdates` (polling and a webhook cannot be used together, and polling needs a loop). The same webhook feeds the reconcile.
- **No `parse_mode`**: the text goes out as typed.
- **The 1024-character caption** is checked before sending; Postiz lets Telegram refuse it.
- **Reconcile and an honest "unconfirmed"** after a lost answer, where Postiz has no recovery.
- **Delete** within Telegram's 48 hours, with an explanation after.
- **Private chats** have no username; PostJr names them by title and links by id, and says that the link opens only for members.
- PostJr does not send documents (Postiz's fallback for a file that is neither photo nor video) and does not post an album with mixed media.

## What the owner sets up (once)

1. In Telegram, open @BotFather and send `/newbot`. Give the bot a name and a username that ends in `bot` (for example `PostJr` and `postjr_bot`). BotFather answers the **token**. No app review, no approval and no redirect URI exist for the Bot API.
2. Optional in BotFather: `/setuserpic` and `/setdescription` so owners recognise the bot; `/setjoingroups` leave **enabled** (people add the bot to groups). Group privacy can stay at its default: the bot reads `/start <code>` and `/connect <code>` because they are commands sent to it. If a group's messages are not delivered, send `/setprivacy` and choose **Disable**.
3. Make up a webhook secret: 1 to 256 characters of `A-Z a-z 0-9 _ -`, for example `openssl rand -hex 32`.
4. Put both in the deploy's environment (the owner's `.env.prod`; names in `.env.example` and `infra/alchemy/alchemy.run.ts`):
   - `TELEGRAM_BOT_TOKEN` is the token from BotFather.
   - `TELEGRAM_WEBHOOK_SECRET` is the secret from step 3.

   Without both, Telegram is absent from "Add an account" and `GET /v1/health` reports `networks.telegram: false`.
5. The webhook address is `https://app.postjr.com/v1/channels/telegram/webhook`. PostJr registers it itself: each time someone presses "Get a code" and on every daily maintenance run it calls `getWebhookInfo` and, when the address differs, `setWebhook` with the secret and `allowed_updates` of `message`, `channel_post` and `my_chat_member`. To do it by hand once after the first deploy:

   ```
   curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
     --data-urlencode "url=https://app.postjr.com/v1/channels/telegram/webhook" \
     --data-urlencode "secret_token=<TELEGRAM_WEBHOOK_SECRET>" \
     --data-urlencode 'allowed_updates=["message","channel_post","my_chat_member"]'
   ```

   `getWebhookInfo` shows the address and the last error. Port 443 is what Cloudflare serves.
6. Do **not** use `my.telegram.org/apps`; the Bot API does not use `api_id` and `api_hash`.

## What the person does, per chat

Channel: add `@<bot>` as an administrator with "Post messages" (the "for a channel" link in the sheet opens the dialog; "Edit messages" and "Delete messages" let it remove a post and the code), then send `/connect <code>` in the channel. Group: open "for a group", pick the group, confirm. The bot needs no right beyond being a member who may send; "Delete messages" lets PostJr take the code message out.

## Checks after the first real post

1. Connect a test channel and post text, a photo, an album and a video. Open each message in Telegram.
2. Telegram's answer cannot be cut on purpose, so look at `telegram_post` in D1 after a normal post: if the bot's own channel posts never appear there, Telegram does not deliver them to the bot, and a lost answer can only expire (see "Reconcile"). Decide then whether to accept that.
3. Send 25 messages to one group in a minute and confirm PostJr waits (429 with `retry_after`) instead of failing.

## What the fake network checks

`e2e/fake/telegram.ts` answers the Bot API under `/telegram/bot<token>/` and plays Telegram itself: chats, the bot's place in them, and webhook deliveries with the secret header. It refuses a text over 4096 characters, a caption over 1024, an album outside 2 to 10, a bot that may not post, a message older than 48 hours on `deleteMessage`, and a call with a wrong token. `e2e/specs/telegram.spec.ts` covers connect (secret, wrong chat, spent and unknown codes), plain-text sends, each media method, limits, a refusal, a rate limit, a lost answer settled by the webhook and one that stays unconfirmed, delete, a removed bot and reconnect, and screenshots at 1440 and 390 in `e2e/results/telegram/`.
