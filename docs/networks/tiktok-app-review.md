# TikTok app review: Content Posting resubmission

TikTok rejected the PostJr app (ID 7705223525086349320) on 2026-11-18 with: "Applications intended for personal use or internal company use are not eligible for approval." TikTok's App Review Guidelines say "Apps must not be for private or personal use" and "Apps that are still in development or testing will not be approved". [App Review Guidelines](https://developers.tiktok.com/doc/app-review-guidelines)

## What the reviewer saw

- The demo video (`docs/review/tiktok/demo-postjr.mp4`) is a developer testing: the workspace reads "Personal", the accounts are the owner's own, the drafts are test posts ("Post check…", "Test iPhone image"), the upload is a colour-bar test clip captioned "Testing PostJr with TikTok", and failed test posts sit under "Needs attention".
- The video never shows postjr.com, the website URL on the form, and never shows how a customer signs up. The guidelines ask that the domain in the demo match the website URL.
- The description and the explanation both said "your own posts" and named no customers, sign-up or plans.
- The developer organization that owns the app is named "j-post dev".
- The Terms and Privacy URLs pointed at app.postjr.com, which redirects to postjr.com.
- The explanation said PostJr never requests `video.upload`. Production now runs with `TIKTOK_INBOX=true`, which requests it and offers "Send to TikTok as a draft", so that sentence is no longer true.

## A new app under the PostJr organization (2026-11-19)

TikTok cannot rename an organization ("You cannot change the organization name after you create it") and cannot move an app from one organization to another (Transfer ownership answers "This app is already owned by an organization"). So PostJr has a new app, **PostJr** (ID 7709908077000050696), in the organization **PostJr** (ID 7709909754159842322). The old app (7705223525086349320, organization "j-post dev") stays until the new one is approved, then is deleted with its organization.

- Sandbox **PostJr review** (ID 7709911239090096134) holds the whole setup: icon `docs/review/tiktok/postjr-icon-1024.png` (the site's ferry mark on sand, with margin), name, category Social Networking, the description below, Terms and Privacy on postjr.com, Web with `https://postjr.com/`, Login Kit with the redirect `https://app.postjr.com/v1/channels/oauth/tiktok/callback`, Content Posting API with Direct Post on, and the scopes `user.info.basic`, `video.publish`, `video.upload`.
- `postjr.com` is verified for the app and for the sandbox by DNS TXT records (`tiktok-developers-site-verification=…`); a domain property covers app.postjr.com, where photo links point.
- Production's form cannot be saved without a demo video, so it is filled at submission: **Import > Import from Sandbox** (PostJr review), then the explanation and the video.
- `.env.prod` carries the sandbox's client key and secret until approval, then production's.

**Submitted 2026-11-19:** imported from the sandbox, explanation pasted (979 characters), `docs/review/tiktok/demo-postjr-v2.mp4` attached, reason "Initial submission: PostJr, a paid social media scheduler for creators and small businesses, posting videos to TikTok." Status: In review.

**Checked 2026-11-30:** still In review (app 7709908077000050696), with the portal's note that a high volume of requests may delay it. No email from TikTok since the Nov 18 rejection of the old app. Same on 2026-12-01 and 2026-12-02.

## Fixed in the product

`TIKTOK_AUDITED=true` belongs to the audit, not to the app review (see "Approved 2026-12-23"). Until the audit passes, PostJr refuses to schedule a direct post to a public TikTok account.

- A workspace is named after its person ("Juan's workspace"), and the sidebar shows that name instead of a hard-coded "Personal".
- postjr.com describes PostJr as a social media scheduler for creators and small businesses, from one constant in `apps/site/src/facts.ts`.

## Form changes (owner, in the portal)

1. **Organization:** the new app is in "PostJr" (above).
2. **Description** (114 of 120 characters):

   > A social media scheduler for creators and small businesses: plan posts once, publish to TikTok and other networks.

3. **Terms of Service URL:** `https://postjr.com/terms`. **Privacy Policy URL:** `https://postjr.com/privacy`. Website URL stays `https://postjr.com/`.
4. **Scopes:** keep `user.info.basic`, `video.publish` and `video.upload`; all three are used in production.
5. **Explanation** (replace the old text):

   > PostJr (postjr.com) is a paid social media scheduler for creators and small businesses. Anyone can sign up at postjr.com, start the 7-day trial and pick a plan; each customer connects their own accounts and schedules posts from one calendar.
   > Login Kit, user.info.basic: in Accounts the customer clicks Connect TikTok and authorizes. We read open_id, display name and avatar to show which account is connected and to refuse a reconnect to a different account.
   > Content Posting API, video.publish (Direct Post): the customer writes a caption, adds a video, and in the TikTok card sees their nickname from creator_info, picks who can see it (no default), turns comments, duet and stitch on (off by default, disabled when the creator forbids them) and discloses branded content. At the chosen time we post with those choices and show the status.
   > video.upload: the customer can choose Send to TikTok as a draft instead; the video goes to their TikTok inbox to finish in the TikTok app.

6. **Demo video:** replace `demo-postjr.mp4` with the new recording below. Remove the old one.

## Before recording

- Deploy the product fixes above, so the sidebar shows the person's workspace name.
- Sign up a fresh account at postjr.com with a real name (for example the owner's). Do not reuse the development workspace with its test posts.
- Add the new workspace's id to `REVIEW_WORKSPACES` in `.env.prod` and deploy, or TikTok shows as "Coming soon" for it. Decide whether the account starts the trial with a card (shows the paid product end to end; cancel afterwards) or is added to `BILLING_EXEMPT_WORKSPACES`.
- The app has not been approved before, so TikTok requires the sandbox app in the demo (the consent screen reads "PostJr (Sandbox)").
- The TikTok account for the demo is **@jhonra121**, a private account and a sandbox target user (with macrosios). TikTok refuses an unaudited app's direct post to a public account ("your TikTok account must be private"), so the demo account must be private. Every direct post goes out as **Only me**; the draft goes to the inbox and is never finished.
- Use a real-looking vertical clip with a normal caption, not a test pattern or "Testing PostJr".

## Shot list (one take, 2 to 3 minutes, browser at a normal window size)

1. Open `https://postjr.com/`. Scroll the home page briefly, open Pricing to show the plans, and point at the Terms and Privacy links in the footer.
2. Click the sign-up button; it goes to app.postjr.com. Sign up as a new customer. If the trial step shows, choose a plan and start the trial.
3. In the app, show the sidebar with the person's workspace name. Open **Accounts**, click **Connect TikTok**.
4. On TikTok's consent screen, show the app name and the permissions (`user.info.basic`, `video.publish`, `video.upload`), sign in as @jhonra121 and authorize.
5. Back in Accounts, show the connected TikTok account with its display name and avatar (user.info.basic).
6. Click **New post**. Write a normal caption, pick the TikTok account, attach the clip.
7. In the TikTok card: show the creator's nickname, open **Who can see this**, show the choices, and pick **Only me** (it starts empty), switch comments on, and open the branded content disclosure and leave it off.
8. Choose a time a minute or two ahead and click **Schedule**. Show the post in the Agenda as scheduled, then as published.
9. Open @jhonra121's profile in the TikTok app and show the video, marked private (Direct Post, video.publish).
10. Back in PostJr, make a second post and choose **Send to TikTok as a draft**. Publish it, then show TikTok's inbox notification or the draft in the TikTok app (video.upload). Leave the draft unfinished. In the sandbox on 2026-11-19, TikTok answered `SEND_TO_USER_INBOX` for both drafts sent (PostJr shows "Sent as draft"), but no notification appeared in the app's Inbox or System notifications, so the submitted demo (`docs/review/tiktok/demo-postjr-v2.mp4`) ends on the private post instead.
11. Optional: open Settings and show where the customer manages the plan and deletes the account.

Keep the address bar visible throughout, so the reviewer sees postjr.com and app.postjr.com.

## Rejected 2026-12-03 (app 7709908077000050696)

Email "Your app status update" (Dec 3, 00:03) gave no reasons; the portal's "See why" names the field **Website URL** with three notes:

1. The demo video does not clearly show the complete website interface or the full website URL; record full screen (or properly oriented) so both show during the flow. `demo-postjr-v2.mp4` is 1800x1204 with no browser address bar and caption bars over the bottom.
2. Demo videos must not be recorded with AI agents, automated tools or screen simulation; the developer must click through the whole flow by hand. v2 was recorded by automation (captioned steps, synthetic cursor).
3. The Website URL is invalid, blank, errors or is not fully developed. On 2026-12-03 `https://postjr.com/`, `/privacy` and `/terms` answered 200 to every user agent tried, http and www redirect to it, and the page renders. What a reviewer can read as unfinished: the home page lists TikTok under "Coming soon", and /schedule-tiktok-posts says PostJr cannot publish to TikTok until TikTok approves the app.

Next submission: the owner records the shot list above by hand, in a normal browser window with the address bar visible from postjr.com onward, no captions or overlays. Status in the portal: Not approved; "Return to Draft" reopens the form.

## Recording the demo (v3, by hand)

Everything except the recording is done (2026-12-03): the site no longer says "coming soon" (a70ab83c), and the review workspace (reviewer@postjr.com) has no TikTok account connected, no test posts, and TikTok's Connect button. Change reviewer@postjr.com's password before recording.

Two recordings, both by hand: the computer screen (the whole flow) and the iPhone screen (the TikTok app). The portal takes up to 5 files of 50 MB.

### Before you press record
1. Use @macrosios (a sandbox target user). It is public today, and TikTok refuses an unaudited app's direct post to a public account, so in the TikTok app turn on Settings and privacy > Privacy > Private account before recording; turn it off after. Sign in to TikTok on the iPhone as @macrosios, and on tiktok.com in Chrome too, so the consent screen picks it.
2. Chrome: one normal window, maximized, at 100% zoom; close other tabs; hide the bookmarks bar (Ctrl+Shift+B); no extensions popping up. Sign out of app.postjr.com in this window.
3. Have the clip ready: Desktop\postjr-week-in-two-minutes.mp4 (vertical, 16 s).
4. Recorder: Snipping Tool, Record (Win+Shift+R), drag over the WHOLE screen so the address bar and taskbar clock show. No captions, no zoom, no edits, no music. 1080p is enough; keep it under 50 MB (5 to 6 minutes is fine).

### Recording 1: the website and PostJr (one take)
1. Type postjr.com in the address bar and press Enter. Scroll the home page slowly to the bottom. Point the mouse at Terms and Privacy in the footer.
2. Click Pricing. Pause on the three plans. Click Terms, then Privacy, each for a second.
3. Click Sign in (top right). The address bar now reads app.postjr.com. Sign in as reviewer@postjr.com.
4. Click Accounts. Show the connected Bluesky and Mastodon accounts, then click Connect next to TikTok.
5. On TikTok's screen: pause so the app name (PostJr) and the permissions show, then Authorize as @macrosios.
6. Back in Accounts: hover the new @macrosios row, showing its name and photo (user.info.basic).
7. Click New post. Type a normal caption, for example: "Plan your week of posts in two minutes. Write once, pick your accounts, done." Click Add recipient and pick @macrosios. Click Attach media and choose the clip.
8. Open TikTok settings for @macrosios in the composer: point at the creator's name, open "Who can see this" and show the choices, pick "Only me". Turn Comments on. Open the disclosure ("promotional content") and leave it off. Show the AI-generated switch off.
9. Choose Pick a time, set it 2 minutes from now, click Schedule. Open Agenda and show the post as Scheduled. Wait on screen until it turns Published (about 2 to 3 minutes; do not cut).
10. Click New post again. Short caption, @macrosios, attach the same clip. In TikTok settings choose "Send to your TikTok inbox as a draft". Click "Send draft now". Show the row reading "Sent as draft" in History.
11. Open Settings > Account and point at the plan and Delete account. Stop recording.

### Recording 2: the iPhone (one take, iPhone screen recording)
1. Start Screen Recording from Control Center. Open TikTok.
2. Profile: show the new video with its "Only me"/private mark and play it for 2 seconds (video.publish).
3. Inbox: open Inbox (and System notifications) and show the draft notification from PostJr; tap it to open the draft, then leave without posting (video.upload). If no notification shows, open Profile > Drafts if it is there; say nothing, just show what is there. Stop recording.

### Submit
1. developers.tiktok.com > PostJr > Production > Return to Draft.
2. App review: delete demo-postjr-v2.mp4, upload both new files (Windows recording first). Keep the description, URLs, scopes and explanation as they are.
3. Submit for review. Tell me when it's in, and I'll note the date here.

## Resubmitted 2026-12-14 (v3, recorded by hand)

Status: In review (app 7709908077000050696), with the portal's note that reviews are taking longer than usual.

- Return to Draft cleared the app icon; `docs/review/tiktok/postjr-icon-1024.png` was uploaded again. Description, URLs, scopes, redirect URI and the 979-character explanation were unchanged.
- Demo files: `demo-postjr-v2.mp4` removed. Uploaded `postjr-tiktok-review-computer.mp4` (the owner's full-screen Windows recording, 6:17, 2062x2158, re-encoded from 344 MB to 23 MB with no edits) and `postjr-tiktok-review-iphone.mp4` (33 MB, 21 s: @jhonra121's profile with the private posts, Inbox, "Your content from PostJr is ready", the draft opened to the Post screen). Both are in `C:\Users\jhonr\Videos\Screen Recordings`.
- The demo used **@jhonra121** (private, sandbox target user), not @macrosios. In PostJr: direct post 01M9TMMP9P810SF262PYDXR9GZ published Only me; video draft 01M9TMREFZ5ZWP6BR0K9EZBVE0 sent to the inbox at 16:04 UTC.
- Known risk: the direct post's caption reads "test post", and the guidelines turn away apps "still in development or testing".
- Reason given: "New demo recorded by hand, full screen with the postjr.com address bar, plus the TikTok app showing the post and draft."

## Approved 2026-12-23 (app 7709908077000050696)

Email "Your app status update" from noreply@dev.tiktok.com: "Your app is approved!" The portal says "This version of PostJr has been live since Dec 23, 2026 9:06 AM", with Login Kit, Content Posting API and the scopes `user.info.basic`, `video.publish` and `video.upload`.

What it allows, by TikTok's own pages ([Content Sharing Guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines/), [Upload Content as a Draft](https://developers.tiktok.com/doc/content-posting-api-get-started-upload-content/)):

- Any TikTok account can connect with the production keys. The sandbox keys work only for its target users.
- Drafts to the inbox (`video.upload`) work for every connected account, at most 5 unfinished ones per account in 24 hours.
- Direct posts (`video.publish`) stay limited until a separate audit: "Only me", to private accounts, for at most 5 accounts in 24 hours. The portal says so under Content Posting API > Direct Post: "To lift these restrictions, apply for an audit."

Steps on approval:

1. `.env.prod`: the production client key and secret in place of the sandbox's, and `tiktok` out of `NETWORKS_IN_REVIEW`. Deploy.
2. Reconnect each TikTok account connected with the sandbox keys. TikTok gives the account a new id; PostJr matches it by handle and keeps the channel and its scheduled posts.
3. Apply for the audit at https://developers.tiktok.com/application/content-posting-api (submitted 2026-12-23).
   Its answers and shot list are under "Audit application" below.
4. **When the audit passes:** set `TIKTOK_AUDITED=true` and deploy. Then remove what the audit made untrue: `LIST_NAMES` and `TIKTOK_DRAFTS` in `apps/site/src/network-pages.ts`, the TikTok page's text, "direct TikTok posts" and "TikTok (as drafts)" on the comparison and best-of pages, and the two "Until TikTok audits PostJr" lines in `TikTokSettings.tsx`.

## Audit application (Direct Post), submitted 2026-12-23

Form: https://developers.tiktok.com/application/content-posting-api. Submitted on 2026-12-23 at 11:12 AM Central. TikTok's page says: "You will hear back from us in 2-4 weeks. Refresh your Manage apps page to check your application status." The answers are kept here in case TikTok asks for changes. Before submitting, TikTok videos moved to `PULL_FROM_URL`, the method photos already used (ba8e6aca).

### Answers

- **Organization:** PostJr. **Website:** `https://postjr.com/`. **App ID:** 7709908077000050696. **TikTok representative:** blank. **Full name:** optional, left blank.
- **What the organization does:**

  > PostJr is a social media scheduler for creators and small businesses. Customers sign up at postjr.com, connect their own TikTok account with Login Kit, and plan their videos and photo posts on one calendar next to their other networks. At the time they choose, PostJr sends the post to their own TikTok account through the Content Posting API, as a draft in their TikTok inbox or as a direct post with the privacy, interaction and commercial content choices they made. Customers post only their own content to their own accounts. PostJr does not copy content from other platforms.

- **Goal:** what PostJr is, how people sign up, the approval on Dec 23 with its three scopes, drafts today and the request for direct posts. Then the guidelines, point by point: creator_info and the nickname, privacy with no default, interactions off by default and greyed out when the creator disabled them, no Duet or Stitch on photos, the disclosure options, branded content never private, the maximum duration check, the Music Usage and Branded Content line before scheduling, the status shown, and no watermark or promotional text.
- **Accounts posting per day:** Less than 100 (a cap of 100). The owner approved this number. The bracket held the count from the database on the day. Reason:

  > PostJr opened to the public in November 2026 and has [registered users] registered users today. TikTok connections opened to all customers on December 23, 2026, the day TikTok approved our app. PostJr limits each TikTok account to 25 posts in 24 hours. We expect fewer than 100 accounts to publish on any day in the coming months, and we will ask for a higher cap if usage grows past that.

- **TikTok data saved:**

  > From the token response: open_id, access_token and refresh_token (encrypted), their expiry times, and scope. From creator_info: creator_username and creator_nickname. The avatar, privacy options, interaction settings and maximum duration are read when needed and not saved. From publishing: publish_id, the post's status and fail_reason as shown to the customer, and the public post id when TikTok returns one, to link to the post.

### Recording (by hand, live app, up to 3 MP4 files of 50 MB)

Sent: `postjr-tiktok-audit-2026-12-23.mp4`, the owner's 5:33 screen recording, re-encoded from 301 MB to 18.3 MB. It is in `C:\Users\jhonr\Videos\Screen Recordings`. It followed the shot list below.

The Dec 14 recordings do not fit: the consent screen says "PostJr (Sandbox)", the caption is "test post", and the disclosure options are never opened. TikTok refuses recordings made by automated tools.

Before recording: connect with the live app, use a private TikTok account (direct posts need one until the audit passes), and have your own vertical video and a normal caption ready. Record the whole screen with the address bar visible and the text large enough to read.

1. Open postjr.com, click Sign in, open Accounts.
2. Connect or reconnect TikTok. Pause on TikTok's screen so "PostJr" and the permissions can be read, then authorize.
3. New post: choose the TikTok account, attach the video, write the caption. Show the preview.
4. Open the TikTok settings. Point at the nickname. Open "Who can see this" while it is still empty and show the choices.
5. Show comments, Duet and Stitch off, then turn comments on.
6. Turn the disclosure on. Choose Your brand and show its label message, then Branded content and its message. With Branded content on, show that "Only me" cannot be chosen. Turn the disclosure off and choose "Only me".
7. Pause on the Music Usage Confirmation line. Schedule the post two minutes ahead.
8. Show it as scheduled, then publishing, then published, without cutting.
9. Show the post on TikTok, on tiktok.com or in a phone recording.
