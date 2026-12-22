import { POSTS_PER_DAY, rulesFor } from "@postjr/domain/networks"
import { esc } from "./layout.ts"
import { cta } from "./guide-pages.ts"
import { AGENT_CANNOT, CHATGPT_PLUGIN } from "./facts.ts"
import { LIMIT_PAGES } from "./networks.ts"
import { liveNetworkNames } from "./network-pages.ts"
import type { Faq, Page } from "./page.ts"
import { PLANS, TRIAL_DAYS } from "@postjr/domain/billing"
import { PRICE } from "./plans.ts"
import { READ, sourcesSection } from "./sources.ts"
import { videoNote } from "./videos.ts"

const X = rulesFor("x")
const BLUESKY = rulesFor("bluesky")
const MASTODON = rulesFor("mastodon")
const DISCORD = rulesFor("discord")

const table = (caption: string, heads: ReadonlyArray<string>, rows: ReadonlyArray<ReadonlyArray<string>>) => `<div class="table-wrap">
          <table>
            <caption class="sr-only">${esc(caption)}</caption>
            <thead><tr>${heads.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>
            <tbody>${rows.map(([first, ...rest]) => `<tr><th scope="row">${first}</th>${rest.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody>
          </table>
        </div>`

const BEST = `<a href="/best/bluesky-mastodon-scheduler">best tools to schedule Bluesky and Mastodon posts</a>`

const X_BLUESKY_FAQ: Faq = [
  ["Is there an app that posts to Twitter and Bluesky at the same time?", "Yes. Several schedulers list both networks, including Buffer, Typefully, Postiz, Publer and PostJr, according to each tool's own pages when we read them on 6 December 2026. You connect both accounts, write once, and the tool publishes a copy to each. Check a tool's network list before you pay."],
  ["What happens if my post is too long for one network?", `PostJr checks each network's copy before it saves the post and names the one that is over, Bluesky at ${BLUESKY.maxChars} graphemes or X at ${X.maxChars} weighted characters. You shorten that network's tab and leave the other as it is, so one long post does not force the shorter limit on both.`],
  ["If one network fails, does the other still post?", "Yes. Each account's copy has its own state in PostJr. If X refuses its copy, the Bluesky copy still publishes, and the post shows one summary such as 1 failed, 1 published. Retry then sends only the failed copy, and the failed one stays in History as cancelled."],
  ["Can I send a thread to both Bluesky and X?", "Yes. PostJr sends a thread to both. Each part after the first is a reply to the part before it, and each part is counted by that network's rules. Parts can also wait: a fixed time after the part before, or until the first post has the likes you set."],
]

export const dualPostGuide = (): Page => ({
  path: "/guides/post-to-bluesky-and-x",
  title: "Post to Bluesky and X at the Same Time: 3 Ways",
  description: `Post to Bluesky and X at once: write one post and send a version to each. Bluesky allows ${BLUESKY.maxChars} graphemes and X ${X.maxChars}. Free options and PostJr.`,
  updated: READ,
  main: "doc",
  crumbs: [["Guides", "/guides"]],
  card: ["Post to Bluesky and X at once", "One post. A version for each network."],
  imageAlt: "Post to Bluesky and X at the same time with PostJr",
  faq: X_BLUESKY_FAQ,
  body: `<h1>How to post to Bluesky and X at the same time</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Connect both accounts to a tool that publishes to more than one network, write the post once, and send it to both together. PostJr does this with a separate version for each network, because Bluesky allows ${BLUESKY.maxChars} characters counted as graphemes and X allows ${X.maxChars} counted by weight.</p>

      <section aria-labelledby="differ">
        <h2 id="differ">Why one text can break one network</h2>
        <p>The two networks count differently, so a post that fits Bluesky can be over on X. A sentence of 40 characters followed by a 120-character link uses 160 on Bluesky, which counts the link as written, and 63 on X, which counts every link as 23. Ten emoji use 10 on Bluesky and 20 on X.</p>
        ${table("How Bluesky and X count a post", ["Rule", "Bluesky", "X"], [
          ["Limit", `${BLUESKY.maxChars} graphemes, and 3,000 bytes`, `${X.maxChars} weighted characters`],
          ["A link", "Its full text", "23, whatever its length"],
          ["An emoji", "1", "2"],
        ])}
        <p>To see your own draft's count, use the <a href="${LIMIT_PAGES.bluesky}">Bluesky character limit checker</a> or the <a href="${LIMIT_PAGES.x}">X character limit checker</a>.</p>
      </section>

      <section aria-labelledby="ways">
        <h2 id="ways">Three ways to post to both</h2>
        <h3>Post twice by hand</h3>
        <p>Open each app, paste the text, and trim it for the shorter limit. It costs nothing and needs no setup. You have to be there both times, and neither app can hold the post for later.</p>
        <h3>Use a scheduler's free plan</h3>
        <p>Buffer Free covers 3 channels with 10 scheduled posts each, and Typefully Free allows 10 posts a month. Both list Bluesky and X. Bluesky itself pointed people to Buffer for scheduling in its post of 30 July 2024. Our <a href="/best/bluesky-mastodon-scheduler">comparison of schedulers for Bluesky and Mastodon</a> lists each tool's limits, read on 6 December 2026.</p>
        <h3>Use PostJr</h3>
        <p>PostJr has no free plan. It starts at $29 a month for 6 accounts, with 7 days free and a card required, and it counts each network's limit as you write. It also posts to Mastodon, LinkedIn, YouTube Shorts, Discord and more, and an AI agent can schedule for you.</p>
      </section>

      <section aria-labelledby="steps">
        <h2 id="steps">How to post to Bluesky and X with PostJr</h2>
        <ol>
          <li>Connect Bluesky with your handle and an app password, which you can revoke in Bluesky at any time. Connect X by signing in with the account that is open on x.com in your browser.</li>
          <li>Start a new post and choose both accounts under To. Each network gets its own tab.</li>
          <li>Write the text once. Each tab counts characters by its network's rules, so you see which one is over before you save. Change the wording in one tab and the other stays as it was.</li>
          <li>Choose Post now, or pick a time. The button then reads Schedule with your time and zone, and nothing is sent until you press it.</li>
        </ol>
        <p>Both networks take ${Math.min(X.maxImages, BLUESKY.maxImages)} images or one video in a post, and PostJr shrinks images in your browser to fit each network's file size. PostJr sends at most ${POSTS_PER_DAY.x} posts a day to one X account and ${POSTS_PER_DAY.bluesky} to one Bluesky account, and a thread part counts as a post. See <a href="/schedule-bluesky-posts">scheduling Bluesky posts</a> and <a href="/schedule-x-posts">scheduling X posts</a>, or <a href="/guides/schedule-x-thread">how to schedule an X thread</a>.</p>
      </section>

      ${sourcesSection([
        ["X Developer docs: Counting characters", "https://docs.x.com/fundamentals/counting-characters"],
        ["Bluesky app.bsky.feed.post lexicon", "https://github.com/bluesky-social/atproto/blob/main/packages/api/lexicons/app/bsky/feed/post.json"],
        ["Bluesky blog: Schedule and Cross-Post with Buffer (30 July 2024)", "https://bsky.social/about/blog/07-30-2024-schedule-and-crosspost-with-buffer"],
      ])}
      ${cta}`,
})

const CROSS_FAQ: Faq = [
  ["Does Bridgy Fed copy my Bluesky posts to my Mastodon account?", "No, not to an account you already have. Bridgy Fed's docs say it does not cross-post between separate accounts. It bridges one account into the other network as a new bridged account that Bridgy Fed owns. To copy posts between two accounts of your own, use a cross-posting tool."],
  ["Is Bridgy Fed free?", "Yes. Its home page describes it as a free, non-commercial, open source service, and it asks for support on Patreon. PostJr is paid: from $29 a month for 6 accounts, with 7 days free and a card required. A bridge and a scheduler solve different problems, so price is not the only difference."],
  ["Can PostJr post to Bluesky and Mastodon together?", `Yes. You write once, choose both accounts, and each gets its own tab and its own count: ${BLUESKY.maxChars} graphemes on Bluesky and your Mastodon server's limit, which PostJr reads when you connect. Both networks take threads, and you can schedule the post for a time.`],
  ["What if my Mastodon server allows more than 500 characters?", "PostJr reads the limit your server reports when you connect, and checks each Mastodon copy against it. A long post can then stay long on Mastodon while its Bluesky tab is shortened to 300. The instances list shows how many servers allow more than 500."],
]

export const crossPostGuide = (): Page => ({
  path: "/guides/cross-post-bluesky-mastodon",
  title: "Cross-Post Bluesky and Mastodon: Bridgy Fed or a Scheduler",
  description: "Bridgy Fed mirrors one account into another network but does not copy posts between two accounts you own. How a bridge and a scheduler differ, and when to use each.",
  updated: READ,
  main: "doc",
  crumbs: [["Guides", "/guides"]],
  card: ["Cross-post Bluesky and Mastodon", "A bridge or a scheduler. What each one does."],
  imageAlt: "Cross-post between Bluesky and Mastodon with a bridge or PostJr",
  faq: CROSS_FAQ,
  body: `<h1>How to cross-post between Bluesky and Mastodon</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">There are two ways: a bridge such as Bridgy Fed makes one account visible in the other network, and a scheduler publishes a separate copy from each of your two accounts. Bridgy Fed's docs say it does not cross-post between separate accounts, so it cannot copy posts between a Bluesky and a Mastodon account you already have.</p>

      <section aria-labelledby="bridge">
        <h2 id="bridge">What a bridge does</h2>
        <p>Bridgy Fed connects web sites, the fediverse and Bluesky. It makes your profile on one visible in another, so people can follow you, see your posts, and reply, like and repost across the gap, in both directions. It is a free, non-commercial, open source service.</p>
        <p>It does this by federating an account, not by copying posts between two. When it bridges one of your accounts into a new network, Bridgy Fed fully owns the bridged account there. The docs answer the question directly: it does not bridge two existing accounts, and they point to other cross-posting tools for that.</p>
      </section>

      <section aria-labelledby="scheduler">
        <h2 id="scheduler">What a scheduler does</h2>
        <p>A scheduler such as PostJr works with the two accounts you already have. You connect both, write once, and it publishes a copy to each at the time you choose. Each copy follows its network's rules: Bluesky allows ${BLUESKY.maxChars} graphemes and counts a link in full, and Mastodon allows ${MASTODON.maxChars} by default, or whatever your server sets, and counts a link as 23.</p>
        <p>You can reword one copy without touching the other, and you can send threads to both. Replies stay on the network where they were written, because the two posts are separate.</p>
        ${videoNote("crossPost")}
      </section>

      <section aria-labelledby="compare">
        <h2 id="compare">Bridge or scheduler</h2>
        ${table("Bridgy Fed compared with a scheduler", ["Difference", "Bridge (Bridgy Fed)", "Scheduler (PostJr)"], [
          ["Accounts", "One account, shown in the other network as a bridged account the bridge owns", "Your two existing accounts, each posted to by you"],
          ["Copies posts between two accounts you own", "No, its docs say it does not", "Yes, a separate copy to each"],
          ["Choose the time", "No, it follows your original post", "Yes, now or any time you pick"],
          ["Reword per network", "No", "Yes, each network has its own tab"],
          ["Limits checked", "No", `Yes: ${BLUESKY.maxChars} graphemes on Bluesky, your server's limit on Mastodon`],
          ["Price", "Free, supported by donations", "From $29 a month for 6 accounts, 7 days free, card required"],
        ])}
        <p>Use a bridge if you want people on the other network to see you without running a second account. Use a scheduler or cross-posting tool if you keep an account on each network and want the same post on both. For a comparison of tools, see the ${BEST}.</p>
      </section>

      <section aria-labelledby="others">
        <h2 id="others">Cross-posting to X or Threads instead</h2>
        <p>For Bluesky and X, read <a href="/guides/post-to-bluesky-and-x">how to post to Bluesky and X at the same time</a>. PostJr's Threads support is built and waits for Meta's approval of PostJr's app, so you cannot connect Threads yet.</p>
        <p>To count a draft first, use the <a href="${LIMIT_PAGES.bluesky}">Bluesky</a> and <a href="${LIMIT_PAGES.mastodon}">Mastodon</a> character limit checkers, and see <a href="/schedule-bluesky-posts">scheduling Bluesky posts</a> and <a href="/schedule-mastodon-posts">scheduling Mastodon posts</a>.</p>
      </section>

      ${sourcesSection([
        ["Bridgy Fed docs", "https://fed.brid.gy/docs"],
        ["Bridgy Fed home page", "https://fed.brid.gy/"],
        ["Mastodon documentation: Posting to your profile", "https://docs.joinmastodon.org/user/posting/"],
        ["Bluesky app.bsky.feed.post lexicon", "https://github.com/bluesky-social/atproto/blob/main/packages/api/lexicons/app/bsky/feed/post.json"],
      ])}
      ${cta}`,
})

const DISCORD_FAQ: Faq = [
  ["Can you schedule a message on Discord without a bot?", "Only if Discord has given you its scheduled messages beta. Discord's support page lists scheduled messages as a beta feature, says users are picked at random, and says support cannot add you. Without it, a message needs a bot, a webhook called on a timer, or a scheduler."],
  ["Can a Discord webhook schedule a message?", "No. Discord's Execute Webhook call has no send-time field, so a webhook posts the moment it is called. To post at a set time, something else has to call it then, such as a cron job or a scheduled GitHub Actions workflow."],
  ["Does PostJr post to Discord as me?", "No. PostJr posts as its own bot, which you add to a server where you have the Manage Server permission. You choose which text and announcement channels it may use, and each channel is its own account. It never pings @everyone, roles or people from a post."],
  ["Does my computer need to stay on?", "Not for PostJr. Publishing runs on Cloudflare, so nothing has to be open on your side. A bot you host yourself, or a cron job, runs only while the machine or service that runs it is up, so check where it lives before you rely on it for an announcement."],
]

export const discordGuide = (): Page => ({
  path: "/guides/schedule-discord-messages",
  title: "How to Schedule Discord Messages (Beta, Bot or Webhook)",
  description: "Discord is testing scheduled messages for some users. Without the beta, use a bot, a webhook called on a timer, or PostJr. How each works and what each needs.",
  updated: READ,
  main: "doc",
  crumbs: [["Guides", "/guides"]],
  card: ["Schedule Discord messages", "The beta, a bot, a webhook or PostJr."],
  imageAlt: "How to schedule Discord messages with a bot, a webhook or PostJr",
  faq: DISCORD_FAQ,
  body: `<h1>How to schedule Discord messages</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Discord is testing scheduled messages in a beta that only some users have, and its support page says it lets you set a future time to send a message in DMs and channels. Without the beta, schedule with a bot or a scheduler, because a webhook sends the moment it is called.</p>

      <section aria-labelledby="options">
        <h2 id="options">Four ways to schedule a Discord message</h2>
        ${table("Ways to schedule a Discord message", ["Way", "What you need", "Limit"], [
          ["Discord's scheduled messages beta", "Access to the beta, which Discord gives to users at random", "You cannot ask for access"],
          ["A webhook called on a timer", "A server channel with a webhook, and something that calls it at the time, such as cron", "Posts as the webhook, with no calendar"],
          ["A bot", "A bot that stores your message and sends it at the time, hosted by you or by someone else", "Depends on the bot"],
          ["A scheduler such as PostJr", "A PostJr account, and the PostJr bot added to your server", `${DISCORD.maxChars.toLocaleString("en")} characters a message`],
        ])}
      </section>

      <section aria-labelledby="beta">
        <h2 id="beta">Does Discord have scheduled messages?</h2>
        <p>Discord's support article on its beta programs lists scheduled messages among the active beta features: set a time in the future to send your messages in DMs and channels. It says users in a beta are chosen at random, that support cannot add you, and that a feature may roll out to everyone if it goes well. A beta feature carries a beta label in the app. If you do not see one, you do not have it.</p>
        <p>Scheduled Events is a different feature, for scheduling an event on a server. It does not schedule a message.</p>
      </section>

      <section aria-labelledby="webhook">
        <h2 id="webhook">Can a webhook schedule a message?</h2>
        <p>Not on its own. Discord's Execute Webhook call takes the message and sends it at once, and has no field for a send time. A webhook therefore needs something that calls it at the right moment. A GitHub Actions workflow with a <code>schedule</code> trigger can do that, at intervals as short as 5 minutes. GitHub warns that scheduled runs can be delayed under load, especially at the start of an hour, and that queued jobs may be dropped.</p>
        <p>A webhook is the free option if you can write the call. It posts under the webhook's name, and you keep the schedule yourself.</p>
      </section>

      <section aria-labelledby="postjr">
        <h2 id="postjr">How to schedule Discord messages with PostJr</h2>
        <ol>
          <li>Add the PostJr bot to your server. You need the Manage Server permission.</li>
          <li>Choose the text and announcement channels PostJr may post in. Each channel is its own account.</li>
          <li>Write the message and pick a time. PostJr counts the ${DISCORD.maxChars.toLocaleString("en")}-character limit as you write.</li>
        </ol>
        <p>PostJr posts as its bot, not as you. The bot needs View Channel, Send Messages, Attach Files, Embed Links and Read Message History. A file can be up to 20 MB and a message up to 25 MB in all, and a post carries images or one video, not both. A thread becomes replies in the same channel. PostJr has no free plan. It starts at $29 a month for 6 accounts, with 7 days free and a card required.</p>
        <p>The product page for the network is <a href="/schedule-discord-posts">Schedule Discord posts</a>. To post a GitHub release to Discord, see <a href="/guides/announce-github-releases">announcing GitHub releases</a>.</p>
      </section>

      ${sourcesSection([
        ["Discord Support: Discord's Beta Programs FAQ", "https://support.discord.com/hc/en-us/articles/42536197426071-Discord-s-Beta-Programs-FAQ"],
        ["Discord developer docs: Webhook resource, Execute Webhook", "https://docs.discord.com/developers/resources/webhook#execute-webhook"],
        ["GitHub Docs: Events that trigger workflows, schedule", "https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule"],
      ])}
      ${cta}`,
})

const CHATGPT_FAQ: Faq = [
  ["Can ChatGPT post to social media by itself?", "No. ChatGPT writes the text, and a scheduler connected to your accounts publishes it. Once a scheduler's plugin is connected, you ask in the chat and the plugin schedules the post, so nothing is copied by hand."],
  ["Does ChatGPT post without asking me?", "Not through PostJr. Its plugin schedules or publishes only when you ask, and each post shows on your PostJr calendar, where you can move it, send it back to drafts or delete it."],
  ["Which networks can ChatGPT post to through PostJr?", `${liveNetworkNames()}. PostJr checks each copy against that network's limits before it saves the post, and names the network that is over.`],
  ["Can I use Claude or Codex instead?", "Yes. They connect to the same PostJr server at https://app.postjr.com/mcp, and the AI agents page has the steps for each."],
]

export const chatgptGuide = (): Page => ({
  path: "/guides/schedule-posts-from-chatgpt",
  title: "Let ChatGPT Schedule Your Social Posts, No Copy and Paste",
  description: "ChatGPT can schedule your social posts once a scheduler's plugin is connected. How PostJr's ChatGPT plugin works, the other options, and what it cannot do.",
  updated: READ,
  main: "doc",
  crumbs: [["Guides", "/guides"]],
  card: ["Schedule posts from ChatGPT", "A plugin, a custom server or Zapier."],
  imageAlt: "Let ChatGPT schedule your social posts with PostJr's plugin",
  faq: CHATGPT_FAQ,
  body: `<h1>How to let ChatGPT schedule your social posts</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Connect a scheduler's plugin in ChatGPT and sign in, and ChatGPT can put a post on your schedule from the chat, with no copying and pasting. On its own ChatGPT only writes the text. With PostJr's plugin it checks the post against each network's limits, schedules it for the time and zone you name, and tells you whether it published.</p>

      <section aria-labelledby="alone">
        <h2 id="alone">What ChatGPT can do on its own</h2>
        <p>ChatGPT writes and edits posts, but it has no way into your social accounts. Something connected to them has to do the posting. A plugin in ChatGPT's directory gives ChatGPT that connection: it talks to a scheduler through MCP (Model Context Protocol), and the scheduler holds your accounts.</p>
      </section>

      <section aria-labelledby="postjr">
        <h2 id="postjr">How to set it up with PostJr</h2>
        <ol>
          <li>Make a PostJr account and connect your social accounts in PostJr. ChatGPT cannot connect an account for you.</li>
          <li>Open <a href="${CHATGPT_PLUGIN}">PostJr in ChatGPT's plugins</a>, press <strong>Connect</strong>, and sign in to PostJr.</li>
          <li>In a chat, type <code>@PostJr</code> and ask, for example: <q>Schedule this for tomorrow at 9:00 on Bluesky and Mastodon.</q></li>
        </ol>
        <p>ChatGPT schedules or publishes only when you ask. The post lands on the same calendar you see in PostJr, where you can move it or send it back to drafts. You can also ask <q>Which of my posts failed this week, and why?</q> PostJr publishes to ${liveNetworkNames()}. It has no free plan: it starts at ${PRICE.starter} a month for ${PLANS.starter.accounts} accounts, with ${TRIAL_DAYS} days free and a card required.</p>
        <p>Claude, Claude Code and Codex connect to the same server. The steps for each are on the <a href="/agents">AI agents page</a>.</p>
      </section>

      <section aria-labelledby="options">
        <h2 id="options">Three ways to connect ChatGPT to your accounts</h2>
        ${table("Ways to let ChatGPT schedule social posts", ["Way", "What you do", "What to know"], [
          ["A scheduler's plugin", "Install the scheduler's plugin from ChatGPT's directory and sign in. PostJr and Buffer both have one.", "Buffer says its plugin works on every Buffer plan, Free included, and every ChatGPT plan (10 December 2026)."],
          ["A custom MCP server", "Add the scheduler's MCP address yourself under Plugins, then Add custom MCP server.", "OpenAI lists this for ChatGPT Business, Enterprise and Edu, and on Business only admins and owners can add one."],
          ["Zapier or Make", "Build a workflow that has ChatGPT write a post and a scheduler publish it on a timer.", "Runs with nobody in the chat, and takes the most setup."],
        ])}
        <p>PostJr's MCP address is <code>https://app.postjr.com/mcp</code>.</p>
      </section>

      <section aria-labelledby="cannot">
        <h2 id="cannot">What ChatGPT cannot do through PostJr</h2>
        <ul>${AGENT_CANNOT.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>
      </section>

      ${sourcesSection([
        ["PostJr in ChatGPT's plugins", CHATGPT_PLUGIN],
        ["OpenAI Help: Connecting custom MCP servers in ChatGPT", "https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt"],
        ["Buffer: How to Post to Social Media from ChatGPT (10 December 2026)", "https://buffer.com/resources/how-to-post-to-social-media-from-chatgpt"],
      ])}
      ${cta}`,
})
