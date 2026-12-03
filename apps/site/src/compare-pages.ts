import { esc } from "./layout.ts"
import { approvalNetworkNames, approvalSentence, liveNetworkNames, NO_FACEBOOK } from "./network-pages.ts"
import { APP, CHECKED, CHECKED_LONG, MCP_CHECKED_LONG, SUPPORT, type Faq, type Page } from "./page.ts"
import { PLANS, TRIAL_DAYS } from "@postjr/domain/billing"
import { PLAN_PRICES, PLANS_SENTENCE, PRICE, PRICE_TEXT } from "./plans.ts"

type Row = readonly [feature: string, postjr: string, other: string]

export type Source = readonly [label: string, href: string]

const table = (caption: string, otherName: string, rows: ReadonlyArray<Row>) =>
  `<div class="table-wrap"><table><caption class="sr-only">${esc(caption)}</caption><thead><tr><th scope="col">&nbsp;</th><th scope="col">PostJr</th><th scope="col">${esc(otherName)}</th></tr></thead><tbody>${rows
    .map(([feature, a, b]) => `<tr><th scope="row">${esc(feature)}</th><td>${esc(a)}</td><td>${esc(b)}</td></tr>`)
    .join("")}</tbody></table></div>`

export const sources = (list: ReadonlyArray<Source>) =>
  `<ul>${list.map(([label, href]) => `<li><a href="${href}" rel="noopener">${esc(label)}</a></li>`).join("")}</ul>`

const disclosure = `<p class="note">We make PostJr, so read this with that in mind. Every figure for another product comes from the public page linked under Sources, which we read on ${CHECKED_LONG}. Prices change. If something here is out of date, write to <a href="mailto:${SUPPORT}">${SUPPORT}</a> and we will fix it.</p>`

export const cta = `<p class="doc-cta"><a class="button" href="${APP}/">Start for $0</a></p>
      <p class="price">${PRICE_TEXT}</p>`

const POSTJR_FACTS: ReadonlyArray<string> = [
  `PostJr has three plans: ${PLANS_SENTENCE} Every plan has a ${TRIAL_DAYS}-day free trial. A card is required, and it is charged on day ${TRIAL_DAYS}.`,
  `PostJr publishes to ${liveNetworkNames({ linkedin: "LinkedIn (personal profiles)" })}. ${approvalSentence()} ${NO_FACEBOOK}`,
  "PostJr reads post numbers and follower counts on X, Bluesky and Mastodon, and nothing from LinkedIn yet. It has no inbox for comments, no AI writing tools and no team seats yet. One person owns a workspace.",
]

const NUMBERS_CELL = "Post numbers and follower counts on X, Bluesky and Mastodon only. Nothing from LinkedIn yet"

/** PostJr's "Networks" cell in every comparison table. */
const NETWORKS_CELL = `${liveNetworkNames({ linkedin: "LinkedIn profiles" })}. ${approvalNetworkNames()} built, awaiting each network's approval. No Facebook`

export const link = (path: string, label: string) => `<a href="${path}">${esc(label)}</a>`

export const BUFFER_SOURCES: ReadonlyArray<Source> = [
  ["Buffer pricing and feature table", "https://buffer.com/pricing"],
  ["Buffer's machine-readable pricing", "https://buffer.com/pricing.md"],
  ["Buffer MCP server", "https://buffer.com/mcp"],
]

export const POSTIZ_SOURCES: ReadonlyArray<Source> = [
  ["Postiz pricing", "https://postiz.com/pricing"],
  ["Postiz MCP server", "https://postiz.com/mcp"],
  ["Postiz documentation", "https://docs.postiz.com/"],
  ["Postiz source code (AGPL-3.0)", "https://github.com/gitroomhq/postiz-app"],
]

export const POST_BRIDGE_SOURCES: ReadonlyArray<Source> = [
  ["Post Bridge pricing", "https://www.post-bridge.com/pricing"],
  ["Post Bridge MCP", "https://www.post-bridge.com/mcp"],
  ["Post Bridge's own Postiz comparison", "https://www.post-bridge.com/postiz-alternative"],
]

const BUFFER_ROWS: ReadonlyArray<Row> = [
  ["Pricing model", `Three plans by account count: ${PLAN_PRICES}`, "Per channel: Free, Essentials from $5 a month and Team from $10 a month for each channel, when billed yearly"],
  ["Free plan", `No. ${TRIAL_DAYS}-day trial, card required`, "Yes. 3 channels, 10 scheduled posts per channel. Paid plans have a 14-day trial"],
  ["Networks", NETWORKS_CELL, "Bluesky, Facebook, Google Business Profile, Instagram, LinkedIn, Mastodon, Pinterest, Threads, TikTok, X, YouTube"],
  ["Threads of posts", "X, Bluesky, Mastodon, Discord and Slack; sent at once, after a wait, or at a like or comment count", "X, Bluesky, Threads and Mastodon. 1 on Free, unlimited on paid plans"],
  ["Calendar and drafts", "Yes", "Yes, on every plan"],
  ["Approval", "A review link lets someone without an account approve a post or ask for changes", "Approval workflows for your team, on the Team plan only"],
  ["Team members", "One owner per workspace", "1 user on Free and Essentials, unlimited on Team"],
  ["Analytics", NUMBERS_CELL, "Yes. 30 days of history on Free, 2 years on paid plans"],
  ["Comment inbox and AI assistant", "No", "Yes, on every plan"],
  ["API", "REST API with an OpenAPI description, on every plan", "Yes, with request limits by plan: 1,000 a month per channel on Free, 3,000 on Essentials, 10,000 on Team"],
  ["MCP server for AI agents", "Yes, with OAuth sign-in", "Yes, for Claude, ChatGPT and other MCP clients"],
]

const BUFFER_FAQ: Faq = [
  ["Is PostJr cheaper than Buffer?", `It depends on how many accounts you connect. Buffer's Essentials plan is $5 a month per channel when billed yearly, so up to five channels cost less than PostJr Starter's ${PRICE.starter} a month. At six channels the two cost about the same, and Buffer's price per channel falls once you pass ten. PostJr's price is set by plan: ${PRICE.pro} a month covers ${PLANS.pro.accounts} accounts and ${PRICE.agency} covers ${PLANS.agency.accounts}. PostJr can be paid monthly or yearly.`],
  ["Does PostJr have a free plan like Buffer?", `No. PostJr has a ${TRIAL_DAYS}-day free trial with a card required. Buffer has a free plan for 3 channels.`],
  ["Which should I pick to schedule posts from an AI agent?", `Both have an MCP server. Buffer's MCP page lists drafting posts, scheduling them, checking the queue, saving ideas and reviewing past posts. PostJr's agent can also check a post against each network's limits before saving it, wait for a post to publish and report the result, and delete a published post from the network. Buffer's page does not list those three. Read Buffer's page as of ${MCP_CHECKED_LONG}.`],
]

const POSTIZ_ROWS: ReadonlyArray<Row> = [
  ["Price", `${PLAN_PRICES}. About 20% less on yearly billing`, "Standard $29 a month for 5 channels, Team $39 for 10, Pro $49 for 30, Ultimate $99 for 100. About 20% less on yearly billing"],
  ["Trial", `${TRIAL_DAYS} days, card required`, "7 days on every plan"],
  ["Networks", NETWORKS_CELL, "More than 30 channels, including Facebook, YouTube, Pinterest, Reddit, Discord and Telegram, by Postiz's count"],
  ["Open source", "No. PostJr is a hosted service", "Yes, AGPL-3.0. You can self-host it"],
  ["Posts per month", "No limit set by the plan", "Unlimited on every plan"],
  ["API, webhooks and MCP", "REST API, webhooks, an MCP server and a command-line tool on every plan", "API, webhooks, MCP server and a command-line tool on every plan"],
  ["Recurring posts and threads", "Yes", "Yes (repeated posts and scheduled comments or threads)"],
  ["Team members", "One owner per workspace", "Not on Standard. Unlimited on Team and above"],
  ["Analytics", NUMBERS_CELL, "Yes, on every plan"],
  ["AI tools", "None. PostJr drafts nothing for you", "A writing copilot on every plan, plus monthly allowances of AI images, AI videos and video clipping"],
  ["Deleting a published post from the network", "Yes for Bluesky, Mastodon and X. TikTok and Instagram do not allow it through their APIs", "Not stated on the pages we read"],
]

const POSTIZ_FAQ: Faq = [
  ["Is Postiz or PostJr better for me?", "If you want the most networks, built-in AI tools, analytics beyond X, Bluesky and Mastodon, or the option to self-host, Postiz does more. If you post mostly to X, Bluesky, Mastodon and LinkedIn and want every post checked against each network's limits before it is saved, PostJr fits. Both have a 7-day trial."],
  ["Are PostJr and Postiz priced the same?", "Close. Both start at $29 a month: PostJr Starter includes 6 accounts and Postiz Standard 5 channels. Both charge $49 for 30 and $99 for 100. Postiz also has a $39 plan for 10 channels, which PostJr does not. Postiz Standard has no team members, and Postiz's higher plans add AI allowances."],
  ["Can I self-host PostJr?", "PostJr is sold as a hosted service at app.postjr.com. Postiz is open source and can be self-hosted."],
]

const POST_BRIDGE_ROWS: ReadonlyArray<Row> = [
  ["Price", PLAN_PRICES, "Marketer $39 a month for 15 accounts. Operator $99 a month for 99 accounts, then $1 for each account beyond that"],
  ["Trial", `${TRIAL_DAYS} days, card required, charged on day ${TRIAL_DAYS}`, "7 days, $0 due today"],
  ["Networks", NETWORKS_CELL, "X, Instagram, LinkedIn, Facebook, TikTok, YouTube, Bluesky, Threads, Pinterest, Google Business Profile"],
  ["Mastodon", "Yes", "Not in the list on its pricing page"],
  ["Posts per month", "No limit set by the plan", "Unlimited on paid plans, 5 on the free tier"],
  ["Calendar and scheduling", "Yes", "Yes, with bulk video scheduling and carousels"],
  ["Approval link for a client", "Yes, a review link per post", "Not stated on the pages we read"],
  ["Team members", "One owner per workspace", "Operator plan only"],
  ["Analytics", NUMBERS_CELL, "In beta"],
  ["API and MCP", "REST API and MCP server on every plan", "API and MCP server on every plan"],
]

const POST_BRIDGE_FAQ: Faq = [
  ["Is PostJr cheaper than Post Bridge?", `For six accounts or fewer, yes: PostJr Starter is ${PRICE.starter} a month against $39. From 7 to 15 accounts Post Bridge is cheaper: its $39 covers 15, and PostJr Pro is ${PRICE.pro} for ${PLANS.pro.accounts}. At the top the two are close: PostJr Agency is ${PRICE.agency} for ${PLANS.agency.accounts} accounts and Post Bridge Operator is $99 for 99.`],
  ["Does PostJr support Mastodon?", "Yes. Post Bridge's pricing page does not list Mastodon."],
  ["Who is each one for?", "Post Bridge is aimed at one person posting to many accounts on many networks, including video-first networks. PostJr is aimed at people who want one calendar, a few networks, per-network checks and one API that agents use."],
]

const page = (
  path: string,
  other: string,
  title: string,
  description: string,
  rows: ReadonlyArray<Row>,
  verdict: readonly [string, string],
  list: ReadonlyArray<Source>,
  faq: Faq,
  home: string,
  quick: readonly [string, string],
  heading = `PostJr vs ${other}`,
  more = "",
): Page => ({
  path,
  title,
  description,
  main: "doc",
  crumbs: [["Alternatives", "/alternatives"]],
  card: [`PostJr vs ${other}`, `Prices and features, checked ${CHECKED}.`],
  faq,
  imageAlt: `PostJr compared with ${other}`,
  body: `<h1>${esc(heading)}</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">${esc(home)}</p>
      <p><strong>${esc(other)} fits if</strong> ${esc(quick[0])} <strong>PostJr fits if</strong> ${esc(quick[1])}</p>
      ${disclosure}
      <section aria-labelledby="table">
        <h2 id="table">Side by side, as of ${CHECKED_LONG}</h2>
        ${table(`PostJr compared with ${other}`, other, rows)}
      </section>
      <section aria-labelledby="choose">
        <h2 id="choose">Which one to choose</h2>
        <p><strong>Choose ${esc(other)} if</strong> ${esc(verdict[0])}</p>
        <p><strong>Choose PostJr if</strong> ${esc(verdict[1])}</p>
        <p>What PostJr has today, in short:</p>
        <ul>${POSTJR_FACTS.map((fact) => `<li>${esc(fact)}</li>`).join("")}</ul>
        <p>See the other comparisons on the ${link("/alternatives", "alternatives page")}${more}, or read about ${link("/pricing", "PostJr's pricing")} and ${link("/features", "features")}.</p>
      </section>
      ${cta}
      <section aria-labelledby="sources">
        <h2 id="sources">Sources</h2>
        ${sources(list)}
        <p>All read on ${CHECKED_LONG}.</p>
      </section>`,
})

export const bufferPage = () =>
  page(
    "/vs/buffer",
    "Buffer",
    "Buffer Alternative With API and MCP on Every Plan (2026)",
    `Looking for a Buffer alternative? PostJr vs Buffer: per-channel pricing against plans from ${PRICE.starter}, networks, approvals, API and MCP. Checked ${CHECKED_LONG}.`,
    BUFFER_ROWS,
    [
      "you want a free plan, analytics beyond X, Bluesky and Mastodon, a comment inbox, or Facebook, Instagram, YouTube or Pinterest today, or you need team approvals. Buffer also costs less when you connect fewer than six channels.",
      "you connect six or more accounts on X, Bluesky, Mastodon, LinkedIn, Discord, Telegram or Slack (Buffer lists none of the last three), want a price set by plan, not by channel, and want the same API for the app, the command line and your AI agent.",
    ],
    BUFFER_SOURCES,
    BUFFER_FAQ,
    "Buffer is the best-known scheduler and charges per channel. PostJr charges by plan, for a set number of accounts. This page puts the facts next to each other so you can decide.",
    ["you want a free plan, a comment inbox, or Instagram, Facebook, YouTube or Pinterest today.", "you post to X, Bluesky, Mastodon, LinkedIn, Discord, Telegram or Slack, or want your agent to check posts before it saves them."],
    undefined,
    ` and ${link("/compare/mcp-schedulers", "MCP schedulers compared")}`,
  )

export const postizPage = () =>
  page(
    "/vs/postiz",
    "Postiz",
    "Postiz Alternative: PostJr vs Postiz Compared (2026)",
    "Looking for a Postiz alternative? PostJr vs Postiz: price, networks, open source, API, MCP, analytics and AI tools. Checked 14 November 2026, with sources.",
    POSTIZ_ROWS,
    [
      "you want the widest choice of networks, built-in AI tools, analytics beyond X, Bluesky and Mastodon, team members or the option to run it yourself. Postiz is open source and does more than PostJr today.",
      `you post mostly to X, Bluesky, Mastodon and LinkedIn, want every post checked against each network's limits before it is saved, by you or by your agent, and want to delete a published post from the network without leaving the calendar. PostJr does less than Postiz, and at ${PLANS.pro.accounts} and ${PLANS.agency.accounts} accounts it costs the same.`,
    ],
    POSTIZ_SOURCES,
    POSTIZ_FAQ,
    "Postiz is the open-source scheduler with the longest feature list. PostJr does less, and checks every post against each network's limits before it is saved. This page puts the facts next to each other so you can decide.",
    ["you want more networks, built-in AI tools or to run the software yourself.", "you post mostly to X, Bluesky, Mastodon and LinkedIn and want every post checked before it is saved."],
    "PostJr vs Postiz: a hosted Postiz alternative",
    ` and ${link("/compare/postiz-vs-post-bridge", "Postiz vs Post Bridge")}`,
  )

export const postBridgePage = () =>
  page(
    "/vs/post-bridge",
    "Post Bridge",
    "Post Bridge Alternative: PostJr vs Post Bridge (2026)",
    "Looking for a Post Bridge alternative? PostJr vs Post Bridge: price per account, networks, approvals, analytics, API and MCP. Checked 14 November 2026, with sources.",
    POST_BRIDGE_ROWS,
    [
      "you post to many accounts, need YouTube, Pinterest, Facebook or Instagram today, or want to schedule video in bulk. Post Bridge includes 15 accounts for $39.",
      `you want Mastodon and LinkedIn, a per-post review link for clients, and plans from ${PRICE.starter} for ${PLANS.starter.accounts} accounts up to ${PLANS.agency.accounts}.`,
    ],
    POST_BRIDGE_SOURCES,
    POST_BRIDGE_FAQ,
    "Post Bridge is a scheduler aimed at one person posting everywhere, priced by plan. PostJr is priced by plan too. This page puts the facts next to each other so you can decide.",
    ["you post on video networks or need Instagram, YouTube, TikTok, Pinterest or Facebook today.", "you want Mastodon, Discord, Telegram or Slack, a review link for clients, or every post checked before it is saved."],
    undefined,
    ` and ${link("/compare/postiz-vs-post-bridge", "Postiz vs Post Bridge")}`,
  )

const ALT_ROWS: ReadonlyArray<readonly [string, string, string, string, string]> = [
  ["Starting price", `${PRICE.starter} a month, ${PLANS.starter.accounts} accounts (Pro ${PRICE.pro} for ${PLANS.pro.accounts}, Agency ${PRICE.agency} for ${PLANS.agency.accounts})`, "Free; paid from $5 a month per channel, billed yearly", "$29 a month, 5 channels", "$39 a month, 15 accounts"],
  ["Free plan or trial", `${TRIAL_DAYS}-day trial, card required`, "Free plan for 3 channels; 14-day trial", "7-day trial; self-host for free", "7-day trial"],
  ["How it charges", "By plan, by account count", "Per channel", "By plan, by channel count", "By plan, by account count"],
  ["Open source", "No", "No", "Yes, AGPL-3.0", "No"],
  ["MCP server", "Yes", "Yes", "Yes", "Yes"],
  ["Analytics", "Limited: X, Bluesky and Mastodon", "Yes", "Yes", "Beta"],
  ["Team members", "No", "Team plan", "Team plan and up", "Operator plan"],
]

export const alternativesPage = (): Page => ({
  path: "/alternatives",
  title: "Scheduler Comparison: PostJr, Buffer, Postiz, Post Bridge",
  description: "Four social media schedulers side by side: PostJr, Buffer, Postiz and Post Bridge. Prices, free plans, MCP, analytics and who each fits. Checked 14 November 2026.",
  main: "doc",
  crumbs: [],
  card: ["Scheduler alternatives, compared", `PostJr, Buffer, Postiz and Post Bridge. Checked ${CHECKED}.`],
  imageAlt: "A comparison of four social media schedulers",
  body: `<h1>Social media scheduler alternatives, compared</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Four schedulers that suit people who run their own accounts, with the facts we could check on ${CHECKED_LONG}. Each has its own page with more, and ${link("/compare/mcp-schedulers", "MCP schedulers compared")} looks only at what an agent can do.</p>
      ${disclosure}
      <section aria-labelledby="table">
        <h2 id="table">At a glance</h2>
        <div class="table-wrap"><table><caption class="sr-only">PostJr, Buffer, Postiz and Post Bridge compared</caption><thead><tr><th scope="col">&nbsp;</th><th scope="col">PostJr</th><th scope="col">Buffer</th><th scope="col">Postiz</th><th scope="col">Post Bridge</th></tr></thead><tbody>${ALT_ROWS.map(
          ([feature, ...cells]) => `<tr><th scope="row">${esc(feature)}</th>${cells.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`,
        ).join("")}</tbody></table></div>
      </section>
      <section aria-labelledby="who">
        <h2 id="who">Who each one fits</h2>
        <h3>Buffer</h3>
        <p>You want a free plan, analytics beyond X, Bluesky and Mastodon, a comment inbox, or many networks, and you connect only a few channels. Read ${link("/vs/buffer", "PostJr vs Buffer")}.</p>
        <h3>Postiz</h3>
        <p>You want the longest list of networks, AI tools, or to run the software yourself. Read ${link("/vs/postiz", "PostJr vs Postiz")}.</p>
        <h3>Post Bridge</h3>
        <p>You post to many accounts and want a flat price for 15 of them. Read ${link("/vs/post-bridge", "PostJr vs Post Bridge")}.</p>
        <h3>PostJr</h3>
        <p>You want a price set by plan, one calendar, a preview of each network's version of a post, every post checked against each network's limits before it is saved, and one API for the app, the command line and your AI agent. PostJr reads post numbers only on X, Bluesky and Mastodon and has no team seats yet. Read the ${link("/features", "features")} and the ${link("/pricing", "pricing")}.</p>
      </section>
      ${cta}
      <section aria-labelledby="sources">
        <h2 id="sources">Sources</h2>
        ${sources([...BUFFER_SOURCES.slice(0, 1), ...POSTIZ_SOURCES.slice(0, 1), ...POST_BRIDGE_SOURCES.slice(0, 1)])}
        <p>All read on ${CHECKED_LONG}.</p>
      </section>`,
})
