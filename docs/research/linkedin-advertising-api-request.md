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

## Community Management API (app 264658229, "PostJr Pages")

Created 2026-12-13 for posting to the PostJr Page, since LinkedIn requires this product to be alone on its app. The app is verified by the PostJr Page (https://www.linkedin.com/company/postjr/), support@postjr.com is verified as its business email, and the API terms are accepted. The Development tier access form opened that day and must be submitted by 2027-01-03 (21 days), from the app's Products tab, "Access request form". Nothing has been submitted.

The form says the product is "only available for legal registered entities (e.g. LLC, Corporations, 501(c), etc.) and not individual developers", and LinkedIn checks the registered name, domain and address. The PostJr Page lists its type as Self Employed. Without a registered business, the request is likely to be refused, and a refused app cannot apply again.

Answers for the owner, page by page:

- Organization's legal name, alternate legal name, registered street address, city, state, zip, country: the owner's registered business details.
- Organization website: https://postjr.com
- Primary use case: Platform (integrate LinkedIn into an externalized self-service SaaS platform).
- Other use cases: Page management; Page analytics.
- Use case text: the same as "Use case (paste)" above, items 1 and 4. Leave out comments and refresh tokens, which are not part of this product.
