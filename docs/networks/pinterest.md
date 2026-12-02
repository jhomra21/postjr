# Pinterest

Pinterest is listed in `NETWORKS_IN_REVIEW` until it grants Standard access (`REVIEW_WORKSPACES` may still connect it).

**Checked 2026-11-30:** app 1639647 shows "Trial access active" and "Upgrade to Standard access pending"; no email from Pinterest about it. Same on 2026-12-01 and 2026-12-02.

PostJr creates one Pin on a board the person chooses, through Pinterest's API v5 (`POST /v5/pins`). A Pin is one image, 2 to 5 images (a carousel) or one video. Idea Pins, shopping, ads, comments and analytics are not built.

The adapter is `packages/providers/src/pinterest.ts`; the fake network is `e2e/fake/pinterest.ts`; the end-to-end check is `e2e/specs/pinterest.spec.ts`. Facts below were read from Pinterest's documentation and OpenAPI description in November 2026. Sources are listed at the end.

## What the owner sets up (once)

The owner opened https://developers.pinterest.com/apps/connect/. Do these in order:

1. Sign in with a Pinterest **business account** (create one free if the account is personal) that has a verified email, then accept the Developer Terms. Choose **Connect app** and fill in the form: app name, a description of what PostJr does with Pinterest ("Schedules Pins that the person writes and chooses a board for"), the PostJr website and a **privacy policy URL**. Submit. Pinterest reviews the request; approval of **Trial access** arrives by email and can take days.
2. In My apps, open the app. Copy the **App id** and **App secret** (the secret is shown on the app's page after approval).
3. Under the app's **Redirect URIs**, add exactly `https://app.postjr.com/v1/channels/oauth/pinterest/callback`. Pinterest compares it character for character, so no trailing slash and no extra query.
4. Scopes are not configured in the console; PostJr asks for them in the authorize URL: `boards:read`, `boards:write`, `pins:read`, `pins:write`, `user_accounts:read`. The owner's list had four of them, without `boards:write`: Pinterest's Create Pin page names `boards:write` beside the other three, so PostJr asks for all five and requires only the first four on a consent (a person who unticks `boards:write` can still connect and post).
5. There is no webhook to register. PostJr polls (a lost create is found by listing the board's Pins).
6. Set the two secrets in the deploy's environment (the owner's `.env.prod`, which agents never edit) so alchemy passes them to the Worker: `PINTEREST_CLIENT_ID` (the **App id**) and `PINTEREST_CLIENT_SECRET` (the **App secret**). Names are in `.env.example` and `infra/alchemy/alchemy.run.ts`. Without both, Pinterest is absent from "Add an account" and `GET /v1/health` reports `networks.pinterest: false`.
7. **Trial access** works the moment the app is approved, but only for the app owner, and a Trial app can no longer create Pins on the production API (`api.pinterest.com` answers "Apps with Trial access may not create Pins in production ... use API Sandbox https://api-sandbox.pinterest.com instead"). Trial testing goes through Pinterest's Sandbox: Pins and boards made there are visible only to the app's owner, and a Trial app has 1,000 calls a day, 300 of them writes. Sandbox does not list production boards, so create a board in the Sandbox first (and not a group board); Pinterest says the board list can return empty pages with a bookmark, which PostJr already follows. Sandbox cannot create video Pins. To test or to record the Standard-access demo, set `PINTEREST_SANDBOX=1` in `.env.prod` and deploy: PostJr then sends every Pinterest API call, the token exchange included (`api-sandbox.pinterest.com/v5/oauth/token`, which Pinterest documents for the normal OAuth flow), to the Sandbox. The consent page stays on `www.pinterest.com`. A sandbox token cannot be used in production and the reverse, so connect Pinterest again after switching either way. **Turn it off after the demo**: empty `PINTEREST_SANDBOX`, deploy, and reconnect, or Pins keep going to the Sandbox where nobody else sees them.
8. **Standard access** is what lets other people's Pins be seen by anyone. In My apps choose **Upgrade**, verify the use case and the privacy policy link, and **upload a demo video**: a screen recording of PostJr using the API, including the whole OAuth flow (sign in with Pinterest, the consent screen, returning to PostJr), then choosing a board and scheduling a Pin and the Pin appearing on Pinterest. Pinterest denies requests whose video has no OAuth flow, collects logins another way, or shows only wireframes. PostJr must also follow the Developer Guidelines (below). Standard access takes days; until then every workspace but the owner's posts Pins nobody else can see, so keep Pinterest off the public list (the site page says "coming soon") until it arrives.
9. **Apps registered on or after 14 September 2026** may get `403 PINNER_DATA_ACCESS_DENIED` on reads of boards, sections and Pins until Pinterest approves the app's data access (through the account manager). PostJr does not retry such a read in a loop: connecting works, the composer says "Pinterest has not yet let this PostJr app read boards. Its owner must ask Pinterest for access, then connect again.", and posting is blocked until it is approved. If the owner's new app shows that message, that is the step to ask about.

## What a post is

- One Pin, which needs media: text alone is refused with "Pinterest needs an image or a video." and the fix is to add one. A thread's later parts are not sent: the composer says "Pinterest posts part 1 only."
- **Mapping rule.** Title: the first line of the text, cut to 100 characters. Description: the text after the first line (up to 800 characters); when the first line is longer than 100 characters, or nothing follows it, the whole text, so no words are lost. Link: the first `http` or `https` address in the text (up to 2,048 characters); the address stays in the text too. Alt text: the alt text of the first attached image or video (up to 500 characters).
- One image goes as `media_source.source_type = image_url` (PostJr serves its media by URL, which Pinterest fetches itself); two to five images as `multiple_image_urls`; one video as `video_id` (below). Six images are refused ("Pinterest allows 5 images."); a video cannot be mixed with images.
- **Per copy, the board is required, with no default.** It is chosen in the preview card ("Board for this Pin"), as YouTube's "Who can see it", and, when the board has sections, an optional "Board section for this Pin". Until a board is chosen, scheduling is blocked with "@handle: Choose a board for this Pin." PostJr keeps only the board's and section's ids; the names are read from Pinterest each time the card is shown (`GET /v1/channels/:id/pinterest/boards`, also the MCP tool `list_pinterest_boards` and `postjr channels pinterest-boards`). Pinterest's guidelines forbid storing what its API returns.
- Secret boards are offered, marked "(secret)".
- A board or section deleted since it was chosen answers 404; the copy fails with "Choose the board again: Pinterest cannot find the board or section chosen for this Pin."

### Video

`POST /v5/media {media_type: "video"}` answers a `media_id`, an `upload_url` (an S3 address) and `upload_parameters`. PostJr sends the file there as multipart form data (every parameter as a field, then `file`, no bearer token; 204), polls `GET /v5/media/{id}` (registered, processing, succeeded or failed), then creates the Pin with `video_id` and a cover. Videos are .mp4, .mov or .m4v, H.264 or H.265, 4 seconds to 15 minutes, up to 2 GB; images are JPEG or PNG up to 20 MB.

- **Cover.** The API needs one of `cover_image_url`, `cover_image_data` or `cover_image_key_frame_time`. PostJr sends `cover_image_key_frame_time: 0`, the video's own first frame, so no cover URL that could expire is stored. Postiz instead needs a second attached image as the cover. I could not check live that frame 0 is accepted; the first Trial video Pin settles it.
- Pinterest's Sandbox cannot create video Pins, and a Trial app's Pins are Sandbox entities. So a video Pin cannot be tested before Standard access. The fake network covers the flow.
- The media id is saved before the Pin is created, so a restart resumes polling instead of uploading again. A failed processing job fails the copy with "Pinterest could not process the video. Fix video: ..." and the fix leads.

## OAuth

Authorize at `https://www.pinterest.com/oauth/` with `client_id`, `redirect_uri`, `response_type=code`, `scope` (comma separated) and `state`. Token endpoint `POST https://api.pinterest.com/v5/oauth/token` with HTTP Basic (`client_id:client_secret`) and a form body (`grant_type=authorization_code` or `refresh_token`). There is no PKCE.

- The access token (`pina_...`) lasts 30 days. The refresh token (`pinr_...`) lasts 60 days and, for **continuous refresh** (always on for apps created after 25 September 2025), each refresh answer carries a new refresh token with a fresh 60 days. PostJr saves the new one, and keeps the old one when an answer has none.
- A consent without a refresh token, or without the four required scopes, is rejected at connect ("PostJr needs permission to read your boards and create Pins. Connect again and allow it.").
- The account's name and picture come from `GET /v5/user_account` (`user_accounts:read`); the handle is `@username`. The connected account is the person; the destination board is chosen per post.
- An invalid token answers 401 (code 2). It sets the account to "needs reconnecting" and the copy fails with a Reconnect action. The daily maintenance run refreshes tokens near their end.

## Limits

- Per Pin: title 100, description 800, link 2,048, alt text 500 characters; a board holds 200,000 Pins, an account 2,000 boards.
- Rate limits are by category. Creating a Pin is `org_write`: on Trial 300 a day for the whole app (1,000 calls a day in all); on Standard 100 a minute per user per app (`org_read` 1,000 a minute; 100 requests a second). Answers carry `x-ratelimit-limit`, `x-ratelimit-remaining` and `x-ratelimit-reset`.
- A 429 is never a failure: the copy goes back to scheduled until `Retry-After` or `x-ratelimit-reset` passes, and the wait does not spend attempts. The message says "Pinterest asked PostJr to slow down; this goes out again once its limit resets."
- Per account PostJr allows 25 Pins in 24 hours (`POSTS_PER_DAY.pinterest`; Pinterest publishes no number, and Buffer documents 25 a day for its own scheduler), and per workspace 20 in 24 hours (5 on the free trial) so one workspace cannot use the app's day. See `docs/abuse-limits.md`.

## Unknown outcomes

Pinterest accepts no idempotency key, so a lost answer to `POST /v5/pins` must never be resent. The adapter saves `{boardId, sectionId, mediaId, giveUpAt}` before anything is sent. If the answer to the create is lost or Pinterest answers 5xx, the copy is "unconfirmed". A later look lists the board's Pins (`GET /v5/boards/{id}/pins`, or the section's) and looks for one with the same title and description created no earlier than a minute before the first attempt began. Found: the copy is published with the Pin's address. Not found after the publisher's settle wait: it is treated as not posted and may be retried. The read failing (including a 403) leaves it for the owner (`docs/state-machines/publishing.md`).

## Delete

"Delete from the network" calls `DELETE /v5/pins/{id}`. A Pin that is already gone (404) counts as deleted.

## Request access to Pinterest analytics

PostJr wants to read Pin analytics with `GET /v5/pins/{pin_id}/analytics` and account analytics with `GET /v5/user_account/analytics`. The Pin endpoint returns metrics for a date range; the account endpoint returns account-level metrics for a date range. Use the metrics Pinterest documents for each endpoint, and do not promise that every metric is available for every Pin or date range. [Pin analytics](https://developers.pinterest.com/docs/api/v5/pins-analytics/); [account analytics](https://developers.pinterest.com/docs/api/v5/user-account-analytics/).

### Access and permissions

- Pinterest's access-tier table says Pin Analytics is available in both **Trial** and **Standard** access. Trial analytics can be tested by the app owner. Trial-created Pins and boards are Sandbox entities visible only to their creator; use **Standard access** before offering the feature to other PostJr users. [Access tiers](https://developers.pinterest.com/docs/key-concepts/access-tiers/).
- PostJr already requests `pins:read` and `user_accounts:read`. The existing OAuth scope list also includes `pins:write`, `boards:read`, and `boards:write`. No separate analytics scope is listed for these analytics endpoints in Pinterest's API references. The current scopes cover the documented read access; do not add a guessed scope.
- The app must have Trial access before requesting an upgrade. Pinterest's Standard-access instructions say to use **My apps > Upgrade**, verify the submitted use case and privacy-policy details, and provide a recording of the app using the Pinterest API. Pinterest requires the recording to show the OAuth flow; recordings that omit OAuth or use wireframes are not accepted. [Access tiers](https://developers.pinterest.com/docs/key-concepts/access-tiers/).

### Steps for the owner

1. Sign in to the Pinterest developer portal with the business account that owns PostJr's app.
2. Confirm the app has Trial access and that its developer profile and privacy-policy URL are current.
3. Test the analytics endpoints using the app owner's own connected Pinterest business account and Pin. Trial access supports Pin Analytics, but its test Pins/boards are Sandbox entities. [Access tiers](https://developers.pinterest.com/docs/key-concepts/access-tiers/); [Pin analytics](https://developers.pinterest.com/docs/api/v5/pins-analytics/).
4. In **My apps**, choose **Upgrade** on PostJr's app. Review the form's use case and privacy-policy information.
5. Upload the screen recording described below and request Standard access.
6. Wait for Pinterest's decision before making the feature available to other PostJr users. Pinterest's tier documentation describes Standard access as the tier for products offered to users and explains that Trial-created content is creator-only. [Access tiers](https://developers.pinterest.com/docs/key-concepts/access-tiers/).
7. Keep the existing scopes. If the portal displays a permission error for either analytics endpoint, record the exact error and ask Pinterest whether the app needs additional account-level approval. **Unverified:** the analytics endpoint pages and access-tier page do not state a separate analytics-specific approval or extra OAuth scope.

### Use case text to paste

> PostJr is a social media scheduler. A person connects their Pinterest business account and chooses the Pins they want to review. PostJr reads Pin analytics for those Pins and account analytics for the connected account, then shows the available metrics and date range to that same account owner. PostJr uses the existing `pins:read` and `user_accounts:read` permissions. It does not use the data for advertising or sell it.

### Demo video contents

Record PostJr using the Pinterest API, not a mockup. Include the full OAuth flow:

1. Start at PostJr and choose **Add account > Pinterest**.
2. Show Pinterest's sign-in and consent screens, then return to PostJr.
3. Choose a Pin and show its available date-ranged analytics.
4. Show the connected account's analytics.
5. Show how to disconnect Pinterest in PostJr.

The OAuth flow and a recording of the app completing a Pinterest API action are stated in Pinterest's Standard-access instructions. The exact required duration and file format are **Unverified**; use any constraints shown by the live portal. [Access tiers](https://developers.pinterest.com/docs/key-concepts/access-tiers/).

### Reviewer steps

1. Sign in to PostJr with the supplied reviewer account.
2. Open **Accounts** and connect the supplied Pinterest business account using the Pinterest sign-in and consent flow.
3. Open the sample Pin's analytics and select a date range.
4. Open account analytics and confirm the available account metrics.
5. Disconnect Pinterest from PostJr.

**Unverified:** Pinterest's public access-tier instructions do not specify a reviewer account field, reviewer credentials, or a particular test-user role. Follow the current form's private reviewer instructions; do not put passwords in public form fields.

### Owner checklist

- [ ] Confirm Trial access and test the Pin and account analytics endpoints with the app owner's account.
- [ ] Confirm the app's current `pins:read` and `user_accounts:read` scopes are granted.
- [ ] Record the API/OAuth demo showing both Pin and account analytics.
- [ ] In My apps, choose **Upgrade** and request Standard access.
- [ ] Submit the use case and privacy-policy information and attach the demo.
- [ ] Wait for approval before enabling analytics for non-owner accounts.
- [ ] Save Pinterest's approval or feedback with the app records.

### Code changes after approval

- Add calls to `GET /v5/pins/{id}/analytics` and `GET /v5/user_account/analytics` to `packages/providers/src/pinterest.ts`.
- Parse the supported Pin and account metrics into PostJr's nullable analytics fields. Keep date range and metric availability explicit.
- Reuse the existing `pins:read` and `user_accounts:read` scopes unless Pinterest gives PostJr a written, endpoint-specific requirement for another permission.
- Add pagination, rate-limit handling and persistence for date-ranged analytics before exposing the metrics in PostJr.

## Developer Guidelines PostJr follows

- It stores no API-returned data other than the ids it needs (board and section ids, Pin id), reading names fresh.
- The person chooses each Pin's board; nothing is pinned to a default.
- A privacy policy is linked in the app's settings.
- Pinterest's content is never used to train AI.
- Pin schedulers are acceptable under the guidelines.

## Postiz comparison

Behaviour only (Postiz is AGPL; no code was copied): `libraries/nestjs-libraries/src/integrations/social/pinterest.provider.ts`.

| | Postiz | PostJr |
| --- | --- | --- |
| Scopes | `boards:read`, `boards:write`, `pins:read`, `pins:write`, `user_accounts:read` | the same five; four required |
| Text limit | 500 | 800 for the description (Pinterest's documented limit), 100 for the title |
| Board | chosen per post; boards read with `GET /v5/boards?page_size=250` | per copy, required, with no default; follows the bookmark through empty pages (the Sandbox can return an empty page with a bookmark); sections too |
| Media | at least one, at most 5; a video needs exactly two media (video and cover image); carousel images must share one size | image, carousel or video; no second media for a video (first frame cover); no same-size rule, because the documentation has none (Pinterest recommends 1:1 or 2:3) |
| Unknown create | an arm and confirm handshake that refuses to run a create again and warns the user | reconcile by listing the board's Pins; never resent blind |
| Errors | maps "Unable to reach the URL" and "Something went wrong on our end" to a retry, and board, permission and spam link messages | 429 waits; 401 reconnects; 403 `PINNER_DATA_ACCESS_DENIED` says what the owner must do; 404 asks to choose the board again; 400 content refusals lead with the fix |
| Analytics | yes | not built |

## Sources

- Create Pin: https://developers.pinterest.com/docs/api/v5/pins-create and the guide https://developers.pinterest.com/docs/api-features/creating-boards-and-pins/
- OpenAPI description: https://raw.githubusercontent.com/pinterest/api-description/main/v5/openapi.yaml
- Connect an app: https://developers.pinterest.com/docs/getting-started/connect-app/
- Authentication: https://developers.pinterest.com/docs/getting-started/set-up-authentication-and-authorization/
- Access tiers: https://developers.pinterest.com/docs/key-concepts/access-tiers/
- Rate limits: https://developers.pinterest.com/docs/reference/rate-limits/
- Error codes: https://developers.pinterest.com/docs/reference/error-codes/
- Sandbox: https://developers.pinterest.com/docs/developer-tools/sandbox/
- Changelog: https://developers.pinterest.com/docs/changelog/changelog/
- Developer Guidelines: https://policy.pinterest.com/en/developer-guidelines
- Pin specs: https://help.pinterest.com/en/business/article/pinterest-product-specs
- Postiz provider: https://github.com/gitroomhq/postiz-app (behaviour only)
