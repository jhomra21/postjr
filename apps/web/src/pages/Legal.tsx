import type { JSX } from "@solidjs/web"

/**
 * Public pages the networks' developer apps link to (Meta and TikTok require
 * a privacy policy, terms and data-deletion instructions). They describe this
 * J-Post instance; its operator can edit the text. Shown without signing in.
 */
const Page = (props: { title: string; children: JSX.Element }) => (
  <main class="mx-auto max-w-2xl space-y-4 px-4 py-12 text-sm leading-6 text-foreground">
    <a class="text-muted-foreground underline" href="/">J-Post</a>
    <h1 class="title">{props.title}</h1>
    {props.children}
    <p class="pt-6 text-muted-foreground">
      <a class="underline" href="/privacy">Privacy</a> · <a class="underline" href="/terms">Terms</a> · <a class="underline" href="/data-deletion">Deleting your data</a>
    </p>
  </main>
)

const Privacy = () => (
  <Page title="Privacy">
    <p>J-Post publishes posts you write to the social accounts you connect. This page says what this J-Post keeps and where it goes.</p>
    <h2 class="font-semibold">What J-Post keeps</h2>
    <ul class="list-disc space-y-1 pl-5">
      <li>Your account: email, name, and your password only as a keyed hash of a key your browser derives from it. Passkeys are kept as their public keys.</li>
      <li>Sessions, with the IP address and browser they started from, so you can stay signed in.</li>
      <li>For each connected social account: its name and picture, and the access tokens J-Post needs to post for you, encrypted.</li>
      <li>Your posts, the images and videos you attach (location data is removed), and what happened when each was published.</li>
      <li>If you share a post for review, what the people who open the link choose to type: a display name and their comments. The page shows only that post, and J-Post keeps a link's secret only as a hash. A hash of a reviewer's network address is kept for an hour to limit abuse.</li>
    </ul>
    <h2 class="font-semibold">Where it goes</h2>
    <ul class="list-disc space-y-1 pl-5">
      <li>To the networks you choose: a post's text, media and descriptions, only when you publish to them. Networks that download media get links that expire after two hours.</li>
      <li>Cloudflare hosts J-Post and stores its data. If you ask J-Post to describe an image, Cloudflare's AI service reads that image.</li>
      <li>If this J-Post sends email (password reset, verification), the address goes to its mail provider.</li>
    </ul>
    <p>J-Post shows no ads, sells nothing about you, and does not track you.</p>
    <h2 class="font-semibold">How long</h2>
    <p>Until you delete it. Deleting your account removes everything above at once; see <a class="underline" href="/data-deletion">Deleting your data</a>. Posts already published stay on the networks unless you delete them there or through J-Post first.</p>
    <p>Questions go to whoever runs this J-Post.</p>
  </Page>
)

const Terms = () => (
  <Page title="Terms">
    <p>J-Post is software for scheduling and publishing posts to your own social accounts.</p>
    <ul class="list-disc space-y-1 pl-5">
      <li>You are responsible for what you post and for following each network's rules.</li>
      <li>Connect only accounts you are allowed to post for.</li>
      <li>J-Post is provided as is, without warranty. A network can refuse, delay or remove a post, and J-Post reports what it was told.</li>
      <li>Whoever runs this J-Post may suspend accounts that abuse it or the networks.</li>
    </ul>
  </Page>
)

const DataDeletion = () => (
  <Page title="Deleting your data">
    <ul class="list-disc space-y-1 pl-5">
      <li><strong>Everything:</strong> sign in, open Settings, and use Delete account. It removes your account, connected accounts and their tokens, posts, media and API keys at once.</li>
      <li><strong>One connected account:</strong> on Accounts, disconnect it. J-Post deletes its tokens.</li>
      <li><strong>Posts on a network:</strong> delete them from J-Post before deleting your account, or on the network itself. Some networks do not let apps delete posts; J-Post says so where that applies.</li>
      <li><strong>J-Post's access on the network:</strong> you can also remove it there, in the network's settings for connected apps.</li>
    </ul>
  </Page>
)

const PAGES = new Map<string, () => JSX.Element>([["/privacy", Privacy], ["/terms", Terms], ["/data-deletion", DataDeletion]])

/** The public page for this path, if it is one. */
export const legalPage = (pathname: string) => PAGES.get(pathname)
