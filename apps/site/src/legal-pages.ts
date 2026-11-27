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
        <li>If this PostJr sends email (password reset, verification), the address goes to its mail provider.</li>
      </ul>
      <p>PostJr shows no ads, sells nothing about you, and does not track you.</p>
      <h2 id="youtube">YouTube</h2>
      <p>PostJr uses YouTube API Services to upload the videos you choose to your own YouTube channel. By connecting a YouTube channel you agree to be bound by the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>, and Google's use of your data is covered by the <a href="https://policies.google.com/privacy">Google Privacy Policy</a>.</p>
      <p>What PostJr stores from YouTube, and why:</p>
      <ul>
        <li>Your channel's id, handle, name and picture, so PostJr can show which channel is connected and tell two channels apart.</li>
        <li>The ids of the videos PostJr uploaded for you, so it can link to them, show their state and delete one when you ask.</li>
        <li>Your channel's subscriber count, read with the channel once a day, and the view, like and comment counts of videos PostJr uploaded. PostJr reads each video six times in its first 30 days, then every 30 days to confirm it still exists, so it can show how your posts did.</li>
        <li>The tokens Google gives PostJr to act for you, encrypted, so it can upload at the time you scheduled. PostJr asks for the one YouTube permission (manage your YouTube account) that covers uploading, reading your channel and its subscriber count, reading the numbers for videos PostJr uploaded, and deleting a video you ask it to delete. PostJr uses it for nothing else.</li>
      </ul>
      <p>PostJr does not read your other videos, who your viewers or subscribers are, or what comments say, and does not use the YouTube Analytics API. It does not share YouTube data with anyone, and does not use it for advertising.</p>
      <p><strong>Revoking access.</strong> Choose Disconnect on the account in PostJr, which revokes PostJr's access at Google and erases the channel's name, handle, picture, subscriber history, video numbers and tokens at once. You can also remove PostJr yourself at <a href="https://security.google.com/settings/security/permissions">your Google Account's permissions page</a>.</p>
      <p><strong>How long.</strong> Disconnect erases all of it at once. If Google ends the access first (you removed PostJr there, or the grant expired), PostJr erases the channel's name, handle, picture, tokens, subscriber history and video numbers within 30 days unless you reconnect. While the channel is connected, PostJr refreshes it every day and checks each video every 30 days; if YouTube no longer returns a video, PostJr erases its numbers. Your own posts stay, with the ids of their videos, until you delete them or your PostJr account.</p>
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
      description: "The terms for using PostJr, software for scheduling and publishing posts to your own social accounts: your responsibilities and what PostJr does not promise.",
      card: ["Terms", "The rules for using PostJr."],
      imageAlt: "PostJr's terms",
    },
    `<h1>Terms</h1>
      <div class="wave" aria-hidden="true"></div>
      <p>PostJr is software for scheduling and publishing posts to your own social accounts.</p>
      <ul>
        <li>You are responsible for what you post and for following each network's rules.</li>
        <li>Connect only accounts you are allowed to post for.</li>
        <li>PostJr is provided as is, without warranty. A network can refuse, delay or remove a post, and PostJr reports what it was told.</li>
        <li>Whoever runs this PostJr may suspend accounts that abuse it or the networks.</li>
        <li>When you use PostJr's YouTube features you agree to be bound by the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>. By posting a video to YouTube you confirm you have the rights to it and that it follows YouTube's Terms of Service and <a href="https://www.youtube.com/howyoutubeworks/policies/community-guidelines/">Community Guidelines</a>. Google's use of your data is covered by the <a href="https://policies.google.com/privacy">Google Privacy Policy</a>.</li>
      </ul>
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
        <li><strong>One connected account:</strong> on Accounts, disconnect it. PostJr deletes its tokens. For a YouTube channel it also revokes PostJr's access at Google and erases the channel's name, handle and picture at once.</li>
        <li><strong>Posts on a network:</strong> delete them from PostJr before deleting your account, or on the network itself. Some networks do not let apps delete posts; PostJr says so where that applies.</li>
        <li><strong>PostJr's access on the network:</strong> you can also remove it there, in the network's settings for connected apps. Removing PostJr from Threads, Facebook or Instagram tells PostJr to ask for a reconnect and drop the tokens; asking the network to delete your data there makes PostJr erase the account's tokens, name and picture, and gives you a code that opens a status page.</li>
      </ul>`,
  )
