# YouTube Shorts

Google verified the app on 2026-11-19, and YouTube is no longer in `NETWORKS_IN_REVIEW`: every workspace can connect a channel. YouTube approved the quota request on 2026-12-22: 5,100 `videos.insert` and 30,000 general units a day for project 95280034443, **for 6 months**. Send the YouTube API quota request form again before 2027-06-22; YouTube may also ask for a compliance audit in that time.

PostJr uploads one vertical or square video of up to 3 minutes to a connected channel with `videos.insert`. YouTube has no Shorts API: a video is a Short when it is vertical or square and 3 minutes or shorter, and YouTube decides that itself. PostJr does not add `#Shorts`. Long videos, playlists, comments, community posts and analytics are not built.

The adapter is `packages/providers/src/youtube.ts`; the fake network is `e2e/fake/youtube.ts`; the end-to-end check is `e2e/specs/youtube.spec.ts`. Facts below were read from Google's documentation in November 2026.

## What the owner sets up (once, in Google Cloud)

1. Create a Google Cloud project (console.cloud.google.com), for example "PostJr".
2. APIs & Services > Library: enable **YouTube Data API v3**.
3. APIs & Services > OAuth consent screen: user type External, app name, support and developer emails, the PostJr privacy policy and terms URLs, and the authorized domain `postjr.com`. Add the scope `https://www.googleapis.com/auth/youtube`.
4. APIs & Services > Credentials > Create credentials > OAuth client ID, type **Web application**. Authorized redirect URI, exactly: `https://app.postjr.com/v1/channels/oauth/youtube/callback`. Copy the client ID and secret.
5. Set the two secrets in the deploy's environment (the owner's `.env.prod`) so alchemy passes them to the Worker: `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET` (names in `.env.example` and `infra/alchemy/alchemy.run.ts`). Without both, YouTube Shorts is absent from "Add an account" (`GET /v1/health` reports `networks.youtube: false`).
6. **Publish the app, then submit it for verification** (OAuth consent screen > Publish app > Prepare for verification). Three things are separate, and mixing them up caused confusion:
   - **Publishing status.** "Testing" lets only listed test users connect, and **only in Testing** do refresh tokens expire after 7 days. PostJr's production project is **In production**, so the 7-day expiry does not apply to it.
   - **Verification.** The `youtube` scope is sensitive. An In-production app that Google has not verified shows the "unverified app" warning and is capped at 100 users. Verification lifts that; it does not change token lifetimes.
   - **The YouTube API Services audit** (step 7). It is about API compliance and quota, not about sign-in.
   A refresh token still stops working (`invalid_grant`) when the person removes PostJr at Google, after 6 months without use, when the Google account is deleted, or when more than 100 refresh tokens exist for the same account and client (the oldest stop). PostJr treats every `invalid_grant` the same: the account needs reconnecting.
7. **Request the YouTube API Services compliance audit** (the YouTube API Services Audit and Quota Extension form). It is what lifts the project's upload allowance, and Google's rules tie it to public visibility (see "Visibility and quota").

### Owner checklist for verification and the audit

- [x] Privacy policy at `https://postjr.com/privacy` names YouTube API Services, links `https://policies.google.com/privacy`, lists what is stored and why, how to revoke (Disconnect, deleting the account, an email to support, or `https://myaccount.google.com/connections?filters=3,4&hl=en`), how long it is kept, and a real contact address (`support@postjr.com`). Written in `apps/site/src/legal-pages.ts`; `e2e/specs/site.spec.ts` checks it.
- [x] Terms at `https://postjr.com/terms` say users agree to the [YouTube Terms of Service](https://www.youtube.com/t/terms).
- [x] The composer shows the certification line (rights to the video; YouTube's Terms of Service and Community Guidelines, both linked) beside Post now and Schedule whenever a YouTube account is chosen.
- [x] Disconnect revokes the grant at `https://oauth2.googleapis.com/revoke` and erases the channel's data at once; a grant Google refuses is erased after 30 days; active accounts are re-read daily.
- [x] YouTube's own icon (unmodified, from youtube.com/yt/brand) is used, and links to the video wherever a published Short is shown.
- [x] Record the demo video (unlisted, on YouTube; done 2026-11-15: https://youtu.be/9qpyPj4SBSQ): sign in to PostJr; Accounts > Add an account > YouTube Shorts and the Google consent screen with its scope list; compose a Short with a title, "Who can see it" and "Made for kids"; schedule it; show it uploading and the video on the channel; delete it from YouTube through PostJr; Disconnect, then show `https://myaccount.google.com/permissions` without PostJr.
- [x] Fill in the scope justification below and the audit form; link the policy pages and the demo. OAuth verification and the audit (5,000 `videos.insert` a day, 20,000 units) were both submitted on 2026-11-15.
- [x] Google verified the app's branding and data access (the `youtube` scope); the Verification Center says so as of 2026-11-19.
- [x] YouTube approved the quota request on 2026-12-22, for 6 months: `videos.insert` went from 100 to 5,100 a day, general units from 10,000 to 30,000.
- [ ] Before 2027-06-22: apply for the quota again.
- [ ] After the first real upload, check the video's visibility in YouTube Studio (see "Visibility and quota").

Scope justification for the form: PostJr uploads the video the person scheduled to their own channel (`videos.insert`), reads their channel's name, handle, picture and subscriber count to show the connected account and its follower history (`channels.list`), looks the channel's uploads playlist up to find a video whose upload answer was lost (`playlistItems.list`), reads statistics for videos PostJr uploaded (`videos.list`), and deletes a video the person asked PostJr to delete (`videos.delete`).

## Scope: one broad scope, because delete needs it

PostJr asks for `https://www.googleapis.com/auth/youtube` and nothing else.

| Call | Accepted scopes (Google's reference) |
| --- | --- |
| `videos.insert` | `youtube.upload`, `youtube`, `youtube.force-ssl`, `youtubepartner` |
| `channels.list?mine=true` | `youtube`, `youtube.readonly`, `youtube.force-ssl`, `youtubepartner` |
| `playlistItems.list` | `youtube`, `youtube.readonly`, `youtube.force-ssl`, `youtubepartner` |
| `videos.list?part=statistics` | `youtube`, `youtube.readonly`, `youtube.force-ssl`, `youtubepartner` |
| `videos.delete` | `youtube`, `youtube.force-ssl`, `youtubepartner` |

`youtube.upload` alone is **not** enough: it covers `videos.insert` but not `videos.delete`, and showing the channel needs a read scope too. So the narrowest set that uploads, shows the channel and deletes is one broad scope, `youtube`. It lets PostJr manage the person's YouTube account in principle (the consent screen says "Manage your YouTube account"), which is more than PostJr does. The alternative, `youtube.upload` plus `youtube.readonly`, would keep "delete from YouTube" from working; PostJr keeps delete working and takes the broad scope. The consent screen text and the verification form have to say so plainly.

PostJr rejects a consent that comes back without the scope ("PostJr needs permission to manage your YouTube videos") or without a refresh token.

## OAuth

Google OAuth 2.0 web-server flow. Authorization URL `https://accounts.google.com/o/oauth2/v2/auth` with `access_type=offline` (so a refresh token is issued) and `prompt=consent` (so one is issued on every connect, including a reconnect). Token endpoint `https://oauth2.googleapis.com/token`.

- An access token lasts about an hour. PostJr refreshes it before use when it is within the refresh margin, and on the daily maintenance run.
- A refresh answer carries no new refresh token: the one saved at connect keeps being used. Google can end it (the person removes PostJr in their Google account, 6 months without use, or the project is in Testing for more than 7 days). A refusal (`invalid_grant`, or a 401 on a call) sets the account to "needs reconnecting", and the copy fails with `unauthorized`; Reconnect runs the consent again.
- Every PUT to the upload session and every status probe carries `Authorization: Bearer`, from the credentials current at that step (a resume after a refresh uses the new token).

## Revocation and what is kept

YouTube's developer policies (III.E.4) ask PostJr to delete what the API told it when the person revokes, within a bounded time:

- **Disconnect** calls `https://oauth2.googleapis.com/revoke` with the refresh token (a failure of that call changes nothing), then erases the channel's handle, name, picture and credentials at once. The channel's posts stay, and show "Deleted account". Deleting a PostJr account revokes every YouTube grant first.
- **Google refuses the token** (`needs_reconnect`): the channel gets a deadline 30 days out (`channel.purge_after`). Reconnecting or a successful check clears it. The daily maintenance run (step "erase YouTube accounts not reconnected in 30 days") then does what Disconnect does, minus the revoke call.
- **Active accounts**: the daily health check reads `channels.list` again, so the stored name, handle, picture and subscriber count are refreshed daily. This also rechecks authorization; no separate authorization check is added.
- **Numbers PostJr reads**: the daily channel check also reads and stores the channel's subscriber count. For videos PostJr uploaded, `videos.list?part=statistics` reads and stores views, likes and comments, in batches of up to 50 videos per quota unit. The first six reads happen at 1 hour, 6 hours, 1 day, 3 days, 7 days and 30 days after publishing. While connected, each video is then read every 7 days. A video YouTube no longer returns has its stored numbers erased and is not read again. The daily maintenance run (step "delete YouTube numbers older than 30 days") deletes every YouTube read and subscriber count more than 30 days old, so nothing older is kept or shown.
- **Erasing numbers**: Disconnect erases that channel's subscriber history and all stored numbers for its videos in the same database batch, while keeping the posts. If Google refuses access, those rows are erased with the channel when the 30-day reconnect period ends. The posts remain.

## What a post is

- One video, and only that. A thread's later parts are not sent: the composer says "YouTube Shorts posts part 1 only."
- Title: the person's own (`youtube.title` on the copy, edited in the preview card beside "Who can see it" and "Made for kids"), or the text's first line until they edit it. Length counts UTF-16 units, as YouTube does (so `e` plus a combining accent is two; a cut never splits a surrogate pair). A title that is empty, over 100 or holds `<` or `>` is refused with the reason, never cut. Only the first-line fallback is cut, at 100.
- Certification: beside the send control, whenever a YouTube account is chosen: "By posting to YouTube you confirm you have the rights to this video and it follows YouTube's Terms of Service and Community Guidelines."
- Description: the copy's text, at most 5,000 bytes, no `<` or `>`. The YouTube preview card has a labelled "Description" field that starts as the shared text; editing it makes the YouTube copy's own text (`variants[].body`), and "Use shared text" returns it.
- Per copy, chosen by the person with no default: who can see it (public, unlisted, private) and "Made for kids" (yes or no). The first is chosen in the preview card, as TikTok's "Who can see it"; both are in the YouTube panel on the copy's tab. A Short cannot be scheduled until both are chosen. The category is always People & Blogs (`22`).
- The video must be vertical or square, no longer than 3 minutes. Otherwise it is refused when scheduling with "YouTube Shorts needs a vertical or square video, up to 3 minutes; this one is 640×360." or "YouTube Shorts allows videos up to 3 minutes." and the fix leads: replace or trim the video.
- Both choices are required by PostJr; the API itself treats them as optional.
- An upload is a resumable session: the adapter saves the session address before any byte moves and sends 256 KiB chunks (every one but the last a multiple of 256 KiB), one per queue message. After any chunk whose answer was lost, including the last, it probes the saved session (an empty PUT with `Content-Range: bytes */TOTAL`): 200 or 201 records the video id, 308 resumes from the `Range` header (a 308 may keep only part of a chunk), 404 or 410 means the session is gone. `Retry-After` on a 308 or an error is waited for.

## Visibility and quota

- `videos.insert` has its own bucket (1 unit each, apart from the general units): 5,100 calls a day for PostJr's project until June 2027, with 30,000 general units (YouTube's defaults are 100 and 10,000), reset at midnight Pacific time. `channels.list` and `playlistItems.list` cost 1 unit; `videos.delete` costs 50.
- Refusals are told apart by their reason, and none is a failure; the copy waits and does not spend its attempts:
  - `uploadLimitExceeded` is **the channel's own** upload limit, set by YouTube per channel. The message says so; PostJr tries again in a few hours.
  - `quotaExceeded` and `dailyLimitExceeded` are **the project's** quota: "YouTube's daily limit for PostJr is used up; PostJr tries again after midnight Pacific time on <date>." The midnight promise is for the project's daily bucket.
  - `rateLimitExceeded` and `userRateLimitExceeded` are a short backoff ("YouTube asked PostJr to slow down"), for as long as `Retry-After` says, otherwise a minute. PostJr also caps a channel at 10 Shorts a day and a workspace at 50 (10 on the trial) so one workspace cannot use the project's day; see `docs/abuse-limits.md`.
- **Unconfirmed claim about private videos.** The owner understands that videos uploaded by an API project Google has not audited are forced to private. Google's current `videos.insert` page says the opposite ("Videos uploaded from unverified API projects are not restricted to private"), and PostJr was built on what the page says. Google has applied such a restriction before (and may still apply it per project), so treat it as possible: after the first real upload from the production project, look in YouTube Studio at the video's visibility. If it was forced to private, the audit above is what lifts it. PostJr's composer does not warn about it today; add a note like TikTok's "every post is Only me" only if Studio shows the restriction.
- More quota comes from YouTube's quota request form, not from the console. The approval email of 2026-12-22 names quota only and says nothing about visibility. PostJr's two production uploads so far were both set to private, so a public or unlisted one has not been checked yet.

## Unknown outcomes

If the session holds every byte but has not said it is done, or the probe itself fails or finds the session gone after the last chunk, the copy is "unconfirmed", never uploaded again. A later look **probes the saved session first**: 200/201 is the video; 308 holding fewer bytes than the file means nothing was committed (the only case that counts as not posted); 308 holding all of it is still unknown. Only when the session cannot answer (gone, or the probe failed) does it search the channel's uploads playlist (`playlistItems.list`, 50 a page, up to four pages) for a video with the same title published no earlier than a minute before the upload began. A hit confirms the video; **a miss never proves absence**, so the copy stays unconfirmed for the owner to resolve (`docs/state-machines/publishing.md`).

## Delete

"Delete from the network" calls `videos.delete` (204). A video that is already gone (404 `videoNotFound`) counts as deleted. This is why the broad scope is needed.

## Branding

Per Google's branding guidelines (developers.google.com/youtube/terms/branding-guidelines): PostJr uses YouTube's own icon as supplied (`YouTubeIcon` in `apps/web/src/components/Marks.tsx`: red `#FF0000`, white triangle, never recoloured or tinted), on a plain ground. It never appears with PostJr's name. Where a published Short is shown (a copy in History or the Agenda), "Watch on YouTube" with the icon links to the video on YouTube. The icon is never drawn under 20px tall (`YouTubeIcon` clamps it) and never as a badge on a photo; a YouTube account shows its photo, then the icon, then its name. The site draws the same icon (`logo("youtube")` in `apps/site/src/layout.ts`). The Shorts glyph in the preview card is decorative and not a YouTube logo.

## Compliance review, December 2026

YouTube's API Services compliance review of 2026-12-09 (project 95280034443) listed six items.

1. **III.D.1c, one project.** PostJr has one YouTube OAuth client (one `YOUTUBE_CLIENT_ID` and secret pair), so every YouTube call goes through one project. The owner confirms in Google Cloud that this client belongs to project 95280034443 and that no other project calls YouTube for PostJr. Nothing in the code changed.
2. **III.A.2d, what is collected.** The privacy page's YouTube section now says PostJr accesses, collects, stores and uses the listed YouTube API Data, and gives each item with what it is used for (channel id, handle, name and picture; video ids; subscriber count; view, like and comment counts; OAuth tokens).
3. **III.A.2h, deleting and revoking.** The privacy page gives three ways to delete (Disconnect, delete the PostJr account, email support@postjr.com) and links `https://myaccount.google.com/connections?filters=3,4&hl=en` to remove access at Google. The data-deletion page links it too. "Last updated" is 9 December 2026.
4. **III.C.1, title, description and privacy.** The YouTube card now has a labelled Description (the copy's text, editable for YouTube alone) beside Title, "Who can see it" (Public, Unlisted, Private, no default) and "Made for kids".
5. **III.E.4, 30 days.** Confirmed and tightened: after day 30 a video is read every 7 days, and the daily run deletes YouTube numbers and subscriber counts older than 30 days. Nothing older is stored or shown.
6. **III.F.2a, the icon.** `YouTubeIcon` is the official icon, never under 20px tall, drawn beside the account's photo or name and never as a badge, in the app and on the site.

## Not covered

Long-form video, thumbnails, playlists, comments, community posts, scheduled-publish on YouTube's side (PostJr sends at the time itself), and long-term reports from the YouTube Analytics API.
