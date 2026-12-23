# TikTok analytics permission request

TikTok approved the app on 2026-12-23 with `user.info.basic`, `video.publish` and `video.upload`, and TikTok is no longer in `NETWORKS_IN_REVIEW`: every workspace can connect an account and send drafts. The audit for public direct posts is a separate step. Both are in `tiktok-app-review.md`. The two analytics scopes below are not requested yet.

PostJr currently uses TikTok's Content Posting API. This packet covers adding read-only analytics through the Display API. It does not change the adapter or request the scopes.

## What PostJr needs

PostJr needs the **Display API** product, in addition to the existing Login Kit and Content Posting API setup:

- `video.list` to list the authorized user's public videos and read per-video `view_count`, `like_count`, `comment_count` and `share_count`.
- `user.info.stats` to read account statistics, including follower count.

TikTok's scopes reference defines these scopes and their data. The Display API getting-started guide says to have Login Kit and TikTok API products configured and to obtain `user.info.basic` and `video.list`. PostJr already requests `user.info.basic` and `video.publish`; it does not request either analytics scope today. [Scopes reference](https://developers.tiktok.com/doc/tiktok-api-scopes/); [Display API getting started](https://developers.tiktok.com/doc/display-api-get-started/); [Video object](https://developers.tiktok.com/doc/tiktok-api-v2-video-object/); [User info](https://developers.tiktok.com/doc/tiktok-api-v2-user-info/).

## What the owner submits

1. Open PostJr's TikTok app in the [TikTok developer portal](https://developers.tiktok.com/).
2. Add or enable the **Display API** product. Keep the existing Content Posting API product enabled.
3. Request the `video.list` and `user.info.stats` scopes for the app. Keep `user.info.basic` because the Display API flow also uses it.
4. Provide the use case and reviewer steps below through the portal's scope/app-review process. The Display API getting-started guide calls out app registration, product setup, authorization and those scopes. [Display API getting started](https://developers.tiktok.com/doc/display-api-get-started/); [Scopes reference](https://developers.tiktok.com/doc/tiktok-api-scopes/).
5. **Do not treat the app approval of 2026-12-23, or the Content Posting API audit, as approval for these read scopes.** TikTok's Content Sharing Guidelines describe the audit as applying to Content Posting API restrictions. Display API is a separate product with its own scopes. Request approval for the Display API scopes explicitly.
6. **Unverified:** TikTok's accessible official documentation did not confirm whether both requests can be submitted from one portal form, whether the Display API read scopes need a separate app review, or whether TikTok accepts a single demo video for both. Keep the Content Posting audit separate; submit the Display API product/scopes as an explicit separate request unless the portal confirms it bundles them.

### Use case to submit

> PostJr is a social media scheduler. A person connects their TikTok account so PostJr can show the performance of videos on that account. PostJr uses `video.list` to identify the person's public videos and display each video's views, likes, comments and shares. It uses `user.info.stats` to show the account's follower count. PostJr shows this information only to the connected account owner. It does not publish, edit, or delete content through these read scopes, use the data for advertising, or sell it.

### Scope justification to paste

> **`video.list`:** PostJr needs to list the authorized person's public TikTok videos and read the view, like, comment and share counts for each video. This lets the person review the performance of their own posts in PostJr.
>
> **`user.info.stats`:** PostJr needs the authorized person's follower count and other account statistics returned by TikTok so the person can see their account audience in PostJr.
>
> Both scopes are read-only in this feature. PostJr does not use them to publish or change TikTok content. The data is shown to the person who connected the account.

### Demo video

The official Display API materials confirm product and authorization setup, but I could not confirm that TikTok requires a demo video for these scopes. **Unverified:** required demo format and whether a video is mandatory for Display API scope review.

If the portal requests a demo, record the real app and show:

1. Sign in to PostJr and start connecting a TikTok account.
2. Show TikTok's authorization screen with the requested `video.list` and `user.info.stats` scopes.
3. Finish authorization and return to PostJr.
4. Show the connected account's follower count and a public video with the views, likes, comments and shares PostJr received.
5. Show the account disconnect action.

Do not show a prototype or claim metrics that the authorized account does not return.

### Reviewer steps

1. Sign in to PostJr with the supplied reviewer account.
2. Open **Accounts** and connect the supplied TikTok test account.
3. Accept the TikTok consent request for `video.list` and `user.info.stats`.
4. Open the account's analytics in PostJr.
5. Confirm the follower count and the available metrics for the account's public videos.
6. Disconnect the test account from PostJr.

**Unverified:** TikTok's official pages retrieved for this packet do not specify the exact test-user setup, reviewer credential field or whether a public test account must be allowlisted. Use only the portal's current reviewer instructions; do not share a real user's password.

## Current Content Posting audit

PostJr's adapter comment says Content Posting is unaudited. Until that audit passes, the adapter notes the app can post only privately (“Only me”), and TikTok's official Content Sharing Guidelines describe restrictions for unaudited Content Posting API clients. The read scopes in this packet do not remove that publishing restriction.

The app review passed on 2026-12-23; the audit is a separate application (`tiktok-app-review.md`). Request Display API access as a distinct product/scope approval; do not tell reviewers that it is part of, or already covered by, the Content Posting audit. **Unverified:** whether TikTok's portal can bundle the two reviews administratively. [Content Sharing Guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines/); [Display API getting started](https://developers.tiktok.com/doc/display-api-get-started/).

## Owner checklist

- [ ] Confirm the TikTok app is the one PostJr uses for Content Posting.
- [ ] Add the Display API product.
- [ ] Request `video.list` and `user.info.stats`; retain `user.info.basic`.
- [ ] Submit the use case and scope justifications above.
- [ ] Check the portal for any additional audit workflow and whether it requests a demo. **Unverified:** the required video/reviewer procedure.
- [ ] If requested, record a demo showing the real consent and read-only analytics flow.
- [ ] Submit Display API permission review separately from the pending Content Posting audit unless TikTok explicitly confirms they are bundled.
- [ ] Wait for approval before enabling analytics reads for connected users.
- [ ] Keep the existing Content Posting audit marked pending until TikTok approves it.

## Code changes after approval

Built (`TIKTOK_READS=true`, off by default; set it only once the app has both scopes): the scopes are requested only then, reads go through `POST /v2/video/query/` (`filters.video_ids`, up to 20 per call; fields `id`, `view_count`, `like_count`, `comment_count`, `share_count`) for copies whose public video id is known, and `GET /v2/user/info/?fields=follower_count` for followers. Accounts whose stored scope lacks them are not asked (`channel.reads_numbers = 0`, migration 0057) and show "Reconnect TikTok to let PostJr read its numbers." A `scope_not_authorized` answer sets the same flag without failing the publication. `e2e/specs/tiktok-reads.spec.ts` covers it against the fake network; not yet run against TikTok's sandbox. The list below was the plan.

- Add `video.list` and `user.info.stats` to the TikTok authorization scopes in `packages/providers/src/tiktok.ts` and handle users who have not granted them.
- Add Display API calls to list videos and request `user.info.stats`; paginate/limit results as required by TikTok's API.
- Parse the per-video views, likes, comments and shares and the account follower count into PostJr's metrics model.
- Update reconnect behavior so existing accounts can grant the newly approved scopes; do not assume old access tokens gain them automatically.
- Keep Content Posting and Display API permission states separate. Do not remove private-only publish behavior until TikTok approves the Content Posting audit.

## Official sources

- [TikTok scopes reference](https://developers.tiktok.com/doc/tiktok-api-scopes/)
- [Display API getting started](https://developers.tiktok.com/doc/display-api-get-started/)
- [Video query](https://developers.tiktok.com/doc/tiktok-api-v2-video-query/)
- [Video object](https://developers.tiktok.com/doc/tiktok-api-v2-video-object/)
- [User info](https://developers.tiktok.com/doc/tiktok-api-v2-user-info/)
- [Content Sharing Guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines/)
