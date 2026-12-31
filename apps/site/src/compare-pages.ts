import { esc } from "./layout.ts"
import { approvalNetworkNames, approvalSentence, liveNetworkNames, NO_FACEBOOK } from "./network-pages.ts"
import { APP, CHECKED, CHECKED_LONG, SUPPORT, type Faq, type Page } from "./page.ts"
import { bestLinks, VS_RIVALS } from "./compare-list.ts"
import { PLANS, TRIAL_DAYS } from "@postjr/domain/billing"
import { PLAN_PRICES, PLANS_SENTENCE, PRICE, PRICE_TEXT } from "./plans.ts"

export type Row = readonly [feature: string, postjr: string, other: string]

export type Source = readonly [label: string, href: string]

const table = (caption: string, otherName: string, rows: ReadonlyArray<Row>) =>
  `<div class="table-wrap"><table><caption class="sr-only">${esc(caption)}</caption><thead><tr><th scope="col">&nbsp;</th><th scope="col">PostJr</th><th scope="col">${esc(otherName)}</th></tr></thead><tbody>${rows
    .map(([feature, a, b]) => `<tr><th scope="row">${esc(feature)}</th><td>${esc(a)}</td><td>${esc(b)}</td></tr>`)
    .join("")}</tbody></table></div>`

export const sources = (list: ReadonlyArray<Source>) =>
  `<ul>${list.map(([label, href]) => `<li><a href="${href}" rel="noopener">${esc(label)}</a></li>`).join("")}</ul>`

export const disclosure = `<p class="note">We make PostJr, so read this with that in mind. Every figure for another product comes from the public page linked under Sources, which we read on ${CHECKED_LONG}. Prices change. If something here is out of date, write to <a href="mailto:${SUPPORT}">${SUPPORT}</a> and we will fix it.</p>`

export const cta = `<p class="doc-cta"><a class="button" href="${APP}/">Start for $0</a></p>
      <p class="price">${PRICE_TEXT}</p>`

const POSTJR_FACTS: ReadonlyArray<string> = [
  `PostJr has three plans: ${PLANS_SENTENCE} Every plan has a ${TRIAL_DAYS}-day free trial. A card is required, and it is charged on day ${TRIAL_DAYS}.`,
  `PostJr publishes to ${liveNetworkNames({ linkedin: "LinkedIn (personal profiles)" })}. ${approvalSentence()} ${NO_FACEBOOK}`,
  "PostJr reads post numbers and follower counts on X, Bluesky, Mastodon and YouTube, and nothing from LinkedIn yet. It has no inbox for comments, no AI writing tools and no team seats yet. One person owns a workspace.",
]

export const NUMBERS_CELL = "Post numbers and follower counts on X, Bluesky, Mastodon and YouTube only. Nothing from LinkedIn yet"

/** PostJr's "Networks" cell in every comparison table. */
export const NETWORKS_CELL = `${liveNetworkNames({ linkedin: "LinkedIn profiles" })}. ${approvalNetworkNames()} built, awaiting each network's approval. No Facebook`

/** PostJr's cells that more than one comparison table repeats. */
export const THREADS_CELL = "X, Bluesky, Mastodon, Discord and Slack; sent at once, after a wait, or at a like or comment count"
export const APPROVAL_CELL = "A review link lets someone without an account approve a post or ask for changes"
export const TEAM_CELL = "One owner per workspace"
export const API_CELL = "REST API with an OpenAPI description, on every plan"
export const MCP_CELL = "Yes, with OAuth sign-in, on every plan"
export const NO_FREE_PLAN_CELL = `No. ${TRIAL_DAYS}-day trial, card required`

export const link = (path: string, label: string) => `<a href="${path}">${esc(label)}</a>`

export const BUFFER_SOURCES: ReadonlyArray<Source> = [
  ["Buffer pricing and feature table", "https://buffer.com/pricing"],
  ["Buffer's machine-readable pricing", "https://buffer.com/pricing.md"],
  ["Buffer MCP server", "https://buffer.com/mcp"],
  ["Buffer MCP tools and sign-in", "https://developers.buffer.com/guides/integrations/mcp.html"],
]

export const POSTIZ_SOURCES: ReadonlyArray<Source> = [
  ["Postiz pricing", "https://postiz.com/pricing"],
  ["Postiz MCP server", "https://postiz.com/mcp"],
  ["Postiz documentation", "https://docs.postiz.com/"],
  ["Postiz Cloud overview", "https://docs.postiz.com/cloud/overview"],
  ["Postiz source code (AGPL-3.0)", "https://github.com/gitroomhq/postiz-app"],
]

export const POST_BRIDGE_SOURCES: ReadonlyArray<Source> = [
  ["Post Bridge pricing", "https://www.post-bridge.com/pricing"],
  ["Post Bridge MCP", "https://www.post-bridge.com/mcp"],
  ["Post Bridge's own Postiz comparison", "https://www.post-bridge.com/postiz-alternative"],
]

const BUFFER_ROWS: ReadonlyArray<Row> = [
  ["Pricing model", `Three plans by account count: ${PLAN_PRICES}`, "Per channel, in tiers. Essentials is $6 a channel a month for the first 10 channels, or $5 billed yearly. Team is $12, or $10 billed yearly. The 11th channel onward costs less"],
  ["Cost at 5 and 25 channels, billed monthly", `Starter ${PRICE.starter} covers up to ${PLANS.starter.accounts} accounts. Pro ${PRICE.pro} covers up to ${PLANS.pro.accounts}`, "Essentials $30 for 5 channels and $120 for 25. Team $60 for 5 and $180 for 25"],
  ["Free plan", NO_FREE_PLAN_CELL, "Yes. 3 channels, 10 scheduled posts per channel. Paid plans have a 14-day trial"],
  ["Networks", NETWORKS_CELL, "Instagram, Facebook, LinkedIn, X, Threads, Bluesky, Mastodon, TikTok, YouTube, Pinterest, Google Business Profile and Substack"],
  ["Threads of posts", THREADS_CELL, "1 on Free, unlimited on paid plans"],
  ["Calendar and drafts", "Yes", "Yes, on every plan"],
  ["Approval", APPROVAL_CELL, "Approval workflows for your team, on the Team plan only"],
  ["Team members", TEAM_CELL, "1 user on Free and Essentials, unlimited on Team"],
  ["Analytics", NUMBERS_CELL, "Yes. 30 days of history on Free, 2 years on paid plans"],
  ["Comment inbox and AI assistant", "No", "Yes, on every plan"],
  ["API", API_CELL, "Yes, on every plan. Requests a month per channel: 1,000 on Free (up to 3,000 in all), 3,000 on Essentials (up to 30,000), 10,000 on Team (up to 100,000)"],
  ["MCP server for AI agents", MCP_CELL, "Yes, on every plan, Free included. Works with Claude, ChatGPT, Cursor, Raycast, Perplexity and others"],
]

const BUFFER_FAQ: Faq = [
  ["Is PostJr cheaper than Buffer?", `It depends on how many accounts you connect. Billed monthly, Buffer Essentials is $6 a channel for the first ten, so 4 channels cost $24 against PostJr Starter's ${PRICE.starter}. At 5 channels Buffer costs $30, about the same. From 6 channels PostJr costs less: Buffer is $36 for 6 channels and $120 for 25, and PostJr Pro covers ${PLANS.pro.accounts} accounts for ${PRICE.pro}. Billed yearly, Buffer is $5 a channel and PostJr Starter is $${PLANS.starter.yearlyCents / 100} a year, which is $${(PLANS.starter.yearlyCents / 1200).toFixed(2)} a month, so PostJr costs less from 5 channels.`],
  ["Does PostJr have a free plan like Buffer?", `No. PostJr has a ${TRIAL_DAYS}-day free trial with a card required. Buffer has a free plan for 3 channels.`],
  ["Which should I pick to schedule posts from an AI agent?", `Both have an MCP server on every plan. Buffer's MCP documentation (read 13 December 2026) lists scheduling, editing and deleting posts, threads, post analytics, ideas and templates, and most AI tools sign in with OAuth. PostJr's agent can also check a post against each network's limits before saving it, wait for a post to publish and report the result, and delete a published post from the network. Buffer's documentation does not list those three.`],
]

const POSTIZ_ROWS: ReadonlyArray<Row> = [
  ["Price", `${PLAN_PRICES}. About 20% less on yearly billing`, "Standard $29 a month for 5 channels, Team $39 for 10, Pro $49 for 30, Ultimate $99 for 100. Yearly billing is $23, $31, $39 and $79 a month, about 20% less"],
  ["Trial", `${TRIAL_DAYS} days, card required`, "7 days on every plan"],
  ["Hosted version", "Yes, at app.postjr.com. Nothing to install, and posts go out with your laptop closed", "Yes, Postiz Cloud at platform.postiz.com, with each network's developer app already registered. No free plan: the app stays locked until you subscribe or start the trial"],
  ["Networks", NETWORKS_CELL, "30+ platforms by Postiz's count, including X, LinkedIn, Instagram, Facebook, TikTok, YouTube, Threads, Pinterest, Reddit, Discord, Bluesky and Mastodon"],
  ["Open source", "Yes, AGPL-3.0. You can self-host it on your own Cloudflare account", "Yes, AGPL-3.0. You can self-host it"],
  ["Posts per month", "No limit set by the plan", "Unlimited on every plan"],
  ["API, webhooks and MCP", "REST API, webhooks, an MCP server and a command-line tool on every plan", "API, webhooks, MCP server and a command-line tool on every plan"],
  ["Recurring posts and threads", "Yes", "Yes (repeated posts and scheduled comments or threads)"],
  ["Team members", TEAM_CELL, "Not on Standard. Unlimited on Team and above"],
  ["Analytics", NUMBERS_CELL, "Yes, on every plan"],
  ["AI tools", "None. PostJr drafts nothing for you", "A writing copilot on every plan, and monthly allowances of AI videos and video clipping on every plan. AI images from Team up"],
  ["Deleting a published post from the network", "Yes for Bluesky, Mastodon and X. TikTok and Instagram do not allow it through their APIs", "Not stated on the pages we read"],
]

const POSTIZ_FAQ: Faq = [
  ["Is there a hosted Postiz alternative?", "Yes. PostJr is hosted: you sign up at app.postjr.com and it publishes from Cloudflare, so there is no server to run. Postiz is hosted too, as Postiz Cloud at platform.postiz.com, from $29 a month with a 7-day trial and no free plan."],
  ["Is Postiz or PostJr better for me?", "If you want the most networks, built-in AI tools, or analytics beyond X, Bluesky, Mastodon and YouTube, Postiz does more. If you post mostly to X, Bluesky, Mastodon and LinkedIn and want every post checked against each network's limits before it is saved, PostJr fits. Both have a 7-day trial."],
  ["Are PostJr and Postiz priced the same?", "Close. Both start at $29 a month: PostJr Starter includes 6 accounts and Postiz Standard 5 channels. Both charge $49 for 30 and $99 for 100. Postiz also has a $39 plan for 10 channels, which PostJr does not. Postiz Standard has no team members, and Postiz's higher plans add AI allowances."],
  ["Can I self-host PostJr?", "Yes. PostJr is open source under AGPL-3.0 and runs on your own Cloudflare account, on the Workers Free plan. Bluesky and Mastodon work with no setup; X, LinkedIn, YouTube, TikTok, Threads and Instagram need developer apps of your own. The code and the guide are at github.com/jhomra21/postjr. Postiz is open source too and can be self-hosted."],
]

const POST_BRIDGE_ROWS: ReadonlyArray<Row> = [
  ["Price", PLAN_PRICES, "Marketer $39 a month for 15 accounts. Operator $99 a month for 99 accounts, then $1 for each account beyond that. Yearly billing gives 2 months free"],
  ["Trial", `${TRIAL_DAYS} days, card required, charged on day ${TRIAL_DAYS}`, "7 days, $0 due today"],
  ["Networks", NETWORKS_CELL, "X, Instagram, LinkedIn, Facebook, TikTok, YouTube, Bluesky, Threads, Pinterest, Google Business Profile"],
  ["Mastodon", "Yes", "Not in the list on its pricing page"],
  ["Posts per month", "No limit set by the plan", "Unlimited on paid plans. Its FAQ says 5 for free users"],
  ["Calendar and scheduling", "Yes", "Yes, with bulk video scheduling and carousels"],
  ["Approval link for a client", "Yes, a review link per post", "Not stated on the pages we read"],
  ["Team members", TEAM_CELL, "Operator plan only"],
  ["Analytics", NUMBERS_CELL, "In beta"],
  ["API and MCP", "REST API and MCP server on every plan", "API and MCP server on every plan. Its MCP page lists 16 tools"],
]

const POST_BRIDGE_FAQ: Faq = [
  ["Is PostJr cheaper than Post Bridge?", `For six accounts or fewer, yes: PostJr Starter is ${PRICE.starter} a month against $39. From 7 to 15 accounts Post Bridge is cheaper: its $39 covers 15, and PostJr Pro is ${PRICE.pro} for ${PLANS.pro.accounts}. At the top the two are close: PostJr Agency is ${PRICE.agency} for ${PLANS.agency.accounts} accounts and Post Bridge Operator is $99 for 99.`],
  ["Does PostJr support Mastodon?", "Yes. Post Bridge's pricing page does not list Mastodon."],
  ["Who is each one for?", "Post Bridge is aimed at one person posting to many accounts on many networks, including video-first networks. PostJr is aimed at people who want one calendar, a few networks, per-network checks and one API that agents use."],
]

interface Comparison {
  readonly path: string
  /** The day the page last changed, when that is later than CHECKED. */
  readonly updated?: string
  readonly other: string
  readonly title: string
  readonly description: string
  /** The H1: the buyer's own question, with both names. */
  readonly heading: string
  /** The first one or two sentences: who should pick PostJr and who should pick the other product. */
  readonly lede: string
  readonly rows: ReadonlyArray<Row>
  readonly verdict: readonly [other: string, postjr: string]
  readonly sources: ReadonlyArray<Source>
  readonly faq: Faq
  /** Extra links at the end of "Which one to choose", as HTML that starts with a space. */
  readonly more?: string
}

export const page = (c: Comparison): Page => ({
  path: c.path,
  title: c.title,
  description: c.description,
  main: "doc",
  crumbs: [["Alternatives", "/alternatives"]],
  card: [`PostJr vs ${c.other}`, `Prices and features, checked ${CHECKED}.`],
  faq: c.faq,
  updated: c.updated ?? CHECKED,
  imageAlt: `PostJr compared with ${c.other}`,
  body: `<h1>${esc(c.heading)}</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">${esc(c.lede)}</p>
      ${disclosure}
      <section aria-labelledby="table">
        <h2 id="table">Side by side, as of ${CHECKED_LONG}</h2>
        ${table(`PostJr compared with ${c.other}`, c.other, c.rows)}
      </section>
      <section aria-labelledby="choose">
        <h2 id="choose">Which one to choose</h2>
        <p><strong>Choose ${esc(c.other)} if</strong> ${esc(c.verdict[0])}</p>
        <p><strong>Choose PostJr if</strong> ${esc(c.verdict[1])}</p>
        <p>What PostJr has today, in short:</p>
        <ul>${POSTJR_FACTS.map((fact) => `<li>${esc(fact)}</li>`).join("")}</ul>
        <p>See the other comparisons on the ${link("/alternatives", "alternatives page")}${c.more ?? ""}, or read about ${link("/pricing", "PostJr's pricing")} and ${link("/features", "features")}. Ranked lists: ${bestLinks()}.</p>
      </section>
      ${cta}
      <section aria-labelledby="sources">
        <h2 id="sources">Sources</h2>
        ${sources(c.sources)}
        <p>All read on ${CHECKED_LONG}.</p>
      </section>`,
})

export const bufferPage = () =>
  page({
    path: "/vs/buffer",
    other: "Buffer",
    title: "Buffer Alternative With API and MCP on Every Plan (2026)",
    description: `Buffer alternative with an API: PostJr fits 5 or more accounts at a flat ${PRICE.starter} a month, Buffer fits a free plan. Prices checked ${CHECKED_LONG}.`,
    heading: "A Buffer alternative with an API: PostJr vs Buffer",
    lede: `Pick PostJr if you connect 5 or more accounts, or post to Discord, Telegram or Slack, and want a flat plan price with the API and MCP in every plan: Starter is ${PRICE.starter} a month for ${PLANS.starter.accounts} accounts. Pick Buffer if you want a free plan, connect fewer than 5 channels, or need Facebook, Instagram, Pinterest or direct TikTok posts today.`,
    rows: BUFFER_ROWS,
    verdict: [
      "you want a free plan, analytics beyond X, Bluesky, Mastodon and YouTube, a comment inbox, or Facebook, Instagram, Pinterest or direct TikTok posts today, or you need team approvals. Buffer also costs less when you connect fewer than 5 channels.",
      "you connect 5 or more accounts on X, Bluesky, Mastodon, LinkedIn, TikTok (as drafts), YouTube Shorts, Discord, Telegram or Slack, want a price set by plan, not by channel, and want the same API for the app, the command line and your AI agent.",
    ],
    sources: BUFFER_SOURCES,
    faq: BUFFER_FAQ,
    more: ` and ${link("/compare/mcp-schedulers", "MCP schedulers compared")}`,
  })

export const postizPage = () =>
  page({
    path: "/vs/postiz",
    other: "Postiz",
    title: "Hosted Postiz Alternative: PostJr vs Postiz Compared (2026)",
    description: `Hosted Postiz alternative: PostJr runs at app.postjr.com with nothing to install. Postiz Cloud starts at $29 and does more. Prices checked ${CHECKED_LONG}.`,
    heading: "A hosted Postiz alternative: PostJr vs Postiz",
    lede: `PostJr is hosted: sign up at app.postjr.com and it publishes from Cloudflare, with no server to run. Postiz has a hosted version too, Postiz Cloud from $29 a month, and it does more: it reaches 30+ platforms and adds AI tools and team seats. Pick PostJr if you post mostly to X, Bluesky, Mastodon and LinkedIn and want every post checked against each network's limits before it is saved. At ${PLANS.pro.accounts} and ${PLANS.agency.accounts} accounts the two cost the same.`,
    rows: POSTIZ_ROWS,
    verdict: [
      "you want the widest choice of networks, built-in AI tools, analytics beyond X, Bluesky, Mastodon and YouTube, or team members. Postiz does more than PostJr today.",
      `you post mostly to X, Bluesky, Mastodon and LinkedIn, want every post checked against each network's limits before it is saved, by you or by your agent, and want to delete a published post from the network without leaving the calendar. PostJr does less than Postiz, and at ${PLANS.pro.accounts} and ${PLANS.agency.accounts} accounts it costs the same.`,
    ],
    sources: POSTIZ_SOURCES,
    faq: POSTIZ_FAQ,
    more: ` and ${link("/compare/postiz-vs-post-bridge", "Postiz vs Post Bridge")}`,
  })

export const postBridgePage = () =>
  page({
    path: "/vs/post-bridge",
    other: "Post Bridge",
    title: "Post Bridge Alternative: PostJr vs Post Bridge (2026)",
    description: `Post Bridge alternative: PostJr costs ${PRICE.starter} for ${PLANS.starter.accounts} accounts against $39 for 15, and adds Mastodon, Discord, Telegram and Slack. Checked ${CHECKED_LONG}.`,
    heading: "A Post Bridge alternative: PostJr vs Post Bridge",
    lede: `Pick PostJr if you have ${PLANS.starter.accounts} accounts or fewer, or post to Mastodon, Discord, Telegram or Slack: Starter is ${PRICE.starter} a month against Post Bridge's $39. Pick Post Bridge if you post video to Instagram, Pinterest or Facebook today, or straight to a public TikTok profile, or connect 7 to 15 accounts, which its $39 plan covers.`,
    rows: POST_BRIDGE_ROWS,
    verdict: [
      "you post to many accounts, need Pinterest, Facebook, Instagram or direct TikTok posts today, or want to schedule video in bulk. Post Bridge includes 15 accounts for $39.",
      `you want Mastodon and LinkedIn, a per-post review link for clients, and plans from ${PRICE.starter} for ${PLANS.starter.accounts} accounts up to ${PLANS.agency.accounts}.`,
    ],
    sources: POST_BRIDGE_SOURCES,
    faq: POST_BRIDGE_FAQ,
    more: ` and ${link("/compare/postiz-vs-post-bridge", "Postiz vs Post Bridge")}`,
  })

const ALT_ROWS: ReadonlyArray<readonly [string, string, string, string, string]> = [
  ["Starting price", `${PRICE.starter} a month, ${PLANS.starter.accounts} accounts (Pro ${PRICE.pro} for ${PLANS.pro.accounts}, Agency ${PRICE.agency} for ${PLANS.agency.accounts})`, "Free; paid from $6 a month per channel, $5 billed yearly", "$29 a month, 5 channels", "$39 a month, 15 accounts"],
  ["Free plan or trial", `${TRIAL_DAYS}-day trial, card required; self-host for free`, "Free plan for 3 channels; 14-day trial", "7-day trial; self-host for free", "7-day trial"],
  ["How it charges", "By plan, by account count", "Per channel", "By plan, by channel count", "By plan, by account count"],
  ["Open source", "Yes, AGPL-3.0", "No", "Yes, AGPL-3.0", "No"],
  ["MCP server", "Yes", "Yes", "Yes", "Yes"],
  ["Analytics", "Limited: X, Bluesky, Mastodon and YouTube", "Yes", "Yes", "Beta"],
  ["Team members", "No", "Team plan", "Team plan and up", "Operator plan"],
]

/** One line for each rival that has its own page and is not in the table. Each line comes from the pricing or plans page in that page's sources. */
const ALSO: ReadonlyArray<readonly [name: string, path: string, line: string]> = [
  ["Typefully", "/vs/typefully", "A writing and scheduling tool for X, Bluesky, LinkedIn, Threads, Mastodon and Substack. It has a free plan with 10 posts a month."],
  ["Hootsuite", "/vs/hootsuite", "From $69 a month, billed yearly, for 5 accounts and 1 user. It adds an inbox from Standard and approvals on Advanced."],
  ["Publer", "/vs/publer", "A free plan for 3 accounts, then paid plans priced per account, from $5 a month or $4 billed yearly. The API and MCP are on Business."],
  ["Metricool", "/vs/metricool", "A free plan for 1 brand that includes Metricool's MCP. Paid plans are priced by the number of brands."],
  ["Zernio", "/vs/zernio", "An API for developers, formerly called Late. It charges per connected account and the first 2 are free."],
]

export const alternativesPage = (): Page => ({
  path: "/alternatives",
  title: "Social Media Scheduler Alternatives Compared (2026)",
  description: `Which social media scheduler to pick: Buffer for a free plan, Postiz for the most networks, PostJr for a flat price. Prices and MCP, checked ${CHECKED_LONG}.`,
  main: "doc",
  crumbs: [],
  card: ["Scheduler alternatives, compared", `${VS_RIVALS.length} schedulers against PostJr. Checked ${CHECKED}.`],
  updated: CHECKED,
  imageAlt: "A comparison of social media schedulers",
  body: `<h1>Social media scheduler alternatives, compared</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Pick Buffer for a free plan and for Facebook, Instagram, Pinterest and direct TikTok posts today, Postiz for the most networks or AI tools, and Post Bridge for video on many accounts. Pick PostJr for a flat plan price from ${PLANS.starter.accounts} accounts on X, Bluesky, Mastodon, LinkedIn, TikTok (as drafts), YouTube Shorts, Discord, Telegram and Slack, with an API and MCP in every plan.</p>
      ${disclosure}
      <section aria-labelledby="table">
        <h2 id="table">At a glance, as of ${CHECKED_LONG}</h2>
        <div class="table-wrap"><table><caption class="sr-only">PostJr, Buffer, Postiz and Post Bridge compared</caption><thead><tr><th scope="col">&nbsp;</th><th scope="col">PostJr</th><th scope="col">Buffer</th><th scope="col">Postiz</th><th scope="col">Post Bridge</th></tr></thead><tbody>${ALT_ROWS.map(
          ([feature, ...cells]) => `<tr><th scope="row">${esc(feature)}</th>${cells.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`,
        ).join("")}</tbody></table></div>
        <p>${link("/compare/mcp-schedulers", "MCP schedulers compared")} looks only at what an agent can do.</p>
      </section>
      <section aria-labelledby="who">
        <h2 id="who">Who each one fits</h2>
        <h3>Buffer</h3>
        <p>You want a free plan, analytics beyond X, Bluesky, Mastodon and YouTube, a comment inbox, or many networks, and you connect only a few channels. Read ${link("/vs/buffer", "PostJr vs Buffer")}.</p>
        <h3>Postiz</h3>
        <p>You want the longest list of networks, AI tools, or to run the software yourself. Read ${link("/vs/postiz", "PostJr vs Postiz")}.</p>
        <h3>Post Bridge</h3>
        <p>You post to many accounts and want a flat price for 15 of them. Read ${link("/vs/post-bridge", "PostJr vs Post Bridge")}.</p>
        <h3>PostJr</h3>
        <p>You want a price set by plan, one calendar, a preview of each network's version of a post, every post checked against each network's limits before it is saved, and one API for the app, the command line and your AI agent. PostJr reads post numbers only on X, Bluesky, Mastodon and YouTube, and has no team seats yet. Read the ${link("/features", "features")} and the ${link("/pricing", "pricing")}.</p>
      </section>
      <section aria-labelledby="best">
        <h2 id="best">Ranked lists</h2>
        <p>Each list ranks tools for one buyer, with PostJr first only where it fits. Read ${bestLinks()}.</p>
      </section>
      <section aria-labelledby="also">
        <h2 id="also">Also compared</h2>
        <ul>${ALSO.map(([name, path, line]) => `<li><strong>${link(path, `PostJr vs ${name}`)}.</strong> ${esc(line)}</li>`).join("")}</ul>
      </section>
      ${cta}
      <section aria-labelledby="sources">
        <h2 id="sources">Sources</h2>
        ${sources([
          ["Buffer pricing", "https://buffer.com/pricing"],
          ["Postiz pricing", "https://postiz.com/pricing"],
          ["Post Bridge pricing", "https://www.post-bridge.com/pricing"],
          ["Typefully pricing", "https://typefully.com/pricing"],
          ["Hootsuite plans", "https://www.hootsuite.com/plans"],
          ["Publer plans", "https://publer.com/plans"],
          ["Metricool pricing", "https://metricool.com/pricing/"],
          ["Zernio pricing", "https://zernio.com/pricing"],
        ])}
        <p>All read on ${CHECKED_LONG}.</p>
      </section>`,
})
