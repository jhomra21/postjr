# LinkedIn Advertising API: access request answers

Draft answers for the Development tier form on app 264250075 (PostJr), written 2026-11-14. The form asks for organization details and the use case; the owner fills in the legal fields and submits.

## Why PostJr asks

Posting already works through Share on LinkedIn (`w_member_social`). A comment through the API answers `403 ACCESS_DENIED: partnerApiSocialActions.CREATE` (tested 2026-11-14 on the owner's own post), refresh tokens are not issued, and company Pages cannot be connected. Postiz asks for the same product for the same reasons (docs.postiz.com/providers/linkedin).

## Organization

- Name: PostJr
- Website: https://postjr.com
- LinkedIn Page: PostJr (verified as the app's owner on 2026-11-14)
- Business email: an @postjr.com address (mail forwards to the owner's inbox)
- Legal form, address, country: owner to fill in

## Use case (paste)

PostJr is a social media scheduler for small businesses and creators. A member connects their own LinkedIn profile, and optionally the company Pages they administer, writes a post, picks a time, and PostJr publishes it then.

We need this product to:

1. Let members connect the LinkedIn Pages they administer and publish scheduled posts to those Pages (`w_organization_social`, `rw_organization_admin`).
2. Publish a member's follow-up text as the first comment on their own scheduled post, at the time they choose, on their profile or their Page.
3. Keep a member connected with refresh tokens, so a scheduled post does not fail because the 60-day access token lapsed.
4. Show a Page admin the reach of their own posts (views, clicks, comments) on their own Page (`r_organization_social`).

PostJr does not run ads, read other members' content, scrape data, send messages, or automate engagement on posts the member did not create. Tokens are encrypted at rest and stay on our servers; members can disconnect at any time, and their data is deleted on request (https://app.postjr.com/data-deletion). Privacy policy: https://app.postjr.com/privacy.
