import { PART_COUNTS, POSTS_PER_DAY, rulesFor, THREADS } from "@postjr/domain/networks"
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
        <p>PostJr sends each reply once, and a retry only sends the parts that are not already on the network. See <a href="/guides/schedule-x-thread">how to schedule a thread on X</a>, the <a href="/features">features</a> and the <a href="/agents">AI agents page</a>.</p>
      </section>
      ${cta}`,
})

const X_RULES = rulesFor("x")

const threadNames = NETWORK_PAGES.flatMap((network) =>
  THREADS.has(network.id) && !isComingSoon(network.id) ? [`<a href="${network.path}">${esc(network.name)}</a>`] : [],
)
  .join(", ")

const THREAD_BODY = `{
  "body": "The main point goes here.",
  "schedule": { "channelIds": ["<X account id>"], "at": "2026-12-01T09:00:00Z" },
  "thread": [
    { "body": "Add the first reply.", "delayMinutes": 30 },
    { "body": "Add another reply after 50 likes.", "minLikes": 50 }
  ]
}`

export const xThreadGuide = (): Page => ({
  path: "/guides/schedule-x-thread",
  title: "How to Schedule a Thread on X (Twitter) | PostJr",
  description: "Schedule an X thread with separate text and media for each reply. Choose when each part goes, including a delay or a likes and replies threshold.",
  main: "doc",
  crumbs: [["Guides", "/guides"]],
  card: ["Schedule an X thread", "Write each reply. Choose when it goes."],
  imageAlt: "How to schedule an X thread with PostJr",
  faq: [
    ["Can X schedule a thread by itself?", "No. X's composer can schedule a single post, but not a thread. PostJr can schedule the thread's first post and its replies."],
    ["How many posts can a thread have?", `PostJr allows ${LIMITS.threadParts} follow-up parts in a thread, for ${LIMITS.threadParts + 1} posts total. Each part is its own post and counts toward PostJr's cap of ${POSTS_PER_DAY.x} X posts a day.`],
    ["Can a reply wait for likes?", "Yes. X is one of the networks whose like and reply counts PostJr can read. A reply can wait until the first post reaches the number you choose; PostJr stops waiting after 7 days."],
    ["Does it post the same thread to Bluesky and Mastodon?", "Yes. Select X, Bluesky and Mastodon accounts for one post. Each network gets a version, and you can edit versions in the To tabs. Each network checks its own limits."],
  ],
  body: `<h1>How to schedule a thread on X</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Write the full thread before it goes out, then choose when each reply follows the one before it. Each reply can go right away, after a wait, or once the first post reaches the likes or replies you choose.</p>

      <section aria-labelledby="native">
        <h2 id="native">Why X's own scheduler is not enough</h2>
        <p>X's composer can schedule a single post, but not a thread. To have a thread go out later, you need a scheduler that sends the first post and then each reply under it.</p>
        <p>PostJr schedules one post with a first message and ordered follow-up parts. Each follow-up is sent as a reply to the part before it. A scheduled thread does not depend on your browser staying open.</p>
      </section>

      <section aria-labelledby="steps">
        <h2 id="steps">Schedule it in PostJr</h2>
        <ol>
          <li><strong>Connect X.</strong> Open Accounts and connect the X account that should publish the thread.</li>
          <li><strong>Write the opening post.</strong> Start a post and write the first message in the composer. Keep each part focused. The X text check applies to every part, not to the thread as one long block.</li>
          <li><strong>Add each reply.</strong> Choose <strong>Add reply</strong> for every next part. PostJr labels them <strong>Reply 1</strong>, <strong>Reply 2</strong> and so on. A reply can have its own text and media.</li>
          <li><strong>Set reply timing.</strong> The line between the cards holds the timing control. Choose <strong>Right away</strong>, <strong>After 30 minutes</strong> (or another wait), or a number of likes or replies the first post must reach first. PostJr can read both counts on X.</li>
          <li><strong>Choose when the thread starts.</strong> Use <strong>In 1 hour</strong>, <strong>Tomorrow 9:00</strong>, <strong>Next Monday 9:00</strong> or <strong>Pick a time…</strong>. After choosing a time, the send control reads <strong>Schedule · &lt;time&gt;</strong>. Selecting a quick time only sets the time; it does not publish.</li>
        </ol>
        <p>Read through every part and check its media before scheduling. Each part is checked on its own against the destination network's rules. If you publish to more than one account, the composer also lets you edit each network's version in its tab under <strong>To</strong>.</p>
      </section>

      <section aria-labelledby="limits">
        <h2 id="limits">X's limits apply to each post</h2>
        <p>PostJr's X rules allow ${X_RULES.maxChars} characters in each post. A link counts as 23 characters, and text is counted with X's weighted character rules. Each post may include up to ${X_RULES.maxImages} images (JPEG, PNG or WebP) or one video. A thread part is a post for the account's daily posting cap: PostJr's X cap is ${POSTS_PER_DAY.x} posts in 24 hours.</p>
        <p>The overall API request allows up to ${LIMITS.threadParts} follow-up parts, or ${LIMITS.threadParts + 1} posts counting the opener.</p>
      </section>

      <section aria-labelledby="other-networks">
        <h2 id="other-networks">Use the same idea on other networks</h2>
        <p>PostJr can send thread parts in order on ${threadNames}. Choose the accounts together, then review the version for each network. The text and media can differ by version, and each copy is checked against its own limits.</p>
      </section>

      <section aria-labelledby="api">
        <h2 id="api">Use the API or ask an agent</h2>
        <p>For automation, send the opening message as <code>body</code>, the ordered follow-ups as <code>thread</code>, and the destination and start time in <code>schedule</code>. Each thread item accepts <code>body</code>, optional <code>media</code>, and timing fields such as <code>delayMinutes</code>, <code>minLikes</code> or <code>minReplies</code>. Here is a minimal example with one delayed reply and one that waits for likes:</p>
        <pre><code>${esc(THREAD_BODY)}</code></pre>
        <p>Or ask an agent in plain words: <q>Schedule this thread on my X account tomorrow at 9:00. Send the first reply after 30 minutes and the second once the first post has 50 likes.</q> The agent uses the same PostJr post and scheduling rules. See the <a href="/agents">AI agents page</a>, the <a href="/api">API reference</a> and the guide to <a href="/guides/auto-reply-after-likes">replying after likes</a>.</p>
      </section>
      ${cta}`,
})

export const guidesPage = (): Page => ({
  path: "/guides",
  title: "Guides for Scheduling Social Posts | PostJr",
  description: "Practical guides to scheduling an X thread, replying after likes and announcing GitHub releases with PostJr.",
  main: "doc",
  crumbs: [],
  card: ["Guides", "Practical steps for scheduling and automating posts."],
  nav: "/guides",
  imageAlt: "PostJr guides for scheduling social posts",
  body: `<h1>Guides</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Practical walkthroughs for common publishing jobs.</p>
      <ul class="cards">
        <li><h2><a href="/guides/schedule-x-thread">How to schedule a thread on X</a></h2><p>Write a thread, set reply timing and schedule the first post.</p></li>
        <li><h2><a href="/guides/auto-reply-after-likes">Reply after likes</a></h2><p>Hold a follow-up until your post reaches the likes or replies you choose.</p></li>
        <li><h2><a href="/guides/announce-github-releases">Announce GitHub releases</a></h2><p>Use a GitHub Actions workflow to post a release announcement across your accounts.</p></li>
      </ul>`,
})
