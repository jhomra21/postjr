# Instagram insights permission request

Instagram (and Threads) are listed in `NETWORKS_IN_REVIEW` until Meta approves the app (`REVIEW_WORKSPACES` may still connect them).

PostJr connects Instagram through the Instagram API with Unified Login. This packet covers reading post insights after a person publishes through PostJr. It does not change the adapter or request the permission.

## What PostJr needs

PostJr wants to read `views`, `reach` and saves (`saved`) for a person's Instagram media through `GET /{ig-media-id}/insights`. The official media insights reference lists available metrics and notes that metrics depend on media type. Use the exact current metric names shown in that reference when requesting review; do not promise every metric for every media type.

The permission name in Meta's Instagram API permission reference is `instagram_business_manage_insights`. **Unverified:** that reference is for Instagram Login, and I could not confirm from Meta's accessible docs whether this permission name is accepted by PostJr's distinct Unified Login configuration. It is not in the currently documented configuration. The adapter sends `config_id`, not a scope list; the saved implementation notes say the existing configuration grants `instagram_basic`, `instagram_content_publish` and `business_management`. Before submitting, check the exact permission selector in the app's Unified Login configuration. If Meta offers a different insights permission there, request that exact permission instead and update the text below.

## What the owner submits

1. Open the Meta app used by PostJr and find the Instagram API with Unified Login / Facebook Login for Business configuration used by `INSTAGRAM_CONFIG_ID`.
2. Check the available insights permission in that configuration. If it is `instagram_business_manage_insights`, add it; if Meta presents a different permission for Unified Login, request that exact one and replace the permission name in this packet. Unified Login keeps permissions in the configuration, so adding a string to PostJr's OAuth URL is not the way to request it. **Unverified:** Meta's public permission page did not confirm that the Instagram Login permission name applies to this Unified Login setup. [Unified Login overview](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-unified-login/); [Instagram permissions](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/permissions/).
3. In App Review, request the access level Meta requires to use the confirmed permission for Instagram accounts that are not app-role accounts. Explain the single use case below and submit the screencast and reviewer instructions. Meta's App Review guide describes requesting permissions and providing reviewers with steps to reproduce the feature. **Unverified:** exact access-level wording and the permission's compatibility with Unified Login. [App Review](https://developers.facebook.com/docs/app-review/).
4. If the dashboard asks for a test user, add a Meta/Instagram test account that owns or has access to an eligible professional Instagram account, then grant it access to the app. Use that account in the screencast and reviewer steps. **Unverified:** the exact role name and account-linking workflow for the current Unified Login configuration could not be confirmed from the accessible Meta pages. Follow the current dashboard labels and do not use a real customer's credentials.
5. Submit, then wait for approval. **Unverified:** the exact current button names and whether Meta requires Advanced Access or a different approval label for this app's setup could not be confirmed. Do not represent the permission as approved until Meta shows it as approved.

### Use case to submit

> PostJr is a social media scheduler. A person connects an Instagram professional account and publishes their own media through PostJr. PostJr then reads the Instagram Insights for each media item published through PostJr so the person can see views, reach and saves beside that post. PostJr reads only the metrics returned for that media type. It does not read insights for other people's media, use the data for advertising, or sell it.

### Screencast contents

Record a real, unedited screen recording that shows:

1. Sign in to PostJr and open the Instagram account connection flow.
2. Show the Meta/Instagram consent screen and the requested insights permission, then finish connecting a test professional account.
3. Publish or select a test media item published through PostJr.
4. Show PostJr reading that media item's insights and displaying the available views, reach and saves.
5. Show how the person can disconnect the Instagram account in PostJr.

Meta's review guidance asks applicants to show the permission's use in the app. **Unverified:** Meta's current exact screencast format, duration, and whether every step above is mandatory for this permission could not be confirmed. Include these steps to make the use easy to reproduce; follow any more specific prompt in the live review form. [App Review](https://developers.facebook.com/docs/app-review/).

### Reviewer steps

Paste these into the review instructions, and replace the bracketed values in the private reviewer-access field only:

1. Sign in to PostJr at `[PostJr reviewer URL]` with the supplied reviewer account.
2. Open **Accounts** and connect the supplied Instagram test professional account using Meta's sign-in and consent screen.
3. Open the sample Instagram post in PostJr's post history.
4. Open its insights. The available views, reach and saves should appear for metrics returned by Instagram for that media type.
5. Disconnect the test account from PostJr.

**Unverified:** Meta's current exact reviewer-account field and whether it requires separate reviewer credentials or an Instagram tester role were not confirmed. Never put account passwords in a public description.

### Text to paste

**Permission justification**

> PostJr requests `[exact insights permission shown for this Unified Login configuration]` so a person can see insights for their own Instagram media published through PostJr. PostJr reads the media insights endpoint and displays the metrics Instagram returns, including views, reach and saves where available for that media type. The data is shown only to the connected account owner in PostJr. PostJr does not use it for advertising or sell it.

**Short feature description**

> See views, reach and saves for Instagram posts you publish through PostJr.

## Owner checklist

- [ ] Confirm the app and Unified Login configuration belong to the production PostJr Instagram integration.
- [ ] Confirm the exact supported insights permission in the Unified Login configuration; request that permission and substitute its exact name in the justification.
- [ ] Confirm the dashboard shows the permission as available to request.
- [ ] Prepare a test professional Instagram account and a sample PostJr media item. **Unverified:** exact current test-user role setup.
- [ ] Record the screencast with the flow above.
- [ ] Submit the use-case description, permission justification, screencast and reviewer steps in App Review.
- [ ] Check Meta's review result and confirm the permission is approved before enabling analytics for users.
- [ ] Keep the review decision and submission receipt with the app records.

## Code changes after approval

- Add an insights read to `packages/providers/src/instagram.ts` using `/{media-id}/insights`, requesting only the approved metrics and respecting media-type availability.
- Add the exact insights permission Meta approves to the deployed Unified Login configuration, not an OAuth `scope` parameter in the adapter. The expected name is `instagram_business_manage_insights`, but confirm it in the live configuration first.
- Extend the provider counts/metrics result and the analytics persistence path to carry `views`, `reach` and saves without treating missing metrics as zero.
- Reconnect accounts or otherwise obtain grants containing the newly approved permission before calling insights. **Unverified:** whether Meta can grant the added permission to existing system-user tokens without reconnecting; confirm in a live test.

## Official sources

- [Instagram API with Unified Login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-unified-login/)
- [Instagram API permissions](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/permissions/)
- [Media Insights reference](https://developers.facebook.com/docs/instagram-api/reference/ig-media/insights/)
- [Meta App Review](https://developers.facebook.com/docs/app-review/)
