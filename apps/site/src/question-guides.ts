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
const LINKEDIN = rulesFor("linkedin")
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
  title: "Bluesky Mastodon Bridge: Set Up Bridgy Fed, or Use a Scheduler",
  description: "Bridgy Fed is a free bridge between Bluesky and Mastodon. How to turn it on from each side, what it leaves out, and when a scheduler fits better.",
  updated: "2026-12-27",
  main: "doc",
  crumbs: [["Guides", "/guides"]],
  card: ["Cross-post Bluesky and Mastodon", "A bridge or a scheduler. What each one does."],
  imageAlt: "Cross-post between Bluesky and Mastodon with a bridge or PostJr",
  faq: CROSS_FAQ,
  body: `<h1>How to bridge Bluesky and Mastodon, or cross-post to both</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Log in to Bridgy Fed with your Bluesky or Mastodon account and press Enable. It is free, and a bridge such as Bridgy Fed makes one account visible in the other network, so people there can follow you and reply. It does not copy posts between two accounts you already have. For that, use a scheduler such as PostJr, which publishes a separate copy from each account.</p>

      <section aria-labelledby="setup">
        <h2 id="setup">How to turn on the bridge</h2>
        <h3>From Bluesky to Mastodon</h3>
        <p>Log in at <a href="https://fed.brid.gy/login" rel="noopener">fed.brid.gy</a> and press Enable, or follow <code>@ap.brid.gy</code> on Bluesky. After a few minutes, people on Mastodon can find you as <code>@your-handle@bsky.brid.gy</code>, for example <code>@you.bsky.social@bsky.brid.gy</code>.</p>
        <h3>From Mastodon to Bluesky</h3>
        <p>Log in at the same address and press Enable. If Bridgy Fed cannot log in to your server, follow <code>@bsky.brid.gy@bsky.brid.gy</code> from Mastodon and accept its follow back. Your handle on Bluesky becomes <code>user.server.ap.brid.gy</code>, so <code>@you@mastodon.social</code> is <code>you.mastodon.social.ap.brid.gy</code>.</p>
        <h3>If nothing appears</h3>
        <p>Bridgy Fed needs a profile picture, and a Mastodon account at least a week old. It bridges only fully public posts, and generally only those you write after you turn it on. Some Mastodon servers block it, which your server's About page shows under Moderated servers. Mastodon posts over ${BLUESKY.maxChars} characters are cut short on Bluesky, and polls, edits and most GIFs do not cross to Bluesky.</p>
        <p>To turn the bridge off, block <code>@ap.brid.gy</code> on Bluesky, or <code>@bsky.brid.gy@bsky.brid.gy</code> on Mastodon.</p>
      </section>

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
      ], "27 December 2026")}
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
        <p>A webhook is the free option if you can write the call. It posts under the webhook's name, and you keep the schedule yourself. If your laptop makes the call, the post goes out only while it is awake: see <a href="/guides/scheduled-posts-laptop-closed">scheduled posts when your laptop is closed</a>.</p>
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

const LAPTOP_FAQ: Faq = [
  ["Do scheduled posts go out if my computer is off?", "A post stored on a hosted scheduler, such as PostJr, goes out with your computer off. A cron job on a Mac does not run while the Mac is off or asleep."],
  ["Do Claude scheduled tasks run when my computer is off?", "Cloud scheduled tasks do. A local task in Claude Code Desktop does not, and closing the lid sleeps it even with Keep computer awake on."],
  ["Will a missed post go out when I open the laptop?", "It depends. A launchd job runs when a sleeping Mac wakes, but waits for its next set time if the Mac was off. A local task in Claude Code Desktop makes one catch-up run. Cron does not catch up."],
  ["Does PostJr need my computer on?", "No. PostJr stores the post with its time and publishes it from Cloudflare, with no tab, app or laptop open."],
]

export const laptopClosedGuide = (): Page => ({
  path: "/guides/scheduled-posts-laptop-closed",
  title: "Scheduled Posts Not Going Out When Your Laptop Is Closed",
  description: "Scheduled posts stop when the schedule runs on your laptop and it sleeps. How to tell where yours runs, and how to move it to a server so posts still go out.",
  updated: "2026-12-23",
  main: "doc",
  crumbs: [["Guides", "/guides"]],
  card: ["Posts stop when the laptop closes", "Where your schedule runs, and how to move it."],
  imageAlt: "Scheduled posts that do not go out when the laptop is closed, and how to fix it",
  faq: LAPTOP_FAQ,
  body: `<h1>Scheduled posts don't go out when your laptop is closed</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Your schedule is probably running on the laptop, and a sleeping laptop runs nothing. Move the schedule to something that runs on a server: a hosted scheduler such as PostJr or Buffer, a cloud task, or a job on a machine that stays on. Keeping the laptop awake also works, while it stays on and online.</p>

      <section aria-labelledby="where">
        <h2 id="where">How to tell where your schedule runs</h2>
        <p>If you scheduled the post on a scheduler's website, its servers send it, and the laptop does not matter. Look for a failed post or a disconnected account there instead.</p>
        <p>If a script, cron, a desktop app, a self-hosted tool or a local agent task sends the post, the laptop has to be awake.</p>
      </section>

      <section aria-labelledby="table">
        <h2 id="table">What a closed laptop does to each schedule</h2>
        ${table("How each kind of schedule behaves when the laptop is closed", ["What runs the schedule", "Laptop closed", "What to know"], [
          ["cron on a Mac", "Does not run", "Apple: if the system is off or asleep, cron jobs do not execute until the next designated time."],
          ["launchd on a Mac with StartCalendarInterval", "Runs late, when the Mac wakes", "Apple: if the Mac was off instead of asleep, the job waits for the next designated time."],
          ["A local task in Claude Code Desktop", "Skipped", "Anthropic: runs only while the app is open and the computer is awake. Closing the lid still puts it to sleep, even with Keep computer awake on. On wake it starts one catch-up run for the latest missed time in the last seven days, so a post can go out hours late."],
          ["A cloud scheduled task in Claude or Claude Code", "Runs", "Anthropic: runs when the computer is off. It has connectors but not the files on your laptop. A Claude task that uses a folder still needs your computer."],
          ["A GitHub Actions workflow on a schedule", "Runs", "GitHub: scheduled runs can be delayed at busy times, such as the start of every hour, and some queued jobs may be dropped."],
          ["A hosted scheduler such as PostJr", "Runs", "The post is stored on the scheduler's servers with its time."],
        ])}
      </section>

      <section aria-labelledby="fix">
        <h2 id="fix">How to fix it</h2>
        <h3>Use a hosted scheduler</h3>
        <p>Schedule the post in a tool whose servers send it, such as PostJr or Buffer.</p>
        <h3>Move the job to the cloud</h3>
        <p>A GitHub Actions workflow on a schedule can run the job, and so can a cloud scheduled task. Your own script needs no scheduler subscription, but you maintain it, keep the network API keys, and pay for any server or API use.</p>
        <h3>Keep the machine awake</h3>
        <p>This is the weakest option. A restart, a flat battery or lost Wi-Fi still stops the post.</p>
      </section>

      <section aria-labelledby="postjr">
        <h2 id="postjr">How it works in PostJr</h2>
        <p>You write the post, choose the accounts and a time, and press Schedule. PostJr publishes it from Cloudflare at that time. If a network refuses a copy, the post shows as Failed with the reason, and you can retry it.</p>
        <p>An agent such as Claude or ChatGPT can put a post on that schedule, through the <a href="/agents">AI agents page</a> setup. Once it is scheduled, neither the agent nor your computer has to be running.</p>
        <p>PostJr publishes to ${liveNetworkNames()}. It has no free plan: it starts at ${PRICE.starter} a month for ${PLANS.starter.accounts} accounts, with ${TRIAL_DAYS} days free and a card required. To schedule from a chat, see <a href="/guides/schedule-posts-from-chatgpt">scheduling posts from ChatGPT</a>.</p>
      </section>

      ${sourcesSection([
        ["Apple: Scheduling Timed Jobs, effects of sleeping and powering off", "https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/ScheduledJobs.html"],
        ["Claude Code Docs: Schedule recurring tasks in Claude Code Desktop", "https://code.claude.com/docs/en/desktop-scheduled-tasks"],
        ["Claude Docs: Schedule recurring tasks", "https://claude.com/docs/cowork/scheduled-tasks"],
        ["GitHub Docs: Events that trigger workflows, schedule", "https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule"],
      ], "23 December 2026")}
      ${cta}`,
})

const CLAUDE_FAQ: Faq = [
  ["Can Claude post to LinkedIn for me?", "Yes, to your personal profile through PostJr, once you have connected LinkedIn in PostJr and added PostJr to Claude. PostJr cannot post to a LinkedIn Company Page. If you need a Page, use Buffer, which connects a profile or a page."],
  ["Will Claude post without asking me?", "It should not, but how much it checks is your setting. Anthropic's help page says Claude shows tool approval requests. It advises choosing Allow always only for a server and tool you trust to run unsupervised. To check the wording too, ask Claude to show you both versions before it schedules anything."],
  ["Does Claude have to stay open for a scheduled post?", "No. Once a post is scheduled, PostJr publishes it at that time. Neither Claude nor your computer has to be open."],
  ["Is there a free way to do this?", `Claude's Free plan allows one custom connector. PostJr has no free plan: it starts at ${PRICE.starter} a month for ${PLANS.starter.accounts} accounts, with ${TRIAL_DAYS} days free and a card required. Buffer has a free plan and says its MCP server is included on it.`],
]

export const claudeGuide = (): Page => ({
  path: "/guides/post-to-linkedin-and-x-from-claude",
  title: "Can Claude Post to LinkedIn and X for You? Yes, Here's How",
  description: "Claude can post to LinkedIn and X once you connect a scheduler to it. Setup steps, prompts to try, how the two copies differ and what Claude cannot do.",
  updated: "2026-12-24",
  main: "doc",
  crumbs: [["Guides", "/guides"]],
  card: ["Post to LinkedIn and X from Claude", "Connect a scheduler, then ask in the chat."],
  imageAlt: "Post to LinkedIn and X from Claude through PostJr's connector",
  faq: CLAUDE_FAQ,
  body: `<h1>How to get Claude to post to LinkedIn and X for you</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Yes, Claude can post to both once you connect a scheduler such as PostJr or Buffer to Claude as a connector. On its own Claude only writes the text. With PostJr connected, you ask in the chat for a post on your X account and your LinkedIn profile, and PostJr saves it as a draft, schedules it or publishes it.</p>

      <section aria-labelledby="alone">
        <h2 id="alone">What Claude can and cannot do alone</h2>
        <p>Claude can draft a post, cut it to length and rewrite it for a different audience. It has no way into your X or LinkedIn account by itself. A connector gives it one: Claude talks to the scheduler through MCP (Model Context Protocol), and the scheduler holds your accounts.</p>
      </section>

      <section aria-labelledby="setup">
        <h2 id="setup">How to set it up with PostJr</h2>
        <p>First make a PostJr account and connect X and LinkedIn inside PostJr. Claude cannot connect an account for you.</p>
        <h3>In the Claude app</h3>
        <ol>
          <li>Open <a href="https://claude.ai/customize/connectors">Customize, then Connectors</a>. Press <strong>+ Add</strong>, then <strong>Add custom connector</strong>.</li>
          <li>Enter <code>https://app.postjr.com/mcp</code> as the server URL and press <strong>Continue</strong>.</li>
          <li>Check the name, keep OAuth as the sign-in method and press <strong>Add</strong>.</li>
          <li>Connect, and sign in to PostJr.</li>
          <li>In a chat, press the <strong>+</strong> button, then <strong>Connectors</strong>, and turn on PostJr.</li>
        </ol>
        <p>Custom connectors work on Claude's Free, Pro, Max, Ultra, Team and Enterprise plans. Free is limited to one. On Team and Enterprise, an owner adds the connector first.</p>
        <h3>In Claude Code</h3>
        <p>Run this command, start <code>claude</code>, type <code>/mcp</code>, choose postjr and sign in.</p>
        <pre><code>claude mcp add --transport http postjr https://app.postjr.com/mcp</code></pre>
      </section>

      <section aria-labelledby="ask">
        <h2 id="ask">What to ask Claude</h2>
        <ul>
          <li><q>Schedule this on my X account and my LinkedIn profile for Tuesday at 9:00.</q></li>
          <li><q>Write a short version of these notes for X and a longer one for LinkedIn. Show me both before you schedule them.</q></li>
          <li><q>Save this as a draft for both, and give me a review link so my client can approve it.</q></li>
        </ul>
        <p>PostJr can save a draft, schedule, publish now, or hold a post until someone approves it through the review link. It checks each copy against that network's limits before it saves the post.</p>
      </section>

      <section aria-labelledby="differ">
        <h2 id="differ">How the X and LinkedIn copies differ</h2>
        ${table("How PostJr posts to X and LinkedIn", ["Rule", "X", "LinkedIn"], [
          ["Text limit", `${X.maxChars} characters, X Premium included`, `${LINKEDIN.maxChars.toLocaleString("en")} characters`],
          ["A link", "Counts as 23", "Counts in full"],
          ["Images in a post", `Up to ${X.maxImages}`, `Up to ${LINKEDIN.maxImages}`],
          ["A thread", "Sent as a thread", "Only the first part is sent"],
          ["Account", "Your X account", "Your personal profile, no Company Pages"],
        ])}
        <p>LinkedIn ends the connection after 60 days, and PostJr reminds you to reconnect a week before. See <a href="/schedule-x-posts">scheduling X posts</a> and <a href="/schedule-linkedin-posts">scheduling LinkedIn posts</a>.</p>
      </section>

      <section aria-labelledby="ways">
        <h2 id="ways">Ways to connect Claude to X and LinkedIn</h2>
        ${table("Ways to let Claude post to X and LinkedIn", ["Way", "What you do", "What to know"], [
          ["A scheduler's connector", "Add the scheduler to Claude and sign in.", "PostJr is paid. Buffer says its MCP server is on every Buffer plan, Free included, and Claude's plugin marketplace lists Buffer."],
          ["Zapier, Make or n8n", "Build a workflow that passes Claude's text to a publishing step.", "You set up and maintain the workflow."],
          ["Your own code on each network's API", "Register an app with X and with LinkedIn, then write the sign-in and publishing code.", "The most work. You keep the keys and run the code."],
        ])}
        <p>Choose Buffer if you need a LinkedIn Company Page or a free plan. Buffer also says LinkedIn has no public MCP server of its own for publishing.</p>
      </section>

      <section aria-labelledby="cannot">
        <h2 id="cannot">What Claude cannot do through PostJr</h2>
        <ul>${AGENT_CANNOT.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>
        <p>PostJr publishes to ${liveNetworkNames()}. It starts at ${PRICE.starter} a month for ${PLANS.starter.accounts} accounts, with ${TRIAL_DAYS} days free and a card required. The <a href="/agents">AI agents page</a> covers other agents, and there is a matching guide for <a href="/guides/schedule-posts-from-chatgpt">scheduling posts from ChatGPT</a>.</p>
      </section>

      ${sourcesSection([
        ["Anthropic Help: Get started with custom connectors using remote MCP", "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp"],
        ["Buffer: MCP server", "https://buffer.com/mcp"],
        ["Claude plugin marketplace: Buffer", "https://claude.com/marketplace/plugins/buffer"],
      ], "24 December 2026")}
      ${cta}`,
})
