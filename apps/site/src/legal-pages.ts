import type { Page } from "./page.ts"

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
      <h2>How long</h2>
      <p>Until you delete it. Deleting your account removes everything above at once; see <a href="/data-deletion">Deleting your data</a>. Posts already published stay on the networks unless you delete them there or through PostJr first.</p>
      <p>Questions go to whoever runs this PostJr.</p>`,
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
      </ul>`,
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
        <li><strong>One connected account:</strong> on Accounts, disconnect it. PostJr deletes its tokens.</li>
        <li><strong>Posts on a network:</strong> delete them from PostJr before deleting your account, or on the network itself. Some networks do not let apps delete posts; PostJr says so where that applies.</li>
        <li><strong>PostJr's access on the network:</strong> you can also remove it there, in the network's settings for connected apps. Removing PostJr from Threads, Facebook or Instagram tells PostJr to ask for a reconnect and drop the tokens; asking the network to delete your data there makes PostJr erase the account's tokens, name and picture, and gives you a code that opens a status page.</li>
      </ul>`,
  )
