# YouTube Shorts

PostJr uploads one vertical or square video of up to 3 minutes to a connected channel with `videos.insert`. YouTube has no Shorts API: a video is a Short when it is vertical or square and 3 minutes or shorter, and YouTube decides that itself. PostJr does not add `#Shorts`. Long videos, playlists, comments, community posts and analytics are not built.

The adapter is `packages/providers/src/youtube.ts`; the fake network is `e2e/fake/youtube.ts`; the end-to-end check is `e2e/specs/youtube.spec.ts`. Facts below were read from Google's documentation in November 2026.

## What the owner sets up (once, in Google Cloud)

1. Create a Google Cloud project (console.cloud.google.com), for example "PostJr".
2. APIs & Services > Library: enable **YouTube Data API v3**.
3. APIs & Services > OAuth consent screen: user type External, app name, support and developer emails, the PostJr privacy policy and terms URLs, and the authorized domain `postjr.com`. Add the scope `https://www.googleapis.com/auth/youtube`.
4. APIs & Services > Credentials > Create credentials > OAuth client ID, type **Web application**. Authorized redirect URI, exactly: `https://app.postjr.com/v1/channels/oauth/youtube/callback`. Copy the client ID and secret.
5. Set the two secrets in the deploy's environment (the owner's `.env.prod`) so alchemy passes them to the Worker: `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET` (names in `.env.example` and `infra/alchemy/alchemy.run.ts`). Without both, YouTube Shorts is absent from "Add an account" (`GET /v1/health` reports `networks.youtube: false`).
6. **Submit the app for verification** (OAuth consent screen > Publish app > Prepare for verification). The `youtube` scope is sensitive. Until Google verifies the app it stays in "Testing": only listed test users can connect, and their grants expire after 7 days. Verification needs a demo video of the consent flow and of an upload, and the scope justification below.
7. **Request the YouTube API Services compliance audit** (the YouTube API Services Audit and Quota Extension form). It is what lifts the project's upload allowance, and Google's rules tie it to public visibility (see "Visibility and quota").

Scope justification for the form: PostJr uploads the video the person scheduled to their own channel (`videos.insert`), reads their channel's name, handle and picture to show which account is connected (`channels.list`), looks the channel's uploads playlist up to find a video whose upload answer was lost (`playlistItems.list`), and deletes a video the person asked PostJr to delete (`videos.delete`).

## Scope: one broad scope, because delete needs it

PostJr asks for `https://www.googleapis.com/auth/youtube` and nothing else.

| Call | Accepted scopes (Google's reference) |
| --- | --- |
| `videos.insert` | `youtube.upload`, `youtube`, `youtube.force-ssl`, `youtubepartner` |
| `channels.list?mine=true` | `youtube`, `youtube.readonly`, `youtube.force-ssl`, `youtubepartner` |
| `playlistItems.list` | `youtube`, `youtube.readonly`, `youtube.force-ssl`, `youtubepartner` |
| `videos.delete` | `youtube`, `youtube.force-ssl`, `youtubepartner` |

`youtube.upload` alone is **not** enough: it covers `videos.insert` but not `videos.delete`, and showing the channel needs a read scope too. So the narrowest set that uploads, shows the channel and deletes is one broad scope, `youtube`. It lets PostJr manage the person's YouTube account in principle (the consent screen says "Manage your YouTube account"), which is more than PostJr does. The alternative, `youtube.upload` plus `youtube.readonly`, would keep "delete from YouTube" from working; PostJr keeps delete working and takes the broad scope. The consent screen text and the verification form have to say so plainly.

PostJr rejects a consent that comes back without the scope ("PostJr needs permission to manage your YouTube videos") or without a refresh token.

## OAuth

Google OAuth 2.0 web-server flow. Authorization URL `https://accounts.google.com/o/oauth2/v2/auth` with `access_type=offline` (so a refresh token is issued) and `prompt=consent` (so one is issued on every connect, including a reconnect). Token endpoint `https://oauth2.googleapis.com/token`.

- An access token lasts about an hour. PostJr refreshes it before use when it is within the refresh margin, and on the daily maintenance run.
- A refresh answer carries no new refresh token: the one saved at connect keeps being used. Google can end it (the person removes PostJr in their Google account, 6 months without use, or the project is in Testing for more than 7 days). A refusal (`invalid_grant`, or a 401 on a call) sets the account to "needs reconnecting", and the copy fails with `unauthorized`; Reconnect runs the consent again.

## What a post is

- One video, and only that. A thread's later parts are not sent: the composer says "YouTube Shorts posts part 1 only."
- Title: the first line of the text, cut at a word to at most 100 characters, with `<` and `>` not allowed (the composer refuses them).
- Description: the whole text, at most 5,000 bytes, no `<` or `>`.
- Per copy, chosen by the person with no default: who can see it (public, unlisted, private) and "Made for kids" (yes or no). The first is chosen in the preview card, as TikTok's "Who can see it"; both are in the YouTube panel on the copy's tab. A Short cannot be scheduled until both are chosen. The category is always People & Blogs (`22`).
- The video must be vertical or square, no longer than 3 minutes. Otherwise it is refused when scheduling with "YouTube Shorts needs a vertical or square video, up to 3 minutes; this one is 640×360." or "YouTube Shorts allows videos up to 3 minutes." and the fix leads: replace or trim the video.
- An upload is a resumable session: the adapter saves the session address before any byte moves, sends 256 KiB chunks one per queue message, and asks the session how much it holds (`Content-Range: bytes */TOTAL`) after a chunk whose answer was lost.

## Visibility and quota

- `videos.insert` has its own bucket of 100 calls a day per project (1 unit each, apart from the 10,000 general units), reset at midnight Pacific time. `channels.list` and `playlistItems.list` cost 1 unit; `videos.delete` costs 50.
- `quotaExceeded` (and `uploadLimitExceeded`, `rateLimitExceeded`, `dailyLimitExceeded`) is never a failure. The copy waits and says "YouTube's daily upload limit for PostJr is used up; it goes out after midnight Pacific time on <date>.", and it does not spend its attempts. PostJr also caps a workspace at 10 Shorts a day (3 on the trial) so one workspace cannot use the project's day; see `docs/abuse-limits.md`.
- **Unconfirmed claim about private videos.** The owner understands that videos uploaded by an API project Google has not audited are forced to private. Google's current `videos.insert` page says the opposite ("Videos uploaded from unverified API projects are not restricted to private"), and PostJr was built on what the page says. Google has applied such a restriction before (and may still apply it per project), so treat it as possible: after the first real upload from the production project, look in YouTube Studio at the video's visibility. If it was forced to private, the audit above is what lifts it. PostJr's composer does not warn about it today; add a note like TikTok's "every post is Only me" only if Studio shows the restriction.
- More quota, and Google's lifting of any such restriction, come from the compliance audit form, not from the console.

## Unknown outcomes

If an answer to the last chunk is lost, or YouTube answers 5xx to it, the copy is "unconfirmed", never uploaded again. A later look reads the channel's uploads playlist (`playlistItems.list`, the 50 newest) for a video with the same title published no earlier than a minute before the upload began. Found: the copy is published with that video's address. Not found after the publisher's settle wait: it is treated as not posted and may be retried. The read failing leaves it for the owner (`docs/state-machines/publishing.md`).

## Delete

"Delete from the network" calls `videos.delete` (204). A video that is already gone (404 `videoNotFound`) counts as deleted. This is why the broad scope is needed.

## Not covered

Long-form video, thumbnails, playlists, comments, community posts, scheduled-publish on YouTube's side (PostJr sends at the time itself), and analytics.
