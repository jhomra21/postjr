import { PART_COUNTS, POSTS_PER_DAY, rulesFor, THREADS } from "@postjr/domain/networks"
import { LIMITS } from "@postjr/domain/api"
import { esc } from "./layout.ts"
import { requireTools } from "./mcp-tools.ts"
import { awaitsApproval } from "./network-pages.ts"
import { NETWORK_PAGES } from "./networks.ts"
import { APP, type Page } from "./page.ts"
import { PRICE_TEXT } from "./plans.ts"

const code = (text: string) => `<pre><code>${esc(text)}</code></pre>`

export const cta = `<p class="doc-cta"><a class="button" href="${APP}/">Start for $0</a></p>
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
  | jq -c '[.[] | select(.network == "discord" or .network == "slack" or .network == "x") | .id]'`

export const releasesGuide = (): Page => {
  requireTools("check_post", "create_post", "list_channels")

  const liveNames = NETWORK_PAGES.filter((n) => !awaitsApproval(n.id))
    .map((n) => `<a href="${n.path}">${esc(n.name)}</a>`)
    .join(", ")

  return {
    path: "/guides/announce-github-releases",
    title: "Post GitHub Releases to Discord, Slack and X | PostJr",
    description: "A GitHub Actions workflow that posts each new release to Discord, Slack, X and your other PostJr accounts in one API call. No webhook or X developer app needed.",
    main: "doc",
    crumbs: [],
    card: ["Announce a GitHub release", "One workflow. Every account."],
    imageAlt: "Announce a GitHub release with PostJr",
    body: `<h1>Post GitHub releases to Discord, Slack and X automatically</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Add one GitHub Actions step that sends each published release to PostJr, and PostJr posts it to Discord, Slack, X and any other account you choose. You set up no Discord or Slack webhook and no X developer app. This page has the workflow, a safe way to try it, and the same job done by an agent.</p>

      <section aria-labelledby="need">
        <h2 id="need">What you need</h2>
        <ul>
          <li>A PostJr account with the accounts you want connected. PostJr publishes to ${liveNames}.</li>
          <li>An API key from Settings, saved in your repository as the secret <code>POSTJR_API_KEY</code>.</li>
          <li>The ids of the accounts to post to, saved as the repository variable <code>POSTJR_CHANNEL_IDS</code>. This lists them for Discord, Slack and X:</li>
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
        <p>With PostJr connected to Claude or Codex, ask: <q>Post the notes of my latest GitHub release to Discord, Slack and X, and tell me if any of them is over a limit.</q> The agent uses <code>check_post</code> first, then schedules the post. Setup is on the <a href="/agents">AI agents page</a>; every endpoint is in the <a href="/api">API reference</a>.</p>
      </section>
      ${cta}`,
  }
}

const LIKE_NETWORKS = () =>
  NETWORK_PAGES.filter((n) => !awaitsApproval(n.id) && PART_COUNTS[n.id]?.includes("likes"))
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
  THREADS.has(network.id) && !awaitsApproval(network.id) ? [`<a href="${network.path}">${esc(network.name)}</a>`] : [],
)
  .join(", ")

const THREAD_BODY = `{
  "body": "We rebuilt our onboarding. Here's what changed.",
  "schedule": { "channelIds": ["<your X account id>"], "at": "2026-12-01T09:00:00Z" },
  "thread": [
    { "body": "New accounts now land on a checklist instead of an empty page.", "delayMinutes": 30 },
    { "body": "The full write-up is here: https://example.com/onboarding", "minLikes": 50 }
  ]
}`

/** A screenshot from the app, made by e2e/render-guide-shots.ts. */
const shot = (name: string, alt: string, caption: string, width: number, height: number) =>
  `<figure class="shot"><img src="/shots/${name}.png" alt="${esc(alt)}" width="${width}" height="${height}" loading="lazy" decoding="async" /><figcaption>${caption}</figcaption></figure>`

export const xThreadGuide = (): Page => ({
  path: "/guides/schedule-x-thread",
  title: "How to Schedule a Thread on X (Twitter) | PostJr",
  description: "x.com schedules one post, not a thread; X Pro can, with paid X Premium. Write the whole thread now, space out the replies, and let it post while you sleep.",
  main: "doc",
  crumbs: [["Guides", "/guides"]],
  card: ["Schedule an X thread", "Write it now. It posts while you sleep."],
  imageAlt: "How to schedule an X thread with PostJr",
  faq: [
    ["Can X schedule a thread by itself?", "Only in X Pro, the desktop app that comes with a paid X Premium plan. The scheduler on x.com handles one post at a time, so without X Pro a thread goes out live unless another tool sends it for you."],
    ["How long can a scheduled thread be?", `Up to ${LIMITS.threadParts + 1} posts: the opener and ${LIMITS.threadParts} replies. Each reply counts as one post toward the ${POSTS_PER_DAY.x} posts a day PostJr sends from one X account.`],
    ["Can a reply wait until the first post does well?", "Yes. Set the reply to go when the first post reaches a number of likes or replies. If it never gets there, PostJr stops waiting after 7 days and the post shows as published with a note."],
    ["Can the same thread go to Bluesky and Mastodon?", "Yes. Add those accounts under To and each network gets its own tab, so you can change the wording for each one before it goes out."],
  ],
  body: `<h1>How to schedule a thread on X</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">On x.com, X will schedule a single post for you, but not a thread. X Pro, X's desktop app for paid Premium subscribers, can schedule one. Without it, if you want a thread to go out at 9 tomorrow morning, something else has to post the opener and then each reply under it. Here's how to do that with PostJr, and how to space the replies out so they don't all land at once.</p>

      <section aria-labelledby="native">
        <h2 id="native">What X can do on its own</h2>
        <p>The scheduler on x.com works one post at a time. Once a second post joins the composer, you can only post the thread live, so you end up awake at 9 a.m. to press the button. X Pro can schedule a whole thread, but only with a paid X Premium plan, and it posts to X alone.</p>
        <p>PostJr sends the thread from its own servers at the time you pick. The opener goes out first, and each reply is posted under the one before it. Your laptop can be closed the whole time.</p>
      </section>

      <section aria-labelledby="write">
        <h2 id="write">Write the thread</h2>
        <p>Start a new post and choose your X account under <strong>To</strong>. Write the opener in the first card. It's the post people see in their feed, so the hook goes here.</p>
        <p>Click <strong>Add reply</strong> for each next post. Every reply gets its own card, named Reply 1, Reply 2 and so on, with its own text, images or video. If you drop a file on a card, it goes into that reply.</p>
        ${shot("x-thread-composer", "The PostJr composer with an opening post and two replies for @maya_builds on X. The line before Reply 1 says After 15 min; the line before Reply 2 says When it reaches likes, with 50 in the box.", "An opener and two replies. The line between two cards says when the next one goes.", 680, 812)}
        <p>Each card counts its own characters the way X does, so a link always counts as 23. X allows ${X_RULES.maxChars} characters a post and up to ${X_RULES.maxImages} images or one video. If a reply runs long, its card tells you before you schedule anything.</p>
      </section>

      <section aria-labelledby="timing">
        <h2 id="timing">Space out the replies</h2>
        <p>The replies don't have to land at once. The line joining two cards says when the next post goes. Click it and choose:</p>
        <ul>
          <li><strong>Right away</strong> for a normal thread.</li>
          <li>A wait, like <strong>After 15 min</strong> or <strong>After 1 h</strong>, or <strong>Custom</strong> to type your own. People get time to read the opener before the follow-up shows up.</li>
          <li><strong>When it reaches likes</strong>, then type how many, or <strong>When it gets comments</strong>. The reply only goes out once the opener has earned it, which makes it a good place for a link or an offer.</li>
        </ul>
        ${shot("x-thread-timing", "The line before Reply 2 set to When it reaches likes, with 50 typed in the box beside it.", "This reply waits until the opener has 50 likes.", 680, 128)}
        <p>If the opener never reaches the number, PostJr stops waiting after 7 days. The post then shows as published with a note that it didn't reach the count, so it doesn't sit on your calendar forever. There's more about this in <a href="/guides/auto-reply-after-likes">replying after likes</a>.</p>
      </section>

      <section aria-labelledby="time">
        <h2 id="time">Pick when it goes out</h2>
        <p>Until you choose a time, the button at the bottom right says <strong>Post now</strong>. To its left are quick times like In 1 hour, Tomorrow 9:00 and Next Monday 9:00, plus <strong>Pick a time…</strong> for anything else. Choosing a time doesn't send anything. The button changes to <strong>Schedule · Tomorrow 09:00</strong> with your time zone, and the thread goes out at that time only after you click it.</p>
        ${shot("x-thread-schedule", "The send button reading Schedule · Tomorrow 09:00, with the time zone beside it.", "The time is on the button, so you see exactly when it will post.", 680, 83)}
        <p>From then on the thread sits on your calendar as Scheduled. You can drag it to another time until it goes out.</p>
        <p>A thread can have up to ${LIMITS.threadParts + 1} posts, the opener and ${LIMITS.threadParts} replies. Each reply counts as a post, and PostJr sends at most ${POSTS_PER_DAY.x} posts a day from one X account.</p>
      </section>

      <section aria-labelledby="other-networks">
        <h2 id="other-networks">Send it to Bluesky and Mastodon too</h2>
        <p>Add more accounts under <strong>To</strong> and the same thread goes to each of them. Every network gets its own tab, so you can change the wording for one without touching the others, and each card counts characters by that network's rules. PostJr sends threads to ${threadNames}.</p>
      </section>

      <section aria-labelledby="api">
        <h2 id="api">Schedule it from code or an agent</h2>
        <p>If you'd rather script it, send the opener as <code>body</code> and the replies as <code>thread</code>. Each reply can carry <code>delayMinutes</code>, <code>minLikes</code> or <code>minReplies</code>:</p>
        <pre><code>${esc(THREAD_BODY)}</code></pre>
        <p>Or ask an agent connected to PostJr: <q>Schedule this thread on my X account for tomorrow at 9. Send the first reply 30 minutes later and the second once the first post has 50 likes.</q> Setup is on the <a href="/agents">AI agents page</a>, and every field is in the <a href="/api">API reference</a>.</p>
      </section>
      ${cta}`,
})

export const guidesPage = (): Page => ({
  path: "/guides",
  title: "Guides for Scheduling Social Posts | PostJr",
  description: "Practical guides to scheduling an X thread, posting to Bluesky and X together, cross-posting to Mastodon, scheduling Discord messages and announcing GitHub releases.",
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
        <li><h2><a href="/guides/post-to-bluesky-and-x">Post to Bluesky and X at the same time</a></h2><p>Write once, send a version to each network, and see how the two count characters.</p></li>
        <li><h2><a href="/guides/cross-post-bluesky-mastodon">Bridge Bluesky and Mastodon, or cross-post to both</a></h2><p>How to turn on Bridgy Fed, what a scheduler does instead, and which to use.</p></li>
        <li><h2><a href="/guides/schedule-discord-messages">Schedule Discord messages</a></h2><p>Discord's scheduled messages beta, a bot, a webhook on a timer, or PostJr.</p></li>
        <li><h2><a href="/guides/schedule-posts-from-chatgpt">Schedule posts from ChatGPT</a></h2><p>Connect a scheduler's plugin so ChatGPT schedules posts without copy and paste.</p></li>
        <li><h2><a href="/guides/post-to-linkedin-and-x-from-claude">Post to LinkedIn and X from Claude</a></h2><p>Connect a scheduler to Claude, then ask in the chat for each network's version.</p></li>
        <li><h2><a href="/guides/scheduled-posts-laptop-closed">Scheduled posts when your laptop is closed</a></h2><p>Why a local schedule stops when the laptop sleeps, and what keeps running.</p></li>
      </ul>`,
})
