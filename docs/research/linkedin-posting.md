# LinkedIn publishing research for PostJr

Date of research: 2026-11-13. Sources are cited inline. Postiz is AGPL-3.0: this note records behavior only. No code was copied.

## Read first

- **Marketing API version 202511 sunsets on 2026-11-16 (three days from now).** The Posts, Images, Videos, Documents, Comments and Community Management pages all show this warning. New code should send `Linkedin-Version: 202610` (latest listed on the versioning page). Sources: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api , https://learn.microsoft.com/en-us/linkedin/marketing/versioning
- **Postiz still sends old versions.** Its provider sends `202601` for posts, images, videos and documents, and `202306` for comments. Its comment call is the oldest. Postiz issue #1187 shows that an inactive version returns HTTP 426 `NONEXISTENT_VERSION`. Source: https://github.com/gitroomhq/postiz-app/issues/1187 and https://github.com/gitroomhq/postiz-app/blob/main/libraries/nestjs-libraries/src/integrations/social/linkedin.provider.ts
- **Personal posting and company-page posting need two separate LinkedIn apps.** The Community Management API cannot share an app with "Sign In with LinkedIn using OpenID Connect" or "Share on LinkedIn". Postiz hits this exact wall (issue #2400). Sources: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview (FAQ 4), https://github.com/gitroomhq/postiz-app/issues/2400
- **Access tokens last 60 days. Refresh tokens are only for approved partners.** Most apps must reconnect each account about every 60 days. Sources: https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow , https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens

---

## 1) Setup steps for the developer portal

Use https://www.linkedin.com/developers/apps for both apps.

### App A: personal profile posting

1. Create a LinkedIn Page for the company if none exists, then create a developer app. Source: https://learn.microsoft.com/en-us/linkedin/marketing/quick-start (Step 1).
2. In the **Products** tab, add:
   - **Sign In with LinkedIn using OpenID Connect**. Gives `openid`, `profile`, and optionally `email`. Source: https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2
   - **Share on LinkedIn**. Gives `w_member_social`. Source: https://learn.microsoft.com/en-us/linkedin/shared/authentication/getting-access (Open Permissions table)
   - Both are self-service ("Open Permissions"). No review is needed. Same source.
3. In the **Auth** tab, add the redirect URL. Rules: it must be absolute `https://`, it cannot contain `#`, and query parameters on the registered URL are ignored. Source: https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow (Step 1).
4. Scopes to request: `openid profile w_member_social`. Do **not** request org scopes here. Postiz issue #1582 and its comments show that requesting them blocks the whole consent flow for a normal app: https://github.com/gitroomhq/postiz-app/issues/1582
5. Note: no `r_basicprofile` is listed for this app. Postiz issue #972 and #1582 say `/v2/me` needs it. Use `/v2/userinfo` (`sub`, `name`, `picture`) instead. Source for userinfo: https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2

### App B: company page posting (only if we need it)

1. Create a second developer app with the same company page. Do not add other products. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview (FAQ 1, FAQ 4)
2. Add the **Community Management API** product and submit the access form. Quoted rule from LinkedIn's portal: "This API product requires that it be the only product on the application for legal and security reasons." Source (quoted in a comment): https://github.com/gitroomhq/postiz-app/issues/1582 . Official source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview
3. Vetting needs:
   - A legal organization. Community Management is for registered legal organizations and commercial use only.
   - A verified business email. Personal email addresses fail.
   - Legal name, registered address, website, and privacy policy URL.
   - A super admin of the Page must verify the app. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review
4. Development tier is granted first. Standard tier needs a screencast of each use case, test credentials, and a valid privacy policy. A rejected app cannot re-apply; a new app is needed. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review
5. Scopes for posting as a page: `w_organization_social`, `r_organization_social`, and `rw_organization_admin` (admin role check). Source for the first two: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api (Permissions table). Source for `rw_organization_admin`: Postiz provider, https://github.com/gitroomhq/postiz-app/blob/main/libraries/nestjs-libraries/src/integrations/social/linkedin.page.provider.ts . I could not load the product's own scope page (the getting-started URL returned 404).
6. Development tier limits, from the Community Management FAQ: 500 requests per app per day, 100 per member per day. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview (FAQ 3)

### Both apps

- Register both callback URLs (for example `https://<host>/.../linkedin` and `https://<host>/.../linkedin-page`). Each app only accepts its own registered URLs.
- After the first successful call, check the app's **Analytics** tab for rate-limit numbers. Source: https://learn.microsoft.com/en-us/linkedin/shared/api-guide/concepts/rate-limits

---

## 2) API flow for publishing

All versioned calls need these headers:

- `Authorization: Bearer <token>`
- `Linkedin-Version: 202610`
- `X-Restli-Protocol-Version: 2.0.0`
- `Content-Type: application/json` (for JSON bodies)

Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api

**Authors.** A personal post uses `urn:li:person:<sub>`, with `sub` from `/v2/userinfo`. A company post uses `urn:li:organization:<id>`. Source: https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2 . The OIDC discovery document lists subject type `pairwise` (https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2). So the `sub` for the same person may differ between apps. Store the ID per app.

### Text only

- `POST https://api.linkedin.com/rest/posts`
- Body:
  ```json
  {
    "author": "urn:li:person:<sub>",
    "commentary": "Hello",
    "visibility": "PUBLIC",
    "distribution": { "feedDistribution": "MAIN_FEED", "targetEntities": [], "thirdPartyDistributionChannels": [] },
    "lifecycleState": "PUBLISHED",
    "isReshareDisabledByAuthor": false
  }
  ```
- Response: `201`. The post URN (`urn:li:share:...` or `urn:li:ugcPost:...`) is in the `x-restli-id` header. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api

### Single image

1. `POST https://api.linkedin.com/rest/images?action=initializeUpload` with `{"initializeUploadRequest":{"owner":"urn:li:person:<sub>"}}`. Response `value.uploadUrl` and `value.image` (`urn:li:image:...`). Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api
2. `PUT` the file bytes to `uploadUrl`. Send it as one request. Postiz does this too (see section 4). Source for the upload step: images-api page, which links to the Vector Asset upload page.
3. Poll `GET https://api.linkedin.com/rest/images/<urn>` until `status` is `AVAILABLE`. Values are `WAITING_UPLOAD`, `PROCESSING`, `AVAILABLE`, `PROCESSING_FAILED`. Source: images-api page.
4. `POST /rest/posts` with `"content": { "media": { "id": "urn:li:image:...", "altText": "..." } }`.

Image limits: under 36,152,320 pixels, JPG, GIF or PNG, GIFs up to 250 frames. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api

**Gotcha:** a token with only `w_member_social` is write-only for `GET /rest/images`. It gets a 403 when polling. Source: images-api page (Permissions). So personal image posts cannot confirm processing by polling. Postiz waits a fixed number of check cycles instead (see section 4).

### Video

1. `POST https://api.linkedin.com/rest/videos?action=initializeUpload` with `{"initializeUploadRequest":{"owner":"...","fileSizeBytes":N,"uploadCaptions":false,"uploadThumbnail":false}}`. Response: `value.video`, `value.uploadToken`, and `value.uploadInstructions[]`. Each instruction has `firstByte`, `lastByte` and its own `uploadUrl`. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api
2. For each instruction, `PUT` the bytes from `firstByte` to `lastByte` to that part's `uploadUrl`. Keep the `etag` response header for each part. Source: videos-api page ("Upload the Video").
3. `POST https://api.linkedin.com/rest/videos?action=finalizeUpload` with `{"finalizeUploadRequest":{"video":"urn:li:video:...","uploadToken":"<token>","uploadedPartIds":["<etag 1>", "<etag 2>"]}}`. The ETags must be in part order. Source: videos-api page ("Finalize Video Upload").
4. Poll `GET /rest/videos/<urn>` until `AVAILABLE`. On failure, read `processingFailureReason`. Source: videos-api page.
5. `POST /rest/posts` with `"content": { "media": { "title": "...", "id": "urn:li:video:..." } }`.

Video limits: length 3 seconds to 30 minutes, file size between 75 KB and 500 MB, MP4 only. The same page's schema says `fileSizeBytes` can be up to 5 GB. The two numbers conflict, so plan for 500 MB. Source: videos-api page (File Size Specifications and Schema).

### Multi-image post (organic)

- Upload each image with the Images API flow above (2 to 20 images).
- `POST /rest/posts` with `"content": { "multiImage": { "images": [ { "id": "urn:li:image:...", "altText": "..." }, ... ] } }`.
- Organic multi-image is supported. Sponsored carousels are not part of this. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/multiimage-post-api and the Posts API page (table of content types: "Carousels: No" for organic).

### Carousel as a PDF document

- The Posts API says organic carousels are not supported. A PDF document post is the working alternative. Source: posts-api page (content types table).
- Documents API: `POST /rest/documents?action=initializeUpload` with `{"initializeUploadRequest":{"owner":"..."}}`. Upload the file to `value.uploadUrl`. Poll `GET /rest/documents/<urn>` for `AVAILABLE`. Then post with `"content": { "media": { "title": "Slides.pdf", "id": "urn:li:document:..." } }`. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/documents-api
- Limits: PDF, PPT, PPTX, DOC, DOCX; 100 MB and 300 pages max. Source: documents-api page.

### First comment (delayed)

- `POST https://api.linkedin.com/rest/socialActions/<encoded post urn>/comments` with body `{"actor":"urn:li:person:<sub>","object":"<post urn>","message":{"text":"..."}}`. Response header `x-restli-id` gives the comment ID. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/comments-api
- Use the post URN from `x-restli-id`. Encode it in the path.
- Permission names differ on this page: `w_member_social_feed` and `w_organization_social_feed`, not `w_member_social`. Check which names the app actually has in its **Auth** tab before building this. Source: comments-api page (Permissions).
- Limit: a short per-member rate limit of 1 minute on comment creation returns 429. Source: comments-api page (Common Creation Errors).
- LinkedIn has no built-in delay. "Delayed first comment" means our scheduler posts the comment after the post's URN is saved.

### Delete a post

- `DELETE https://api.linkedin.com/rest/posts/<encoded urn>`. Returns `204`. Deleting an already deleted post also returns `204`. There is no batch delete. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api (Delete Posts)
- I did not find a delete method in Postiz's two provider files.

### Mentions

- Syntax in commentary: `@[Display Name](urn:li:organization:<id>)`. Person mentions use `urn:li:person:<id>`. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format (MentionElement) and posts-api ("Mention an Organization").
- Organization names must match the full name exactly, case-sensitive. If not, the text stays as plain text. Source: posts-api page (Mentions and Hashtags).
- Hashtag template: `{hashtag|#|tag}`. Source: little-text-format page (HashtagTemplate).
- Finding a company URN from a vanity name: `GET https://api.linkedin.com/v2/organizations?q=vanityName&vanityName=<name>`. Postiz does this at post time. Source: Postiz provider file (`mention` method).

### Escaping commentary

- Reserved characters must be escaped with a backslash: `\ | { } @ [ ] ( ) < > # * _ ~`. Escape them even if they are not used as elements. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format (Text grammar and notes). Your list omitted `#`, and the official list includes it.
- Escape the backslash first. Then escape the rest. Keep mention elements unescaped.

### Length

- Postiz limits commentary to 3000 characters. Source: Postiz provider file (`maxLength`).
- I did not find the official limit in the pages I read. The Posts API returns `FIELD_LENGTH_TOO_LONG` for `commentary` when too long. Source: posts-api page (API Error Details).

### Token refresh

- Access token: 60 days (`expires_in` 5184000 seconds). Source: https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow
- Changing the requested scope set invalidates older tokens. Users must re-authorize. Source: same page.
- Refresh tokens are available only for "approved Marketing Developer Platform (MDP) partners", for one year. Source: https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens
- For a normal app, plan a reconnect every 60 days. Store `expires_at` and warn users before it.

### Rate limits

- Limits reset every day at midnight UTC. There are two kinds: per application, and per member per application. Exceeding either returns HTTP 429. Source: https://learn.microsoft.com/en-us/linkedin/shared/api-guide/concepts/rate-limits
- Standard limits are not published. Check them in the portal's Analytics tab. Same source.
- Sign In with LinkedIn lists 500 requests per member and 100,000 per app per day. Source: https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2
- Community Management Development tier: 500 per app and 100 per member per day. Source: community-management-overview (FAQ 3).

### Authorization URL and token exchange

- Authorize: `https://www.linkedin.com/oauth/v2/authorization` with `response_type=code`, `client_id`, `redirect_uri`, `state`, `scope`. Source: https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow (Step 2)
- Token exchange: `POST https://www.linkedin.com/oauth/v2/accessToken` with `grant_type=authorization_code`, `code`, `client_id`, `client_secret`, `redirect_uri`. The `redirect_uri` must match the registered one. Source: same page (Step 3, error table: `invalid_redirect_uri`).
- Authorization codes last 30 minutes. Check `state` on return. Source: same page (Step 2).

### App review summary

- Community Management (Development tier): legal organization, verified email, verified organization and website, app verified by the Page's super admin. Source: community-management-app-review.
- Standard tier: privacy policy, data storage compliance, screencast, test credentials. Source: same page.
- LinkedIn and Microsoft names and logos may not appear in the app name. Source: same page.
- Sign In with OpenID Connect does not verify identities. Do not market it as identity verification. Source: sign-in-with-linkedin-v2 page.

---

## 3) Quirks and gotchas with sources

1. **`prompt=none` breaks first-time connections.** Postiz sends `prompt=none` in the authorize URL. For a first-time request, LinkedIn shows a generic "Bummer, something went wrong" error. Do not send it. Sources: https://github.com/gitroomhq/postiz-app/issues/1582 , https://github.com/gitroomhq/postiz-app/issues/2400 . Official: the authorization page says first-time requests go to the consent window, and `prompt` is not in its parameter table. https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow

2. **Org scopes in the personal scope list kill the whole flow.** LinkedIn rejects the entire authorization if any requested scope is not granted. Source: https://github.com/gitroomhq/postiz-app/issues/1582 . Postiz's personal provider still requests org scopes (see the provider file on GitHub).

3. **`checkScopes` on a partial grant.** If the consent screen removes one scope, the token has fewer scopes. Postiz's `checkScopes` then throws `NotEnoughScopes`. Source: https://github.com/gitroomhq/postiz-app/issues/1582 (comments).

4. **Profile picture 403.** LinkedIn media URLs returned 403 when Postiz fetched them server-side. Postiz users fixed it by storing avatars in an object store. Source: https://github.com/gitroomhq/postiz-app/issues/972 . Plan to store avatars ourselves, and do not fail the connect if the picture download fails.

5. **Sunset versions return 426.** Source: https://github.com/gitroomhq/postiz-app/issues/1187 . See "Read first" above.

6. **Company page cannot be connected in the same app as personal login.** Postiz issue #2400 reports that the Page connect fails with "Could not add provider" when it requests `openid profile`. Source: https://github.com/gitroomhq/postiz-app/issues/2400

7. **Personal profile posting cannot mention a company.** One Postiz user reports that a `@` mention of a company from a personal post does not resolve, because the lookup needs org scopes. Source: https://github.com/gitroomhq/postiz-app/issues/1582 (comment by dcarrero, which links issue #2401). I did not reproduce it.

8. **Video part URLs (likely Postiz bug).** Postiz sends every video chunk to `uploadInstructions[0].uploadUrl`, uses its own 2 MB chunk size, and passes an empty `uploadToken`. LinkedIn's docs give each part its own `uploadUrl` and byte range (the first part is 0 to 4194303). This is in the Postiz provider file (`uploadPicture`). Source: https://github.com/gitroomhq/postiz-app/blob/main/libraries/nestjs-libraries/src/integrations/social/linkedin.provider.ts vs https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api . Test before copying.

9. **Personal images cannot be polled.** `w_member_social` tokens get 403 on `GET /rest/images`. Source: images-api page (Permissions). Postiz waits fixed check cycles for that case.

10. **Comment and post version mismatch.** Postiz uses `202306` for comments and `202610` should be used everywhere. Source: Postiz provider file; versioning page.

11. **Hashtags are escaped by Postiz.** Its escape step turns `#` into `\#`, so plain `#tags` are not hashtags. Use the `{hashtag|#|tag}` template if we want tags to link. Source: little-text-format page and Postiz provider file.

12. **Video size spec conflict.** Spec says 500 MB; schema says 5 GB. Source: videos-api page.

13. **Pairwise `sub`.** The member ID can differ between apps. Source: sign-in-with-linkedin-v2 (discovery document).

14. **Restli headers.** Missing `X-Restli-Protocol-Version` or `Linkedin-Version` fails the call. Source: posts-api page (Note), versioning page (What happens if missing).

15. **Create calls have no idempotency key (per Postiz).** Postiz uses a two-step "arm, confirm, publish" process so a timed-out create is not repeated. I did not find an idempotency option in the official docs. Source: Postiz provider file (`checkPostStatus`, `finalizePost`).

16. **Comments with images.** Inline comments with images return 403 "Unpermitted fields ... /content" in some cases. Source: comments-api page (Common Creation Errors).

17. **Member and org mention names.** Organization mention names must match the full name exactly. Source: posts-api page.

18. **Refresh errors fall back to login.** LinkedIn may revoke tokens at any time. Expect to fall back to the normal login flow. Source: programmatic-refresh-tokens page (Note).

---

## 4) What Postiz does that we should match or do better

**Match:**

- Separate scopes for personal and page channels (Postiz does this, but still uses one app; we should use two apps). Source: Postiz provider files.
- Upload media first, then create the post in a separate step. Only create the post once every media item is `AVAILABLE`. Source: Postiz `checkPostStatus`, `finalizePost`.
- Upload media one at a time to avoid holding every file in memory. Source: Postiz `processMediaForPosts` comment.
- Videos are streamed from disk in byte ranges. Source: Postiz `mediaChunk` usage.
- Images above 36,152,320 pixels are downscaled. Non-PNG/JPEG images are converted to JPEG. GIFs pass through unchanged. Source: Postiz `prepareMediaBuffer`.
- PDF carousel: several images become one PDF document post. Source: Postiz `convertImagesToPdfCarousel`.
- Escape commentary with a fixed list, escape the backslash first, and keep mention elements raw. Source: Postiz `fixText`.
- Comments are separate post entries that run after the main post. Source: Postiz `comment`.
- Do not retry a create whose outcome is unknown. Source: Postiz `checkPostStatus` comment.
- Use durable workflow steps for polling instead of timers. This matches our AGENTS.md rule against polling loops. Source: Postiz `checkPostStatus` and AGENTS.md.

**Do better:**

- Use `Linkedin-Version: 202610` from one shared constant. Postiz mixes three versions.
- Do not send `prompt=none`. Do not request org scopes on the personal app.
- Do not stub `vanityName` or other fields. Use the scopes we actually have.
- Fix or test the video part-URL behavior before copying the approach.
- Store `expires_at` per account and warn users about the 60-day limit. Postiz has an open request for this (https://github.com/gitroomhq/postiz-app/issues/2373 , from search results).
- Resolve company URNs once at connect time and store them. Do not look them up at post time.
- Use `GET /rest/posts/<urn>` to check if a timed-out create actually succeeded before retrying.
- Use the hashtag template, not escaping, so hashtags link.
- Do not append `?refresh=` to the redirect URI on token exchange. Postiz does this (`authenticate`). It may cause an `invalid_redirect_uri` error. Source: Postiz provider file and authorization-code-flow error table.
- Give avatars their own storage path and never fail a connect because of an avatar.

---

## 5) Open questions for the owner

1. **Do we need company page posting in v1?** If not, we skip the Community Management app, the review, and the org-scope problem. This is the biggest scope decision.
2. **Are we a registered legal organization with a verified business email and a privacy policy URL?** Community Management access needs all three. Source: community-management-app-review.
3. **Who is the Page super admin who will verify the app?** Source: community-management-app-review.
4. **Is a first comment required in v1?** It needs `w_member_social_feed` (or the org equivalent). We need to check these names exist on our app. Source: comments-api page.
5. **Maximum video size:** 500 MB (spec) or 5 GB (schema)? Source: videos-api page.
6. **Commentary limit:** confirm 3000 characters, and whether the limit counts escaped text. Postiz uses 3000. Source: Postiz provider file.
7. **Carousel:** is a PDF document post acceptable, or do we only support organic multi-image (2 to 20 images)? Source: multiimage-post-api and posts-api pages.
8. **Token expiry:** accept a reconnect every 60 days, or apply for the MDP partner refresh-token program? Source: programmatic-refresh-tokens page.
9. **Do we need to delete posts from LinkedIn?** If yes, we need a delete action in the UI and API. Source: posts-api page.
10. **Redirect URLs for local development:** LinkedIn accepts only absolute `https://` redirect URLs. Do we have a public HTTPS dev host, or do we use a tunnel? Source: authorization-code-flow page.
11. **Personal mentions of company pages:** accept no company tagging from personal posts, or require a page-side workflow? Source: Postiz issue #1582 comment.
12. **Failure visibility:** should LinkedIn processing failures (`PROCESSING_FAILED`) show the server's `processingFailureReason` to the user? Postiz does. Source: Postiz provider file and videos-api page.

---

## Items I could not verify

- The Community Management getting-started page returned 404 when fetched: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-getting-started . The "only product on the app" rule is confirmed from the FAQ on the overview page and from a quote in Postiz issue #1582.
- The exact scope names that `r_basicprofile` needs. Postiz issues say it needs the Community Management product. I did not confirm this on an official page.
- Official commentary character limit.
- Whether Postiz's video upload works for files above one part. This needs a live test.
- Whether our apps will be granted the `_feed` comment permissions.
