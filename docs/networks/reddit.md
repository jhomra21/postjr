# Reddit

PostJr submits a text post or a single-image post to one subreddit, as the connected Reddit user. Later parts of a thread become comments on the post. It reads the subreddits the person follows (to suggest them), a subreddit's posting requirements and flairs, and the person's own submitted listing (to find a post whose answer was lost). It deletes a post on request. Link posts, galleries, video, polls, crossposts, scheduling on Reddit's side, voting, messages and moderation are not built.

The adapter is `packages/providers/src/reddit.ts`; the fake network is `e2e/fake/reddit.ts`; the end-to-end check is `e2e/specs/reddit.spec.ts`. Facts below were read from Reddit's documentation and from Postiz's public code on 15 November 2026.

## What the owner sets up

PostJr needs a **Reddit Data API app, type "web app", made at https://www.reddit.com/prefs/apps**. It does **not** need a Devvit app: https://developers.reddit.com/new/success (the page that opened after the owner's first attempt) is Reddit's developer platform for apps that run inside Reddit, and gives no OAuth client for acting as a user from outside.

1. Sign in to Reddit with the account that will own the app (use a dedicated account, not a personal one) and open https://www.reddit.com/prefs/apps. Under "are you a developer? create an app", press **create another app**.
2. Name: `PostJr`. Type: **web app**. Description and about URL: PostJr's. **Redirect URI, exactly: `https://app.postjr.com/v1/channels/oauth/reddit/callback`**. Create it. The client ID is the string under the app's name (under "web app"); the secret is shown as "secret".
3. **Get written approval before launch.** Reddit's Responsible Builder Policy requires approval before any Data API access, and says commercial use needs Reddit's explicit written permission (see "Approval" below). PostJr is a paid product, so it is commercial: file the request through Reddit's support form (https://support.reddithelp.com/hc/en-us/requests/new?ticket_form_id=14868593862164, "Data API access"; the commercial/enterprise route is the same help centre's contact form named in the policy) and say what PostJr does with the scopes below. Also register the app and get its App profile label (https://developers.reddit.com/app-registration). Until approval, new apps may be limited or have their tokens refused; expect to be asked for a demo.
4. Put the credentials in the deploy's environment (the owner's `.env.prod`) so alchemy passes them to the Worker (names in `.env.example` and `infra/alchemy/alchemy.run.ts`): `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, and `REDDIT_USERNAME`, the Reddit username of the app's owner, which Reddit's User-Agent format names (`web:com.postjr.app:v1.0 (by /u/<REDDIT_USERNAME>)`). Without the client ID and secret, Reddit is absent from "Add an account" and `GET /v1/health` reports `networks.reddit: false`. There is no webhook.
5. After the first real connect: post once to a test subreddit, open the post, and delete it from PostJr. Check the connected account's profile at https://www.reddit.com/prefs/apps shows the grant, and that `X-Ratelimit-Remaining` in the receipts is not near zero.

Scopes PostJr asks for, all with `duration=permanent`: `identity` (who is connected), `submit` (post and comment), `read` (post requirements), `edit` (delete a post), `flair` (a subreddit's flairs), `mysubreddits` (the subreddits the person follows, for the composer), `history` (the person's own submitted listing and comments, where a lost answer is looked up). A consent that withholds one is refused with "PostJr needs permission to ...".

## What a post is

- One account is the person. **The subreddit is chosen for each post; there is no default**, and it is chosen in the Reddit preview card in the composer, which keeps "Schedule" off until it is, with a per-account message ("Choose a subreddit for this Reddit post (a name such as r/webdev or its link)."). The field suggests the subreddits the person follows (`GET /subreddits/mine/subscriber`) and takes any other name, `r/name`, or the subreddit's link. The name is saved without `r/`.
- **Flair.** Once a subreddit is chosen PostJr asks Reddit for its flairs (`GET /r/{sub}/api/link_flair_v2`) and requirements (`GET /api/v1/{sub}/post_requirements`). When Reddit says a flair is required (`is_flair_required`), the flair has no default either and the post waits for the choice ("r/flair_needed needs a flair on every post. Choose one."). Otherwise "No flair" is an answer. The server asks Reddit again when it posts, because rules change.
- **NSFW** and **Spoiler** are off unless the person turns them on.
- **Title** is the first line of the text, 1 to 300 characters (Reddit's `title` limit). A longer first line is refused when scheduling, not cut. The **body** is the rest, up to 40,000 characters.
- **An image post** (kind `image`) holds the title and one image (JPEG, PNG or GIF). Lines after the title would be dropped, so an image with a body is refused with the fix ("A Reddit image post takes a title only."). The image goes up in two steps: `POST /api/media/asset.json` leases an S3 address, then the file goes to it as multipart form data; the `<Location>` in S3's answer is the `url` of the submit. Video, more than one image and galleries are not built (the composer says what Reddit takes).
- **Thread parts** after the first are comments on the post (`POST /api/comment`, `thing_id` the post's fullname), as Instagram's are. They go after the post exists, each with its own timing, and a refused comment ends the thread and leaves the post published, as Instagram's does.
- **Limits per account:** 10 posts in 24 hours (`POSTS_PER_DAY`); this is PostJr's own number, chosen conservatively. Reddit documents no per-account post limit (see "Rate limits").
- **Delete from Reddit:** `POST /api/del` with the fullname. Reddit answers 200 for something already gone, which counts as deleted.
- **Reconnect:** a refused refresh token (Reddit answers `invalid_grant` in an HTTP 200 or a 4xx) sets the account to "needs reconnecting" and the copy fails with `unauthorized`.

## OAuth

Authorization: `https://www.reddit.com/api/v1/authorize?client_id=&response_type=code&state=&redirect_uri=&duration=permanent&scope=`. Token: `POST https://www.reddit.com/api/v1/access_token`, HTTP Basic with the client ID and secret, form `grant_type=authorization_code&code=&redirect_uri=`. The answer holds `access_token`, `refresh_token` (only with `duration=permanent`), `expires_in` (one hour) and `scope`. A refresh (`grant_type=refresh_token`) answers a new access token and **no** new refresh token: the one saved at connect keeps working until the person revokes the app at https://www.reddit.com/prefs/apps. API calls go to `https://oauth.reddit.com` with `Authorization: bearer <token>`. Every request, token calls included, carries `User-Agent: <platform>:<app ID>:<version string> (by /u/<reddit username>)`; Reddit throttles or blocks anything else (the fake network answers 429 to a missing one, as Reddit does).

## Rate limits

The free tier allows **100 requests a minute per OAuth client id**, averaged over 10 minutes, and answers `X-Ratelimit-Used`, `X-Ratelimit-Remaining` and `X-Ratelimit-Reset` (seconds to the end of the period). All PostJr workspaces share one client id, so the budget is shared (`docs/abuse-limits.md`).

A 429 is never a failure: the copy goes back to scheduled until `X-Ratelimit-Reset` (or `Retry-After`), without spending its attempts. Reddit's separate posting limit for an account answers HTTP 200 with `RATELIMIT` and a sentence such as "you are doing that too much. try again in 3 minutes."; PostJr reads the number from that sentence, and waits 10 minutes when there is none.

## Unknown outcomes

`/api/submit` answers HTTP 200 with refusals in `json.errors` (`[[CODE, message, field]]`). PostJr reads them as errors: `RATELIMIT` waits; `USER_REQUIRED` is a refused sign-in; the rest are refusals that lead to the fix: `SUBREDDIT_NOEXIST` and `SUBREDDIT_NOTALLOWED` (choose another subreddit), `NO_SELFS`, `NO_LINKS`, `NO_IMAGES` (the subreddit takes no text or no image posts), `FLAIR_REQUIRED` and `BAD_FLAIR` (choose a flair). Content refusals mark the copy `contentRejected`, so the fix leads and Retry comes second.

The adapter saves `{subreddit, title, since}` before it submits. If the answer is lost, or Reddit answers 5xx, the copy is "unconfirmed" and never sent again blindly. After the publisher's settle wait, reconcile reads the person's own `/user/{name}/submitted` (25 newest) for a post in the same subreddit with the same title created no earlier than a minute before the first attempt. One match is `Found`; none is `Absent` (so a retry is allowed); several is `Unknown`; a failed read is `Unknown` (`docs/state-machines/publishing.md`).

An image post's submit answers only a websocket address, not an id, so after it the copy waits in the "post" phase and looks in the same listing (first after 10 seconds, then again, for up to 30 minutes), never submitting again. The listing can lag by minutes.

## Approval

Facts from Reddit's own pages:

- Responsible Builder Policy (https://support.reddithelp.com/hc/en-us/articles/42728983564564-Responsible-Builder-Policy): approval is required before any Data API access; non-commercial and moderator tools should be built on Devvit; **commercial use needs explicit written approval** (the policy points to the enterprise contact form); other Data API uses file a request through the support form; apps and bots must be registered and carry an App profile label; apps may only access the subreddits and actions they need and need explicit user consent; enforcement can revoke tokens and suspend apps.
- Prohibited by the same policy: manipulating votes or karma, circumventing bans or blocks, spam (including **posting identical or substantially similar content across subreddits**), and training AI on Reddit data. PostJr posts to one subreddit per copy and does not fan one text out to several; a person who schedules the same text to many subreddits through many copies is doing what the policy names, and PostJr's per-account cap is the guard.
- Developer Platform & Accessing Reddit Data (https://support.reddithelp.com/hc/en-us/articles/14945211791892-Developer-Platform-Accessing-Reddit-Data): commercial purposes, including features offered for a fee, need Reddit's permission or a contract; hosted traffic must use valid OAuth.
- Reddit Data API Wiki (https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki): OAuth is required, the User-Agent format above, the 100 requests a minute free tier, and content that a user deleted must be removed from what an app keeps (within about 48 hours). PostJr stores no Reddit content beyond the post's own id and URL.
- Reports in r/redditdev in 2026 say new Data API requests are often declined or take long. **This is the main launch risk**: plan for a refusal and for answering Reddit's questions. If the request is declined, the adapter cannot be switched on; leave the secrets unset and Reddit stays hidden.

## Postiz comparison (behaviour only; AGPL-3.0, no code copied)

Read in `libraries/nestjs-libraries/src/integrations/social/reddit.provider.ts` of https://github.com/gitroomhq/postiz-app:

- Same OAuth shape: scopes `read identity submit flair`, Basic-auth token exchange, `/api/v1/me`, a per-post list of subreddits (PostJr sends one subreddit per copy: it is the required choice of that copy), subreddit search, `post_requirements`, and flairs from `link_flair_v2`.
- Media: leases at `/api/media/asset`, posts the file to the returned S3 action with its fields, and uses the XML `<Location>` as the submit `url`. A video needs a poster; one media file per post. PostJr does the same for one image and leaves video out.
- A media submit answers only a websocket address; Postiz recovers the post id from `/user/{name}/submitted?limit=25&sort=new` by subreddit, title and time, and notes the listing can lag. PostJr does the same, with a saved reference before the submit and a wait.
- Submit answers HTTP 200 with `json.errors`; Postiz retries when all errors are `RATELIMIT`. PostJr waits for the time in Reddit's sentence and does not spend attempts.
- Pitfalls it shows that PostJr guards against: duplicates when a crashed run replays the submit (PostJr saves the reference first and reconciles by lookup), the listing lagging (the settle wait and the "post" phase), a one-request-a-second concurrency cap (PostJr sends one call per queue message), and subreddits that refuse a post type (their refusals lead to the fix).

Where Postiz and the official documents disagree, PostJr follows the official documents:

- **Body length.** Postiz limits a post to 10,000 characters. PostJr uses 40,000 for a text post's body, which is Reddit's own limit for a self post as shown in its UI and API errors (`TOO_LONG`); this figure was not found in the generated API documentation, so it is the one number here that is not from a fetched page. The 300-character title limit is in `POST /api/submit`'s documentation.
- **User-Agent.** Postiz sends none that follows Reddit's format; the Data API Wiki requires one, so PostJr sends `web:com.postjr.app:v1.0 (by /u/<owner>)` on every call.

## Facts not confirmed in Reddit's published API documentation

- `POST /api/del` is not in the generated API reference at https://www.reddit.com/dev/api/oauth, but exists (PRAW's `del` endpoint, scope `edit`) and is what Postiz-like tools use.
- `POST /api/media/asset.json` (the image lease) is undocumented; it is the call Reddit's own site and PRAW use. If Reddit changes it, image posts fail with "Reddit's image storage refused the image" and text posts keep working.
- The `json.errors` codes listed above come from experience with the API and from Postiz's handling; the generated reference lists the endpoint's parameters but not every code.

## Not covered

Link posts, galleries, video, polls, crossposts, edits after posting, replies to other people's posts, scheduling on Reddit's side (PostJr sends at the time itself), analytics, and subreddit rules text (PostJr shows what the API reports, not a subreddit's written rules; some subreddits remove posts a rule would refuse, which Reddit does not report at submit time).
