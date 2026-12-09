import { type Page, SUPPORT } from "./page.ts"

/**
 * The only copy of PostJr's legal text. The networks' developer apps and Google's branding settings link to these pages, and the app
 * (app.postjr.com/privacy, /terms, /data-deletion) answers 301 to them. A page about a deletion request with a code stays in the app.
 */
const legal = (page: Pick<Page, "path" | "title" | "description" | "card" | "imageAlt">, body: string): Page => ({
  ...page,
  main: "doc",
  crumbs: [],
  body,
})

export const privacyPage = (): Page =>
  legal(
    {
      path: "/privacy",
      title: "Privacy | PostJr",
      description: "What PostJr keeps about you and your connected social accounts, where it goes, and how long it stays. Deleting your account removes all of it at once.",
      card: ["Privacy", "What PostJr keeps, where it goes, and how long."],
      imageAlt: "PostJr's privacy page",
    },
    `<h1>Privacy</h1>
      <div class="wave" aria-hidden="true"></div>
      <p>Last updated: 9 December 2026</p>
      <p>PostJr publishes posts you write to the social accounts you connect. This page says what this PostJr keeps and where it goes.</p>
      <h2>What PostJr keeps</h2>
      <ul>
        <li>Your account: email, name, and your password only as a keyed hash of a key your browser derives from it. Passkeys are kept as their public keys.</li>
        <li>If you sign in with Google or GitHub: your name and email from that account, used only to create and sign in to your PostJr account. PostJr gets no access to your Gmail, Drive or contacts.</li>
        <li>Sessions, with the IP address and browser they started from, so you can stay signed in.</li>
        <li>For each connected social account: its name and picture, and the access tokens PostJr needs to post for you, encrypted.</li>
        <li>Your posts, the images and videos you attach (location data is removed), and what happened when each was published.</li>
        <li>If you share a post for review, what the people who open the link choose to type: a display name and their comments. The page shows only that post, and PostJr keeps a link's secret only as a hash. A hash of a reviewer's network address is kept for an hour to limit abuse.</li>
      </ul>
      <h2>Where it goes</h2>
      <ul>
        <li>To the networks you choose: a post's text, media and descriptions, only when you publish to them. Networks that download media get links that expire after two hours.</li>
        <li>Cloudflare hosts PostJr and stores its data. If you ask PostJr to describe an image, Cloudflare's AI service reads that image.</li>
        <li>If you ask PostJr to generate an image, your prompt goes to Cloudflare Workers AI for the Fast and Better models, or to Google's Gemini API for the Gemini model. PostJr stores the image with your media, marked with the model and the prompt.</li>
        <li>If this PostJr sends email (password reset, verification), the address goes to its mail provider.</li>
      </ul>
      <p>PostJr shows no ads, sells nothing about you, and does not track you.</p>
      <h2 id="youtube">YouTube</h2>
      <p>PostJr uses YouTube API Services to upload the videos you choose to your own YouTube channel. By connecting a YouTube channel you agree to be bound by the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>, and Google's use of your data is covered by the <a href="https://policies.google.com/privacy">Google Privacy Policy</a>.</p>
      <p>PostJr accesses, collects, stores and uses the following YouTube API Data, each for the reason given:</p>
      <ul>
        <li><strong>Your channel's id, handle, name and picture.</strong> To show which channel is connected, tell two channels apart, and send each upload to the right one.</li>
        <li><strong>The ids of the videos PostJr uploaded for you.</strong> To link to them, show their state, find their numbers, and delete one when you ask.</li>
        <li><strong>Your channel's subscriber count.</strong> Read with the channel once a day, to show your follower count and its 7-day change on Accounts and Analytics.</li>
        <li><strong>The view, like and comment counts of videos PostJr uploaded.</strong> To show how your posts did on History and Analytics.</li>
        <li><strong>The OAuth tokens Google gives PostJr to act for you.</strong> Stored encrypted, to upload at the time you scheduled. PostJr asks for the one YouTube permission (manage your YouTube account) that covers uploading, reading your channel and its subscriber count, reading the numbers for videos PostJr uploaded, and deleting a video you ask it to delete. PostJr uses it for nothing else.</li>
      </ul>
      <p>PostJr does not read your other videos, who your viewers or subscribers are, or what comments say, and does not use the YouTube Analytics API. It does not share YouTube data with anyone, and does not use it for advertising.</p>
      <p><strong>How long.</strong> PostJr reads each video's numbers six times in its first 30 days, then every 7 days. It deletes any YouTube number, a video's counts or your subscriber count, once it is more than 30 days old, so it never keeps or shows one for longer than 30 days. If YouTube no longer returns a video, PostJr erases its numbers. Your own posts stay, with the ids of their videos, until you delete them or your PostJr account.</p>
      <p><strong>Deleting your YouTube data and revoking access.</strong> Any one of these works:</p>
      <ol>
        <li>Disconnect the channel in PostJr (Accounts, the account's menu, Disconnect). This revokes PostJr's access at Google and erases the channel's name, handle, picture, subscriber history, video numbers and tokens at once.</li>
        <li>Delete your PostJr account; see <a href="/data-deletion">Deleting your data</a>.</li>
        <li>Email <a href="mailto:support@postjr.com">support@postjr.com</a> and ask PostJr to erase it.</li>
      </ol>
      <p>You can also remove PostJr's access at any time on Google's security settings page: <a href="https://myaccount.google.com/connections?filters=3,4&amp;hl=en">https://myaccount.google.com/connections?filters=3,4&amp;hl=en</a>. If Google ends the access first (you removed PostJr there, or the grant expired), PostJr erases the channel's name, handle, picture, tokens, subscriber history and video numbers within 30 days unless you reconnect.</p>
      <h2 id="tiktok">TikTok</h2>
      <p>PostJr uses TikTok's Login Kit and Content Posting API to publish the videos and photos you choose to your own TikTok account. By connecting TikTok and posting to it you agree to <a href="https://www.tiktok.com/legal/page/global/terms-of-service/en">TikTok's Terms of Service</a>, and TikTok's use of your data is covered by <a href="https://www.tiktok.com/legal/page/global/privacy-policy/en">TikTok's Privacy Policy</a>.</p>
      <p>What PostJr stores from TikTok, and why:</p>
      <ul>
        <li>Your account's TikTok id, username and display name, so PostJr can show which account is connected and tell two accounts apart. PostJr does not keep your TikTok picture.</li>
        <li>The id TikTok gives each post PostJr sends, and, for a public post, the id of the post itself. PostJr uses them to ask TikTok whether the post went out, to link to it, and to show its state.</li>
        <li>The tokens TikTok gives PostJr to act for you, encrypted, so it can post at the time you scheduled, and the list of permissions you granted.</li>
      </ul>
      <p>PostJr asks for three TikTok permissions: <code>user.info.basic</code> to read the account details above, <code>video.publish</code> to post for you, and <code>video.upload</code> to send a post to your TikTok inbox as a draft. Before each post PostJr reads your account's posting options from TikTok, such as who can see the post and the longest video allowed, so the composer offers only what your account can do.</p>
      <p>PostJr does not read your other videos, your followers, or the views, likes, comments and shares of your posts on TikTok. It does not share TikTok data with anyone, and does not use it for advertising.</p>
      <p><strong>Revoking access.</strong> Choose Disconnect on the account in PostJr. That erases the tokens at once and cancels the posts still scheduled to it. PostJr has no way to remove its own permission at TikTok, so remove PostJr from the apps you have authorized in TikTok's own settings as well.</p>
      <p><strong>How long.</strong> Disconnect keeps the account's username and display name, so your earlier posts still show where they went. Deleting your PostJr account erases it all; see <a href="/data-deletion">Deleting your data</a>.</p>
      <h2 id="ai-apps">AI apps you connect</h2>
      <p>When you connect an AI app (Claude, ChatGPT, Codex or another MCP client) to PostJr at https://app.postjr.com/mcp, that app can read your PostJr data through tools and, when you ask it to, change it. That covers your posts and drafts, your connected accounts' names, handles and pictures, publication results and errors, review links and comments, feeds, webhook endpoints, groups and plan status. It cannot create or remove API keys or change how you sign in.</p>
      <p>PostJr does not receive or keep your conversation with the app, only the arguments of each tool it calls. What the AI app does with the data it reads is covered by that app's own privacy policy.</p>
      <p><strong>Revoking access.</strong> You can revoke an app at any time in Settings, where connected agent apps are listed beside API keys.</p>
      <h2 id="security">How PostJr protects your data</h2>
      <ul>
        <li>Every connection to PostJr uses HTTPS, so data is encrypted between your browser or app and PostJr.</li>
        <li>The tokens that let PostJr post for you, Google's included, are encrypted with AES-256-GCM before they are stored. The key is kept as a Cloudflare secret, apart from the database, and each token is bound to its own account, so a copy moved anywhere else cannot be opened. Tokens never reach your browser.</li>
        <li>Your password never reaches PostJr: your browser derives a key from it, and PostJr keeps only a keyed hash of that key. API keys and review links are kept only as hashes.</li>
        <li>Every request is checked against the signed-in account, and each workspace sees only its own data.</li>
        <li>Cloudflare, which hosts PostJr, encrypts the stored data and files at rest.</li>
        <li>Only PostJr's operator can reach the production systems, and only to run and support the service.</li>
        <li>Links that networks use to download your media expire after two hours, and location data is removed from uploads.</li>
      </ul>
      <p>Report a security problem to the address under Contact below.</p>
      <h2>How long</h2>
      <p>Until you delete it. Deleting your account removes everything above at once; see <a href="/data-deletion">Deleting your data</a>. Posts already published stay on the networks unless you delete them there or through PostJr first.</p>
      <h2>Contact</h2>
      <p>Questions about your data go to <a href="mailto:${SUPPORT}">${SUPPORT}</a>.</p>`,
  )

export const termsPage = (): Page =>
  legal(
    {
      path: "/terms",
      title: "Terms | PostJr",
      description: "The terms for using PostJr, software for scheduling and publishing posts to your own social accounts: plans, billing, acceptable use and each network's rules.",
      card: ["Terms", "The rules for using PostJr."],
      imageAlt: "PostJr's terms",
    },
    `<h1>Terms</h1>
      <div class="wave" aria-hidden="true"></div>
      <p>Last updated: 4 December 2026</p>
      <p>These terms cover your use of PostJr, software for scheduling and publishing posts to your own social accounts. By creating an account or using PostJr you agree to them.</p>
      <h2>The service</h2>
      <p>PostJr lets you write posts, attach media, and publish them to the social accounts you connect, now or at a time you choose. You can use it in your browser, through its API and command line, and through AI apps you connect. What PostJr does with your data is in the <a href="/privacy">privacy policy</a>.</p>
      <h2>Your account</h2>
      <ul>
        <li>Give a real email address and keep your sign-in details to yourself. You are responsible for what happens under your account, including through API keys and AI apps you connect.</li>
        <li>Tell <a href="mailto:${SUPPORT}">${SUPPORT}</a> if you think someone else has your access.</li>
        <li>Connect only accounts you are allowed to post for.</li>
      </ul>
      <h2>Plans and billing</h2>
      <ul>
        <li>PostJr has three plans, Starter, Pro and Agency, each billed monthly or yearly. <a href="/pricing">Pricing</a> lists what each costs and includes.</li>
        <li>Each workspace gets one 7-day free trial. You enter a card to start it, and the card is charged on day 7 unless you cancel first. During the trial you can connect a limited number of accounts and schedule a limited number of posts each day.</li>
        <li>Payments go through Stripe. PostJr does not see or keep your card number. Stripe adds sales tax or VAT at checkout where it applies.</li>
        <li>Your plan renews each month or year until you cancel. You can change plan, update your card and cancel in Settings, under Billing.</li>
        <li>If you cancel, your plan stays active until the end of the period you paid for, then it ends. If a payment fails, you have 7 days to fix it before the plan is treated as ended.</li>
        <li>When a plan ends you keep your account, your drafts and everything already published. You cannot connect new accounts or schedule new posts until you choose a plan again. Posts already scheduled still go out.</li>
      </ul>
      <h2>Acceptable use</h2>
      <p>Do not use PostJr to:</p>
      <ul>
        <li>send spam, or post the same content again and again to push past a network's limits;</li>
        <li>post to accounts you may not post for;</li>
        <li>break a network's rules, or the rules of the API it gives PostJr;</li>
        <li>try to get around PostJr's limits, or to attack, probe or overload PostJr or the networks;</li>
        <li>publish anything unlawful, or that infringes someone else's rights.</li>
      </ul>
      <h2>Your content</h2>
      <p>What you write and upload stays yours. You give PostJr only the permission it needs to store your content and send it to the networks you choose, when you ask. That permission ends when you delete the content or your account. You are responsible for what you publish, and you confirm you have the rights to it.</p>
      <h2>The networks</h2>
      <p>Each network has its own terms, and by posting to it you agree to them. PostJr publishes for you but does not make you exempt from them.</p>
      <ul>
        <li><strong>YouTube.</strong> When you use PostJr's YouTube features you agree to be bound by the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>. By posting a video to YouTube you confirm you have the rights to it and that it follows YouTube's Terms of Service and <a href="https://www.youtube.com/howyoutubeworks/policies/community-guidelines/">Community Guidelines</a>. Google's use of your data is covered by the <a href="https://policies.google.com/privacy">Google Privacy Policy</a>.</li>
        <li><strong>TikTok.</strong> By posting to TikTok you agree to <a href="https://www.tiktok.com/legal/page/global/terms-of-service/en">TikTok's Terms of Service</a> and its <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en">Music Usage Confirmation</a>. If your post promotes a brand, yourself or a third party, you also agree to TikTok's <a href="https://www.tiktok.com/legal/page/global/bc-policy/en">Branded Content Policy</a>.</li>
        <li><strong>Every other network.</strong> Follow each network's own terms and rules.</li>
      </ul>
      <h2>AI features</h2>
      <p>PostJr can generate images from your prompt and write descriptions for your images. The results can be wrong or unsuitable. You are responsible for what you publish, so read it first.</p>
      <h2>Changes and availability</h2>
      <p>PostJr is provided as is, without warranty. A network can refuse, delay or remove a post, and PostJr reports what the network told it. PostJr may change, add or remove features, and may be unavailable at times.</p>
      <h2>Suspension and ending your account</h2>
      <p>You can delete your account at any time; see <a href="/data-deletion">Deleting your data</a>. PostJr may suspend or end an account that breaks these terms or abuses PostJr or the networks.</p>
      <h2>Changes to these terms</h2>
      <p>PostJr may update these terms. The date at the top shows when they last changed. If you keep using PostJr after a change, you accept the new terms.</p>
      <h2>Contact</h2>
      <p>Questions go to <a href="mailto:${SUPPORT}">${SUPPORT}</a>.</p>`,
  )

export const dataDeletionPage = (): Page =>
  legal(
    {
      path: "/data-deletion",
      title: "Deleting Your Data | PostJr",
      description: "How to delete your PostJr account, one connected account, or your posts, and how to ask a network to have PostJr erase what it holds for you.",
      card: ["Deleting your data", "Delete everything, one account, or your posts."],
      imageAlt: "How to delete your data from PostJr",
    },
    `<h1>Deleting your data</h1>
      <div class="wave" aria-hidden="true"></div>
      <ul>
        <li><strong>Everything:</strong> sign in, open Settings, and use Delete account. It removes your account, connected accounts and their tokens, posts, media and API keys at once.</li>
        <li><strong>One connected account:</strong> on Accounts, disconnect it. PostJr deletes its tokens. For a YouTube channel it also revokes PostJr's access at Google and erases the channel's name, handle and picture at once. You can also remove PostJr's access on Google's security settings page: <a href="https://myaccount.google.com/connections?filters=3,4&amp;hl=en">https://myaccount.google.com/connections?filters=3,4&amp;hl=en</a>.</li>
        <li><strong>Posts on a network:</strong> delete them from PostJr before deleting your account, or on the network itself. Some networks do not let apps delete posts; PostJr says so where that applies.</li>
        <li><strong>PostJr's access on the network:</strong> you can also remove it there, in the network's settings for connected apps. Removing PostJr from Threads, Facebook or Instagram tells PostJr to ask for a reconnect and drop the tokens; asking the network to delete your data there makes PostJr erase the account's tokens, name and picture, and gives you a code that opens a status page.</li>
      </ul>`,
  )
