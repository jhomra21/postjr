import { TRIAL_DAYS } from "@postjr/domain/billing"
import { COMMENTS, POSTS_PER_DAY, rulesFor, THREADS, VIDEO_TARGET, type Network, type NetworkRules } from "@postjr/domain/networks"
import { esc, logo } from "./layout.ts"
import { limitPageOf, NETWORK_PAGES } from "./networks.ts"
import { APP, type Faq, type Page } from "./page.ts"
import { PRICE_TEXT } from "./plans.ts"
import { videoNote } from "./videos.ts"

type Id = Exclude<Network, "fake">

interface Copy {
  readonly title: string
  readonly description: string
  readonly headline: string
  readonly lede: string
  /** Set while the network has not yet approved PostJr's app: what PostJr does with the network, then that connecting opens once it approves. */
  readonly approval?: string
  /** A demo video, shown under the lede. */
  readonly video?: Parameters<typeof videoNote>[0]
  /** Who approves the app while `approval` is set; Meta unless this says otherwise. */
  readonly approvedBy?: string
  readonly counted: string
  readonly does: ReadonlyArray<string>
  readonly know: ReadonlyArray<string>
  readonly faq: Faq
}

/** Bytes as people write them: 5 MB, 8 MB, 976 KB. */
const size = (bytes: number) => {
  const whole = [1_048_576, 1_000_000].map((unit) => bytes / unit).find((n) => n >= 1 && Number.isInteger(n))

  return whole ? `${whole} MB` : bytes >= 1_000_000 ? `${+(bytes / 1_000_000).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`
}

const minutes = (ms: number) => (ms < 60_000 ? `${ms / 1000} seconds` : `${ms / 60_000} minutes`)

const imageTypes = (rules: NetworkRules) => (rules.imageMimes ? [...rules.imageMimes].map((m) => m.slice(6).toUpperCase()).join(", ") : "JPEG, PNG, WebP, GIF")

const videoRows = (rules: NetworkRules): ReadonlyArray<readonly [string, string]> => {
  const v = rules.video

  if (!v) return [["Video", "Not sent yet"]]

  const length = v.maxDurationMs === null ? "no length limit that PostJr checks" : `${v.minDurationMs ? `${minutes(v.minDurationMs)} to ` : "up to "}${minutes(v.maxDurationMs)}`

  return [
    ["Video", rules.mixedMedia ? `One video as a reel, or mixed with images in a carousel, ${length}` : `One video, alone in the post, ${length}`],
    ["Video file size", `Up to ${size(Math.min(v.maxBytes, VIDEO_TARGET.maxBytes))} (PostJr's upload limit)`],
    ...(v.minSide ? [["Video size", `At least ${v.minSide} pixels on each side`] as const] : []),
  ]
}

const imageRows = (rules: NetworkRules): ReadonlyArray<readonly [string, string]> =>
  rules.maxImages === 0
    ? [["Images", `Not accepted. ${rules.label} takes video only.`]]
    : [
        ["Images", `Up to ${rules.maxImages} per post${rules.requiresMedia ? ", and the post needs an image or a video" : ""}`],
        ["Image types", imageTypes(rules)],
        ["Image file size", `Up to ${size(rules.imageBytes)}`],
        ...(rules.imageAspect ? [["Image shape", `${rules.imageAspect.label} (width to height)`] as const] : []),
      ]

const limitsTable = (id: Id, copy: Copy) => {
  const rules = rulesFor(id)

  const rows: ReadonlyArray<readonly [string, string]> = [
    ["Text", `Up to ${rules.maxChars.toLocaleString("en")} characters${rules.photoMaxChars ? ` (${rules.photoMaxChars.toLocaleString("en")} on a photo post)` : ""}. ${copy.counted}`],
    ...imageRows(rules),
    ...videoRows(rules),
    ["Threads of follow-up posts", THREADS.has(id) ? "Yes, each part a reply to the one before, sent at once, after a wait, or once the post gets enough likes or comments" : COMMENTS.has(id) ? "Yes, as comments under the post, sent at once, after a wait, or once it gets enough likes or comments" : "No, PostJr sends the first part only"],
  ]

  return `<div class="table-wrap"><table><caption class="sr-only">Limits PostJr checks for ${esc(rules.label)}</caption><thead><tr><th scope="col">What</th><th scope="col">Limit</th></tr></thead><tbody>${rows.map(([k, v]) => `<tr><th scope="row">${k}</th><td>${esc(v)}</td></tr>`).join("")}</tbody></table></div>`
}

const COPY: Record<Id, Copy> = {
  x: {
    title: "Schedule X (Twitter) Posts and Threads | PostJr",
    description: `Schedule X posts and threads from one calendar. PostJr counts characters the way X does, checks images, and publishes at the time you choose. ${TRIAL_DAYS} days free.`,
    headline: "Schedule X posts and threads",
    lede: "Write the post, pick your X account, choose a time. PostJr counts it the way X counts it and publishes it at that time.",
    counted: "A link counts as 23 characters, and characters such as Chinese, Japanese and Korean count double, as X counts them.",
    does: [
      "Shows the X preview next to your text, so a cut-off line or a wrong image is visible before it goes out.",
      "Sends a thread: write the first post and each follow-up, and send the rest at once, after a wait, or once the first post gets enough likes or comments.",
      "Warns when a post breaks an X rule, such as more than one $cashtag in a post sent through the API.",
      "Sends a post to an X Community when you paste the community's link.",
      "Deletes a published post from X, from the calendar or through the API.",
    ],
    know: [
      "PostJr keeps every X account to 280 characters, including accounts with X Premium.",
      "X accepts JPEG, PNG and WebP from PostJr. GIFs are not sent.",
      "X connects the account signed in on x.com in your browser. To connect another account, switch accounts on x.com first.",
    ],
    faq: [
      ["How many characters can an X post have in PostJr?", "280. A link counts as 23 characters whatever its length, and characters outside the Latin ranges count double, as in X's own counter."],
      ["Can I schedule an X thread?", "Yes. Add follow-up parts under the first post. PostJr sends each as a reply to the one before it, at once, after a wait, or once the first post reaches the likes or comments you choose."],
      ["Does PostJr publish when my computer is off?", "Yes. Publishing runs on Cloudflare, so nothing has to be open on your side."],
    ],
  },
  bluesky: {
    title: "Can You Schedule Bluesky Posts? Yes, With PostJr",
    description: `Bluesky has no built-in post scheduler. PostJr schedules Bluesky posts and threads, counts the 300-grapheme limit as Bluesky does, and posts on time. ${TRIAL_DAYS} days free.`,
    headline: "Schedule Bluesky posts and threads",
    video: "bluesky",
    lede: "Not in Bluesky's own app, but yes with a scheduler. Connect Bluesky to PostJr with an app password, write once, and choose a time. PostJr checks the post against Bluesky's limits and publishes it when the time comes.",
    counted: "Bluesky counts what you see as one character each (graphemes), so an emoji is one, and caps the post at 3,000 bytes as well.",
    does: [
      "Counts graphemes and bytes the way Bluesky does, and tells you which limit a post breaks.",
      "Turns links, @mentions and hashtags into Bluesky's rich text.",
      "Sends a thread as a chain of replies, with an optional wait between parts.",
      "Compresses images in your browser so each fits Bluesky's file size limit.",
      "Deletes a published post from Bluesky, from the calendar or through the API.",
    ],
    know: [
      "You connect Bluesky with a handle and an app password, which you can revoke in Bluesky at any time. PostJr never sees your main password.",
      "Video up to 10 minutes goes out as the only media in its post.",
    ],
    faq: [
      ["Can you schedule posts on Bluesky?", "Not in Bluesky's own app. Bluesky has not shipped a scheduler: the request on its social-app repository, issue 4810, was still open on 14 December 2026, and Bluesky's July 2024 post pointed people to Buffer for scheduling. A scheduler such as PostJr connects with an app password and posts for you."],
      ["Is there a free way to schedule Bluesky posts?", "Yes, within limits. Buffer Free covers 3 channels with 10 scheduled posts each, and Typefully Free allows 10 posts a month, per their pages on 6 December 2026. PostJr has no free plan, only 7 days free with a card. Posting by hand in the app is free too."],
      ["What is Bluesky's post limit?", "300 characters, counted as graphemes, and 3,000 bytes. PostJr checks both before it saves the post."],
      ["Do I have to give PostJr my Bluesky password?", "No. You create an app password in Bluesky's settings and give PostJr that. Deleting the app password cuts PostJr off."],
      ["Can I schedule a Bluesky thread?", "Yes. Each part is sent as a reply to the one before it."],
    ],
  },
  mastodon: {
    title: "How to Schedule Posts on Mastodon, on Any Server | PostJr",
    description: "Mastodon's website and apps have no schedule button. See which apps can schedule a post, and how PostJr schedules posts and threads on any server.",
    headline: "How to schedule posts on Mastodon",
    lede: "To schedule a post on Mastodon you need another app, because Mastodon's own website and apps have no schedule button. Phanpy and Elk on the web can do it, and so can Tusky and Fedilab on Android. PostJr does it from a calendar, for any Mastodon server: sign in on your server, write a post or a thread and pick a time. PostJr publishes it then, with nothing left open on your side.",
    counted: "The limit is your server's. The figures here are Mastodon's defaults, and every link counts as 23 characters.",
    does: [
      "Reads your server's own post length, image count and file size limits, and uses those once you connect.",
      "Counts links as 23 characters and a mention of someone on another server as the name alone, as Mastodon does.",
      "Sends a thread as a chain of replies, with an optional wait between parts.",
      "Deletes a published post from your server, from the calendar or through the API.",
    ],
    know: [
      "Mastodon connects the account signed in on that server in your browser. To connect another account, sign out there first.",
      "Mastodon caps animated GIFs at a smaller size than still images.",
      "PostJr is built for Mastodon's own API. It does not promise support for Mastodon-compatible software such as Pleroma, Akkoma or GoToSocial.",
    ],
    faq: [
      ["How do I schedule posts on Mastodon?", "Mastodon's website and official apps have no schedule button. Its API accepts a publish time at least 5 minutes ahead, and some third-party apps use it, such as Phanpy and Elk on the web and Tusky and Fedilab on Android. To schedule from a calendar, with threads and other networks, connect your server to PostJr and pick a time for each post."],
      ["How many posts can I schedule on Mastodon?", `Mastodon's own scheduler holds up to 300 scheduled posts for an account, and up to 25 for the same day, in the code of version 5.0.4, read on 31 December 2026. A server that runs modified code can differ. PostJr keeps the post itself and sends it at its time, so those two limits do not apply to it. PostJr sends up to ${POSTS_PER_DAY.mastodon} posts a day to one Mastodon account.`],
      ["Can I edit a scheduled Mastodon post?", "Mastodon's API can only move a scheduled post to another time or cancel it. To change the words, an app has to cancel the post and schedule a new one. In PostJr you can change the text, the media and the time until the post goes out."],
      ["Does PostJr work with any Mastodon server?", "You enter the address of your server and sign in on it. PostJr then reads that server's limits."],
      ["What is Mastodon's character limit?", "500 on a default server, and each server can change it. PostJr uses the limit your server reports."],
      ["Can I schedule a Mastodon thread?", "Yes. Each part is sent as a reply to the one before it."],
    ],
  },
  linkedin: {
    title: "Schedule LinkedIn Posts to Your Profile | PostJr",
    description: "Schedule LinkedIn posts to your personal profile with text, images or video. PostJr checks the 3,000-character limit and publishes at that time.",
    headline: "Schedule LinkedIn posts to your profile",
    lede: "Write once, choose a time, and PostJr publishes to your LinkedIn profile at that time. Company Pages are not supported yet.",
    counted: "LinkedIn counts the text after escaping its reserved characters, so PostJr counts it that way too.",
    does: [
      "Counts the post the way LinkedIn's API receives it, so the count is not a surprise at publish time.",
      "Keeps hashtags that start a word as links, as LinkedIn reads them.",
      "Takes text, images or one video in a post.",
      "Shows the LinkedIn preview next to your text.",
    ],
    know: [
      "PostJr posts to personal profiles only. LinkedIn does not let this kind of connection post to Company Pages.",
      "LinkedIn ends a connection after 60 days and cannot renew it. PostJr asks you to connect again a week before the date.",
      "PostJr sends the first part of a thread only. LinkedIn does not allow comments through this connection.",
    ],
    faq: [
      ["Can PostJr post to a LinkedIn Company Page?", "Not yet. PostJr posts to personal profiles."],
      ["Why does LinkedIn ask me to connect again?", "LinkedIn ends this kind of sign-in after 60 days and does not allow it to be renewed. PostJr shows a reminder a week before."],
      ["What is the LinkedIn post limit?", "3,000 characters, counted after LinkedIn's escaping of reserved characters such as parentheses and underscores."],
    ],
  },
  tiktok: {
    title: "Schedule TikTok Videos and Photos | PostJr",
    description: "Schedule TikTok videos and photo carousels with PostJr. At the time you pick, each reaches your TikTok inbox as a draft, and you finish it in the TikTok app.",
    headline: "Schedule TikTok videos and photos",
    lede: "Connect your TikTok account, upload a video or photos and pick a time. PostJr sends them to your TikTok inbox as a draft at that time, and you finish the post in the TikTok app.",
    counted: "The caption is TikTok's title field.",
    does: [
      "Sends a video or a photo carousel to your TikTok inbox at the time you choose. TikTok notifies you, and you pick the sound, the caption and who can see it there.",
      "Keeps the caption you wrote, with a Copy caption button, because TikTok takes no text with a video draft.",
      "Reads what your account allows, such as the visibility options and the longest video, before it publishes.",
      "Trims, crops and compresses video in your browser, so the file that goes up is within TikTok's limits.",
    ],
    know: [
      "A post is one video or a photo carousel of up to 35 JPEG, WebP or PNG photos, not both. PostJr scales larger photos to 1080p, sends PNGs as JPEG, and TikTok takes 20 MB each.",
      "PostJr shows a draft as \"Sent as draft\", not published, and cannot tell whether you finished it. Nothing is on your profile until you post it in the TikTok app, version 31.8 or newer.",
      "TikTok keeps at most 5 unfinished drafts from apps for one account in 24 hours. Finish or delete one to make room.",
      "TikTok does not let apps delete a post. Deleting it in PostJr marks it Deleted in PostJr and gives you the link to delete it in TikTok.",
      "Posting straight to a public profile is not open yet. TikTok has to audit PostJr first. Until then PostJr can post directly only to a private TikTok account, and only you can see that post.",
      "TikTok connects the account signed in on TikTok in your browser. To connect another account, choose Switch account on the TikTok screen.",
    ],
    faq: [
      ["Can PostJr post to TikTok automatically?", "It sends a draft to your TikTok inbox automatically at the time you choose, and you finish the post in the TikTok app. Posting straight to a public profile opens once TikTok audits PostJr."],
      ["Can I schedule TikTok photo posts?", "Yes. You add up to 35 JPEG, WebP or PNG photos and PostJr sends them to TikTok as a carousel. Photo posts take a title, a description and comments. Duet and Stitch do not apply."],
      ["Who will be able to see a video posted through PostJr?", "For a draft, you choose that in the TikTok app when you finish the post. A post PostJr sends directly to a private account is visible only to you until TikTok audits PostJr."],
      ["How long can a TikTok video be?", "Up to 10 minutes, and no more than your own account allows. PostJr reads your account's limit before it publishes."],
    ],
  },
  youtube: {
    title: "Schedule YouTube Shorts | PostJr",
    description: "Schedule YouTube Shorts with PostJr: one vertical or square video of up to 3 minutes, with its visibility and made-for-kids choice, sent at the time you pick.",
    headline: "Schedule YouTube Shorts",
    lede: "Upload a vertical or square video, choose who can see it and pick a time. PostJr sends it to your channel at that time.",
    counted: "The title is yours to edit, up to 100 characters (the first line until you change it); the whole text is the description, up to 5,000 bytes.",
    does: [
      "Asks for the choices YouTube requires on every upload: who can see it, and whether it is made for kids.",
      "Refuses a video that is wider than tall or longer than 3 minutes, and says how to fix it.",
      "Shows a Shorts preview with the title and your channel handle.",
      "Deletes a published Short from YouTube, from the calendar or through the API.",
    ],
    know: [
      "A post is one video and nothing else. YouTube has no Shorts API, so PostJr uploads a normal video and YouTube treats a vertical or square one of up to 3 minutes as a Short. PostJr does not add #Shorts.",
      `PostJr sends up to ${POSTS_PER_DAY.youtube} Shorts a day to one channel.`,
      "YouTube gives each app a daily upload allowance, shared by everyone who uses it. If PostJr's is ever used up, PostJr keeps the post and sends it after the allowance resets at midnight Pacific time.",
      "PostJr asks for YouTube's full account permission, because Google lets only that permission delete a video.",
    ],
    faq: [
      ["How long can a YouTube Short be?", "Up to 3 minutes, in a vertical or square video."],
      ["Can I schedule a long video or a playlist?", "No. PostJr sends Shorts only."],
      ["Will PostJr publish when my computer is off?", "Yes. Publishing runs on Cloudflare, so nothing has to be open on your side."],
    ],
  },
  discord: {
    title: "Schedule Discord Posts | PostJr",
    description: "Schedule Discord posts with PostJr: text with images or a video, sent to the server channels you choose. The 2,000-character limit is checked as you write.",
    headline: "Schedule Discord posts",
    lede: "Add the PostJr bot to your server, choose its channels, and pick a time. PostJr posts the message when the time comes.",
    counted: "Discord counts each character you see as one, up to 2,000.",
    does: [
      "Adds a bot to your server and lets you choose the text and announcement channels it may post in. Each channel is its own account.",
      "Shows a Discord message preview next to your text.",
      "Deletes a published message from Discord, from the calendar or through the API.",
    ],
    know: [
      "PostJr posts as its bot, not as you. The bot needs only View Channel, Send Messages, Attach Files, Embed Links and Read Message History.",
      "A file can be up to 20 MB, and a message up to 25 MB in all. PostJr sends images or one video, not both.",
      "Later parts of a thread are posted as replies to the part before them, in the same channel.",
      "PostJr never pings @everyone, roles or people from a post, and never reads your server's messages beyond looking for the one it posted.",
    ],
    faq: [
      ["Which Discord channels can PostJr post in?", "Text and announcement channels the bot can see. Forum channels and voice channels are not offered."],
      ["Do I need to be a server owner?", "You need the Manage Server permission to add a bot to a server."],
      ["Does PostJr publish when my computer is off?", "Yes. Publishing runs on Cloudflare, so nothing has to be open on your side."],
    ],
  },
  telegram: {
    title: "Schedule Telegram Channel Posts | PostJr",
    description: "Schedule Telegram posts with PostJr: text, photos and video to a channel or group, with Telegram's own limits checked first.",
    headline: "Schedule Telegram channel posts",
    lede: "Add PostJr's bot to your channel or group, write once, and pick a time. PostJr posts it when the time comes.",
    counted: "Telegram counts characters after parsing; PostJr sends plain text, so what you type is what shows. With a photo or video the text is a caption of up to 1,024 characters.",
    does: [
      "Posts to a channel or a group where you add PostJr's bot as an administrator, one chat per connection.",
      "Sends text, one photo, an album of up to 10 photos, or one video.",
      "Shows a Telegram preview with your text and media, so a cut-off caption is visible first.",
      "Deletes a post from the chat when it is less than 48 hours old, from the calendar or through the API.",
    ],
    know: [
      "Connecting takes a code: PostJr shows it, you add the bot to the chat and send /connect and the code there.",
      "A bot may send about 20 messages a minute to one group. PostJr waits when Telegram asks it to and sends the post afterwards.",
      "Telegram offers no way to read a message back, so after a lost answer PostJr may not know whether a post went out. It says so, and does not send the post twice.",
      "PostJr sends the first part of a thread only.",
    ],
    faq: [
      ["How long can a Telegram post be?", "4,096 characters of text, or 1,024 when it carries a photo or video."],
      ["Can PostJr post to my private group?", "Yes. Add the bot to the group, then send the connect code there."],
      ["Does PostJr publish when my computer is off?", "Yes. Publishing runs on Cloudflare, so nothing has to be open on your side."],
    ],
  },
  pinterest: {
    title: "Schedule Pinterest Pins | PostJr",
    description: "PostJr's Pinterest support is built. Connecting opens once Pinterest approves PostJr's app. It checks the image, carousel or video, the board, link and alt text.",
    headline: "Schedule Pinterest Pins",
    lede: "Pinterest support is built and waits for Pinterest's approval of the app. Once it opens, you write once, choose the board and pick a time, and PostJr creates the Pin at that time.",
    approval: "PostJr creates Pins on the board you choose, from one image, a carousel of 2 to 5 images or one video, with a link and alt text. Connecting a Pinterest account opens once Pinterest approves PostJr's app. Until then, Pins from PostJr are visible only to the app's owner.",
    approvedBy: "Pinterest",
    counted: "The first line is the title, cut to 100 characters; the lines after it are the description, up to 800 characters. The first link in the text becomes the Pin's link.",
    does: [
      "Asks which board each Pin goes to, and optionally which section of it. There is no default board.",
      "Takes one image, a carousel of 2 to 5 images, or one video, and refuses a post with none.",
      "Sends the image's alt text with the Pin and shows a Pin preview before you schedule.",
      "Deletes a published Pin from Pinterest, from the calendar or through the API.",
    ],
    know: [
      "A post is one Pin. Pinterest has no threads, so PostJr sends the first part only.",
      "PostJr reads your boards from Pinterest each time you choose one and keeps only the board's number, as Pinterest's developer rules ask.",
      "A new Pinterest app starts with Trial access, where Pins are visible only to the app's owner, until Pinterest reviews a demo and upgrades it.",
    ],
    faq: [
      ["Can I pin to a group board?", "Yes, when your account can pin to it. PostJr lists every board your account can pin to."],
      ["Does PostJr publish when my computer is off?", "Yes. Publishing runs on Cloudflare, so nothing has to be open on your side."],
    ],
  },
  slack: {
    title: "Schedule Slack Messages | PostJr",
    description: "Schedule messages to Slack channels with PostJr: text and images, posted as the PostJr app, with replies in a thread.",
    headline: "Schedule Slack messages",
    lede: "Write a message, choose the channels and a time. PostJr posts it as the PostJr app when the time comes.",
    counted: "Slack's formatting applies: *bold*, _italic_, ~strike~ and `code` format the text, and PostJr escapes & < > so a message never pings @channel by accident.",
    does: [
      "Lets you choose which channels of a workspace to post in; each channel is one account.",
      "Posts text with up to 10 PNG, JPEG or GIF images, uploaded to Slack as files, with their alt text.",
      "Sends later parts of a thread as replies in the message's thread.",
      "Deletes a posted message from Slack, from the calendar or through the API.",
    ],
    know: [
      "PostJr posts as its own app, never as you. Invite it to a private channel first (/invite @PostJr); public channels need no invite.",
      "A message is text and images. PostJr does not send video or other files to Slack yet.",
      "Slack limits an app to about one message a second in a channel. When Slack asks PostJr to slow down, the message waits and goes out after.",
      "PostJr's app asks for permission to read channel messages only to find a message whose confirmation was lost, so it is never posted twice.",
    ],
    faq: [
      ["Can PostJr post to a private channel?", "Yes, once someone adds the PostJr app to it with /invite @PostJr. Private channels the app is not in are not listed."],
      ["Does the message show my name?", "No. It shows the PostJr app as the sender."],
      ["Does PostJr publish when my computer is off?", "Yes. Publishing runs on Cloudflare, so nothing has to be open on your side."],
    ],
  },
  threads: {
    title: "Schedule Threads Posts | PostJr",
    description: "PostJr's Threads support is built. Connecting opens once Meta approves PostJr's app. Here is what it checks: the 500-character limit, 5 links, images and video.",
    headline: "Schedule Threads posts",
    lede: "Threads support is built and waits for Meta to approve the app. Once it opens, you write once, choose a time, and PostJr publishes to Threads at that time.",
    approval: "PostJr posts to Threads with a check of the 500-character and 5-link limits, images or one video, and threads sent as a chain of replies. Connecting a Threads account opens once Meta approves PostJr's app.",
    counted: "Threads counts what you see as one character each.",
    does: [
      "Checks a post against Threads' limits as you write: 500 characters, at most 5 links.",
      "Shows the Threads preview next to your text.",
      "Takes JPEG and PNG images, or one video.",
    ],
    know: [
      "Threads connects the account signed in on threads.com in your browser. To connect another account, sign out there first or use a private window.",
      "Sends a thread as a chain of replies, at once, after a wait you choose, or once the first post has the likes or replies you set.",
    ],
    faq: [
      ["Can I connect Threads?", "Connecting a Threads account opens once Meta approves PostJr's app. The Threads connection is built, and Meta's review is the step that remains. We cannot give a date."],
      ["What is the Threads post limit?", "500 characters, with at most 5 links in a post."],
    ],
  },
  instagram: {
    title: "Schedule Instagram Posts | PostJr",
    description: "PostJr's Instagram support is built. Connecting opens once Meta approves PostJr's app. Here is what it checks: captions, hashtags, image shape, and Reels.",
    headline: "Schedule Instagram posts",
    lede: "Instagram support is built and waits for Meta to approve the app. Once it opens, you write a caption, attach an image or video and choose a time, and PostJr publishes it to your professional Instagram account at that time.",
    approval: "PostJr posts images and Reels to professional Instagram accounts, with checks on the caption, hashtags and mentions. Connecting an Instagram account opens once Meta approves PostJr's app.",
    counted: "Meta does not say how it counts, so PostJr counts the longest way and never undercounts. A post can have at most 30 hashtags and 20 @mentions.",
    does: [
      "Checks the caption, hashtag count and mention count as you write.",
      "Checks that the image is a JPEG within Instagram's shape range, so it is not cropped in a way you did not choose.",
      "Sends a video as a Reel.",
      "Shows the Instagram preview next to your text.",
    ],
    know: [
      "Instagram posts need an image or a video. A text-only post cannot be sent.",
      "You need a professional account (Business or Creator). No Facebook Page is needed.",
      "Instagram does not let apps delete a post. Deleting it in PostJr marks it Deleted in PostJr and gives you the link to delete it in Instagram.",
      "Later parts of a post go out as your first comments under it, at once, after a wait, or once it gets enough likes or comments.",
    ],
    faq: [
      ["Can I connect Instagram?", "Connecting an Instagram account opens once Meta approves PostJr's app. The Instagram connection is built, and Meta's review is the step that remains. We cannot give a date."],
      ["Do I need a Facebook Page to schedule Instagram posts?", "No, but the Instagram account must be a Business or Creator account."],
      ["What is the Instagram caption limit?", "2,200 characters, with at most 30 hashtags and 20 @mentions."],
    ],
  },
}

/** One prompt for each live network's "From your agent" section. */
const AGENT_PROMPTS: Partial<Record<Id, string>> = {
  x: "Post this to my X account tomorrow at 9:00 and tell me if it is over the limit.",
  bluesky: "Post this to my Bluesky account tomorrow at 9:00 and tell me if it is over the limit.",
  mastodon: "Post this to my Mastodon account tomorrow at 9:00 and tell me if it is over my server's limit.",
  linkedin: "Schedule this for my LinkedIn profile on Thursday at 8:30 and tell me if it breaks a limit.",
  tiktok: "Send this video to my TikTok inbox as a draft tomorrow at 9:00 and tell me if it breaks a limit.",
  discord: "Post this announcement in my news channel on Friday at 10:00 and tell me if it is over the limit.",
  telegram: "Post this to my Telegram channel tomorrow at 9:00 and tell me if it is too long.",
  slack: "Post this in my launches channel on Monday at 9:30 and tell me if it breaks a limit.",
}

/** The pages that hold what differs for one network's agent. */
const MCP_PAGES: Partial<Record<Id, string>> = { mastodon: "/mcp/mastodon", bluesky: "/mcp/bluesky", telegram: "/mcp/telegram" }

/** Worked guides worth a link from the networks they apply to. */
const GUIDE_LINKS: Partial<Record<Id, string>> = {
  x: ` For <a href="/guides/schedule-x-thread">scheduling a thread</a>, see the step-by-step guide. To follow a post with a reply once it has the likes you set, see <a href="/guides/auto-reply-after-likes">replying after likes</a>. To send one post to X and Bluesky, see <a href="/guides/post-to-bluesky-and-x">posting to both at the same time</a>. To have Claude write and schedule it, see <a href="/guides/post-to-linkedin-and-x-from-claude">posting to LinkedIn and X from Claude</a>.`,
  linkedin: ` To have Claude write and schedule it, see <a href="/guides/post-to-linkedin-and-x-from-claude">posting to LinkedIn and X from Claude</a>.`,
  bluesky: ` See <a href="/guides/auto-reply-after-likes">replying after likes</a> and <a href="/guides/announce-github-releases">announcing a GitHub release</a>. To post to X as well, read <a href="/guides/post-to-bluesky-and-x">how to post to Bluesky and X at the same time</a>, and to reach Mastodon, <a href="/guides/cross-post-bluesky-mastodon">cross-posting between Bluesky and Mastodon</a>. To compare tools, read the <a href="/best/bluesky-mastodon-scheduler">best tools to schedule Bluesky and Mastodon posts</a>.`,
  mastodon: ` See <a href="/guides/auto-reply-after-likes">replying after likes</a>, <a href="/guides/announce-github-releases">announcing a GitHub release</a> and <a href="/guides/cross-post-bluesky-mastodon">cross-posting between Bluesky and Mastodon</a>. To compare tools, read the <a href="/best/bluesky-mastodon-scheduler">best tools to schedule Bluesky and Mastodon posts</a>.`,
  discord: ` See <a href="/guides/announce-github-releases">announcing a GitHub release</a>, or the guide to <a href="/guides/schedule-discord-messages">scheduling Discord messages</a>, which covers Discord's beta, bots and webhooks.`,
}

const fromAgent = (id: Id, label: string) => {
  const prompt = AGENT_PROMPTS[id]
  const more = MCP_PAGES[id]

  return prompt
    ? `<section aria-labelledby="agent">
        <h2 id="agent">From your agent</h2>
        <p>Ask Claude, ChatGPT or Codex: <q>${esc(prompt)}</q> Your agent checks the post against ${esc(label)}'s limits before it saves it. <a href="/agents">Connect your agent</a>${more ? `, or read <a href="${more}">PostJr's ${esc(label)} MCP page</a>` : ""}.${GUIDE_LINKS[id] ?? ""}</p>
      </section>`
    : ""
}

/** What each network page offers in the "Other networks" list: live ones first, as in the footer. */
const others = (id: Id) => `<ul class="chips">${NETWORK_PAGES.filter((n) => n.id !== id).map((n) => `<li><a href="${n.path}">${logo(n.id)}${n.name}</a></li>`).join("")}</ul>`

/** Whether a network is built but waits for its owner to approve PostJr's app; the home page lists the others as live. */
export const awaitsApproval = (id: Id) => COPY[id].approval !== undefined

/** "A, B and C". */
const joinNames = (names: ReadonlyArray<string>) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`)

/** What a list calls TikTok until TikTok audits the app for public posts; then remove this and TIKTOK_DRAFTS. */
const LIST_NAMES: Partial<Record<Id, string>> = { tiktok: "TikTok drafts" }

/** The networks PostJr publishes to now, as a sentence list; `labels` rewrites a name (LinkedIn's "(personal profiles)"). */
export const liveNetworkNames = (labels: Partial<Record<Id, string>> = {}) =>
  joinNames(NETWORK_PAGES.filter((n) => !awaitsApproval(n.id)).map((n) => labels[n.id] ?? LIST_NAMES[n.id] ?? n.name))

/** The networks that are built and wait on their owner's approval. Facebook is not among them: PostJr has no Facebook adapter (see NO_FACEBOOK). */
export const approvalNetworkNames = () => joinNames(NETWORK_PAGES.filter((n) => awaitsApproval(n.id)).map((n) => n.name))

const TIKTOK_DRAFTS = "TikTok posts reach your TikTok inbox as drafts, and you finish them in the TikTok app; posting straight to a public profile opens once TikTok audits PostJr."

/** What every page says after the list of live networks: which are built and open on approval, and how TikTok works today. */
export const approvalSentence = () => `${approvalNetworkNames()} are built. Connecting an account opens once each network approves PostJr's app. ${TIKTOK_DRAFTS}`

/** How many networks PostJr publishes to now. */
export const liveNetworkCount = () => NETWORK_PAGES.filter((n) => !awaitsApproval(n.id)).length

/** The one true statement about Facebook: packages/domain/src/networks.ts says it has no adapter yet. */
export const NO_FACEBOOK = "PostJr does not publish to Facebook."

/** A network's limits table, for the pages that quote it (the agent pages). */
export const limitsTableFor = (id: Id) => limitsTable(id, COPY[id])

export const networkDisplayName = (id: Id) => rulesFor(id).label

export const networkPage = (id: Id): Page => {
  const copy = COPY[id]
  const entry = NETWORK_PAGES.find((n) => n.id === id)!
  const rules = rulesFor(id)

  const approval = copy.approval !== undefined

  const questions = approval
    ? `<section aria-labelledby="questions">
        <h2 id="questions">Questions</h2>
        ${copy.faq.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join("")}
      </section>`
    : ""

  const body = `<h1>${esc(copy.headline)}</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">${esc(copy.lede)}</p>
      ${copy.video ? videoNote(copy.video) : ""}
      ${copy.approval ? `<p class="note">${esc(copy.approval)}</p>` : ""}
      ${approval ? `<p>PostJr publishes to ${liveNetworkNames()} today. <a href="/features">See what works now</a>.</p>` : `<p class="doc-cta"><a class="button" href="${APP}/">Start for $0</a></p>
      <p class="price">${PRICE_TEXT}</p>`}

      <section aria-labelledby="limits">
        <h2 id="limits">What PostJr checks for ${esc(rules.label)}</h2>
        <p>PostJr checks these every time you save a post, so you hear about a broken limit before the post is scheduled.</p>
        ${limitsTable(id, copy)}
        ${id === "mastodon" ? `<p>These are Mastodon's defaults. To see what your own server allows, use the <a href="/tools/mastodon-server-limits">server limits lookup</a>.</p>` : ""}
        <p>${limitPageOf(id) ? `To count a draft against ${esc(rules.label)} alone, use the <a href="${limitPageOf(id)}">${esc(rules.label)} character limit checker</a>. To` : "To"} count a draft against ${limitPageOf(id) ? "every network" : `${esc(rules.label)} and every other network`} at once, use the <a href="/tools/character-counter">character counter</a>.</p>
      </section>

      <section aria-labelledby="does">
        <h2 id="does">What PostJr does for ${esc(rules.label)}</h2>
        <ul>${copy.does.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>
      </section>

      <section aria-labelledby="know">
        <h2 id="know">Worth knowing</h2>
        <ul>${copy.know.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>
      </section>

      ${approval ? "" : fromAgent(id, rules.label)}

      ${questions}

      <section aria-labelledby="more">
        <h2 id="more">Other networks</h2>
        ${others(id)}
      </section>`

  return {
    path: entry.path,
    title: copy.title,
    description: copy.description,
    body,
    main: "doc",
    crumbs: [["Features", "/features"]],
    card: [copy.headline, copy.approval ? `Built. Connects once ${copy.approvedBy ?? "Meta"} approves PostJr's app.` : "One calendar. Published at the time you choose."],
    faq: approval ? undefined : copy.faq,
    logos: true,
    imageAlt: approval ? `${copy.headline}, awaiting ${copy.approvedBy ?? "Meta"}'s approval` : `${copy.headline} with PostJr`,
  }
}
