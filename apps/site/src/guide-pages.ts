import { PART_COUNTS } from "@postjr/domain/networks"
import { LIMITS } from "@postjr/domain/api"
import { esc } from "./layout.ts"
import { requireTools } from "./mcp-tools.ts"
import { isComingSoon } from "./network-pages.ts"
import { NETWORK_PAGES } from "./networks.ts"
import { APP, type Page } from "./page.ts"
import { PRICE_TEXT } from "./plans.ts"

const code = (text: string) => `<pre><code>${esc(text)}</code></pre>`

const cta = `<p class="doc-cta"><a class="button" href="${APP}/">Start for $0</a></p>
      <p class="price">${PRICE_TEXT}</p>`

const WORKFLOW = `name: Announce release
on:
  release:
    types: [published]

jobs:
  announce:
    runs-on: ubuntu-latest
    steps:
      - name: Post to PostJr
        env:
          POSTJR_API_KEY: \${{ secrets.POSTJR_API_KEY }}
          POSTJR_CHANNEL_IDS: \${{ vars.POSTJR_CHANNEL_IDS }}
          RELEASE_NAME: \${{ github.event.release.name || github.event.release.tag_name }}
          RELEASE_URL: \${{ github.event.release.html_url }}
        run: |
          body=$(jq -n \\
            --arg text "$RELEASE_NAME is out: $RELEASE_URL" \\
            --argjson channels "$POSTJR_CHANNEL_IDS" \\
            '{body: $text, schedule: {channelIds: $channels}}')
          curl --fail-with-body -sS https://app.postjr.com/v1/posts \\
            -H "authorization: Bearer $POSTJR_API_KEY" \\
            -H "content-type: application/json" \\
            -d "$body"`

const LIST_CHANNELS = `curl -sS https://app.postjr.com/v1/channels \\
  -H "authorization: Bearer $POSTJR_API_KEY" \\
  | jq -c '[.[] | select(.network == "bluesky" or .network == "mastodon" or .network == "discord") | .id]'`

export const releasesGuide = (): Page => {
  requireTools("check_post", "create_post", "list_channels")

  const liveNames = NETWORK_PAGES.filter((n) => !isComingSoon(n.id))
    .map((n) => `<a href="${n.path}">${esc(n.name)}</a>`)
    .join(", ")

  return {
    path: "/guides/announce-github-releases",
    title: "Announce a GitHub Release on Bluesky, Mastodon, Discord | PostJr",
    description: "A GitHub Actions workflow that posts each new release to Bluesky, Mastodon, Discord and your other PostJr accounts in one call, and the same job by asking an agent.",
    main: "doc",
    crumbs: [],
    card: ["Announce a GitHub release", "One workflow. Every account."],
    imageAlt: "Announce a GitHub release with PostJr",
    body: `<h1>Announce a GitHub release on every network at once</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">When you publish a release on GitHub, one workflow step can post it to every account you have connected to PostJr. This page has the workflow, a safe way to try it, and the same job done by an agent.</p>

      <section aria-labelledby="need">
        <h2 id="need">What you need</h2>
        <ul>
          <li>A PostJr account with the accounts you want connected. PostJr publishes to ${liveNames}.</li>
          <li>An API key from Settings, saved in your repository as the secret <code>POSTJR_API_KEY</code>.</li>
          <li>The ids of the accounts to post to, saved as the repository variable <code>POSTJR_CHANNEL_IDS</code>. This lists them for Bluesky, Mastodon and Discord:</li>
        </ul>
        ${code(LIST_CHANNELS)}
      </section>

      <section aria-labelledby="workflow">
        <h2 id="workflow">The workflow</h2>
        <p>Save this as <code>.github/workflows/announce.yml</code>. With no time given, PostJr publishes the post at once. The release name and address pass through environment variables, so a release title cannot change the command.</p>
        ${code(WORKFLOW)}
      </section>

      <section aria-labelledby="test">
        <h2 id="test">Try it before it posts</h2>
        <p>Change <code>schedule</code> to <code>{channelIds: $channels, at: "2026-12-01T09:00:00Z"}</code> with a time a day away. The post then waits on your calendar, where you can read each network's version and cancel it. Post to a single account first.</p>
        <p>To check a post without saving it, send the same body to <code>POST /v1/posts/check</code>. It answers each account's text, length, limit and problems. X counts any link as 23 characters, so a release name and an address fit its 280.</p>
        <p>To make a retried call safe, add an <code>id</code> (an uppercase ULID) to the body. The same call with the same id returns the same post and makes no second one.</p>
      </section>

      <section aria-labelledby="agent">
        <h2 id="agent">Or ask an agent</h2>
        <p>With PostJr connected to Claude or Codex, ask: <q>Post the notes of my latest GitHub release to Bluesky, Mastodon and Discord, and tell me if any of them is over a limit.</q> The agent uses <code>check_post</code> first, then schedules the post. Setup is on the <a href="/agents">AI agents page</a>; every endpoint is in the <a href="/api">API reference</a>.</p>
      </section>
      ${cta}`,
  }
}

const LIKE_NETWORKS = () =>
  NETWORK_PAGES.filter((n) => !isComingSoon(n.id) && PART_COUNTS[n.id]?.includes("likes"))
    .map((n) => `<a href="${n.path}">${esc(n.name)}</a>`)
    .join(", ")

const REPLY_BODY = `{
  "body": "We shipped dark mode.",
  "schedule": { "channelIds": ["<account id>"], "at": "2026-11-20T09:00:00Z" },
  "thread": [
    { "body": "The changelog is here: https://example.com/changelog", "minLikes": 50 }
  ]
}`

export const autoReplyGuide = (): Page => ({
  path: "/guides/auto-reply-after-likes",
  title: "Auto-Reply to Your Own Post After It Gets Likes | PostJr",
  description: "Send a reply under your own post only once it has the likes you set, on X, Bluesky and Mastodon. The setting, and what happens if the likes never come.",
  main: "doc",
  crumbs: [],
  card: ["Reply after N likes", "A follow-up that waits for the likes."],
  imageAlt: "Reply to your own post after it gets likes, with PostJr",
  body: `<h1>Reply to your own post after it gets likes</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Some posts earn a follow-up with the link, the offer or the thread. PostJr can hold that reply until the first post has the likes you choose, then send it as a reply under the post.</p>

      <section aria-labelledby="where">
        <h2 id="where">Where it works</h2>
        <p>PostJr can read like counts on ${LIKE_NETWORKS()}. It cannot read them elsewhere, and a part that waits for likes on a network it cannot read goes out right away. Replies work the same way: a part can wait for replies from other people instead of likes, or for either one.</p>
        <p>X post numbers start when your plan starts, not during the free trial.</p>
      </section>

      <section aria-labelledby="setting">
        <h2 id="setting">The setting</h2>
        <p>In the composer, add a reply under your post with <strong>Add reply</strong> and choose when it goes: right away, after a wait, or once the post has a number of likes or replies. Through the API or an agent, the follow-up is a part of <code>thread</code> with <code>minLikes</code>, a whole number from 1 to ${LIMITS.partCount.toLocaleString("en")}:</p>
        <pre><code>${esc(REPLY_BODY)}</code></pre>
        <p>Add <code>delayMinutes</code> to the part to wait first. With both <code>minLikes</code> and <code>minReplies</code>, whichever is reached first sends the part. An agent does the same when you ask: <q>Post this to Bluesky tomorrow at 9:00 and add a reply with the link once it has 50 likes.</q></p>
      </section>

      <section aria-labelledby="after">
        <h2 id="after">What PostJr does while it waits</h2>
        <p>PostJr looks at the count after 2 minutes, 5, 15, 30, 1 hour, then hourly up to 6 hours, then every 6 hours. It gives up after 7 days. The post then reads as published, with a note such as "Did not reach 50 likes in 7 days", and not as failed. While a reply waits, the post stays Scheduled on the calendar.</p>
        <p>PostJr sends each reply once, and a retry only sends the parts that are not already on the network. See the <a href="/features">features</a> and the <a href="/agents">AI agents page</a>.</p>
      </section>
      ${cta}`,
})
