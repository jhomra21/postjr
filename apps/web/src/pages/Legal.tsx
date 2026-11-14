import type { JSX } from "@solidjs/web"
import { createMemo, Errored, Loading } from "solid-js"

/**
 * Public pages the networks' developer apps link to (Meta and TikTok require
 * a privacy policy, terms and data-deletion instructions). They describe this
 * PostJr instance; its operator can edit the text. Shown without signing in.
 */
const Page = (props: { title: string; children: JSX.Element }) => (
  <main class="mx-auto max-w-2xl space-y-4 px-4 py-12 t-body text-foreground">
    <a class="text-muted-foreground underline" href="/">PostJr</a>
    <h1 class="title">{props.title}</h1>
    {props.children}
    <p class="pt-6 text-muted-foreground">
      <a class="underline" href="/privacy">Privacy</a> · <a class="underline" href="/terms">Terms</a> · <a class="underline" href="/data-deletion">Deleting your data</a>
    </p>
  </main>
)

const Privacy = () => (
  <Page title="Privacy">
    <p>PostJr publishes posts you write to the social accounts you connect. This page says what this PostJr keeps and where it goes.</p>
    <h2 class="font-semibold">What PostJr keeps</h2>
    <ul class="list-disc space-y-1 pl-5">
      <li>Your account: email, name, and your password only as a keyed hash of a key your browser derives from it. Passkeys are kept as their public keys.</li>
      <li>Sessions, with the IP address and browser they started from, so you can stay signed in.</li>
      <li>For each connected social account: its name and picture, and the access tokens PostJr needs to post for you, encrypted.</li>
      <li>Your posts, the images and videos you attach (location data is removed), and what happened when each was published.</li>
      <li>If you share a post for review, what the people who open the link choose to type: a display name and their comments. The page shows only that post, and PostJr keeps a link's secret only as a hash. A hash of a reviewer's network address is kept for an hour to limit abuse.</li>
    </ul>
    <h2 class="font-semibold">Where it goes</h2>
    <ul class="list-disc space-y-1 pl-5">
      <li>To the networks you choose: a post's text, media and descriptions, only when you publish to them. Networks that download media get links that expire after two hours.</li>
      <li>Cloudflare hosts PostJr and stores its data. If you ask PostJr to describe an image, Cloudflare's AI service reads that image.</li>
      <li>If this PostJr sends email (password reset, verification), the address goes to its mail provider.</li>
    </ul>
    <p>PostJr shows no ads, sells nothing about you, and does not track you.</p>
    <h2 class="font-semibold">How long</h2>
    <p>Until you delete it. Deleting your account removes everything above at once; see <a class="underline" href="/data-deletion">Deleting your data</a>. Posts already published stay on the networks unless you delete them there or through PostJr first.</p>
    <p>Questions go to whoever runs this PostJr.</p>
  </Page>
)

const Terms = () => (
  <Page title="Terms">
    <p>PostJr is software for scheduling and publishing posts to your own social accounts.</p>
    <ul class="list-disc space-y-1 pl-5">
      <li>You are responsible for what you post and for following each network's rules.</li>
      <li>Connect only accounts you are allowed to post for.</li>
      <li>PostJr is provided as is, without warranty. A network can refuse, delay or remove a post, and PostJr reports what it was told.</li>
      <li>Whoever runs this PostJr may suspend accounts that abuse it or the networks.</li>
    </ul>
  </Page>
)

/** What Meta's data-deletion callback hands the person: a code that opens this answer. */
const DeletionStatus = (props: { code: string }) => {
  const request = createMemo(async () => {
    const response = await fetch(`/v1/meta/deletions/${encodeURIComponent(props.code)}`)

    if (!response.ok) throw new Error("not found")

    // SAFETY: the Worker's deletionStatus (apps/worker/src/meta-callbacks.ts) answers exactly these fields.
    return (await response.json()) as { network: string; requestedAt: number }
  })

  return (
    <Page title="Deletion request">
      <Errored fallback={<p role="alert">There is no deletion request with the code <strong>{props.code}</strong>. Check the code you were given.</p>}>
        <Loading fallback={<p class="text-muted-foreground">Checking…</p>}>
          <>
            <p role="status">Your deletion request <strong>{props.code}</strong> is complete. PostJr removed the tokens, name and picture it held for your {request().network === "instagram" ? "Instagram" : "Threads"} account on {new Date(request().requestedAt).toLocaleDateString("en", { dateStyle: "long" })}.</p>
            <p>Posts that were already published stay on the network; delete them there. More in <a class="underline" href="/data-deletion">Deleting your data</a>.</p>
          </>
        </Loading>
      </Errored>
    </Page>
  )
}

const DataDeletion = () => {
  const code = new URLSearchParams(location.search).get("code")

  return code ? <DeletionStatus code={code} /> : <DataDeletionHelp />
}

const DataDeletionHelp = () => (
  <Page title="Deleting your data">
    <ul class="list-disc space-y-1 pl-5">
      <li><strong>Everything:</strong> sign in, open Settings, and use Delete account. It removes your account, connected accounts and their tokens, posts, media and API keys at once.</li>
      <li><strong>One connected account:</strong> on Accounts, disconnect it. PostJr deletes its tokens.</li>
      <li><strong>Posts on a network:</strong> delete them from PostJr before deleting your account, or on the network itself. Some networks do not let apps delete posts; PostJr says so where that applies.</li>
      <li><strong>PostJr's access on the network:</strong> you can also remove it there, in the network's settings for connected apps. Removing PostJr from Threads, Facebook or Instagram tells PostJr to ask for a reconnect and drop the tokens; asking the network to delete your data there makes PostJr erase the account's tokens, name and picture, and gives you a code that opens a status page.</li>
    </ul>
  </Page>
)

const PAGES = new Map<string, () => JSX.Element>([["/privacy", Privacy], ["/terms", Terms], ["/data-deletion", DataDeletion]])

/** The public page for this path, if it is one. */
export const legalPage = (pathname: string) => PAGES.get(pathname)
