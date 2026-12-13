import { esc } from "./layout.ts"
import { BUFFER_SOURCES, cta, link, POST_BRIDGE_SOURCES, POSTIZ_SOURCES, sources } from "./compare-pages.ts"
import { requireTools } from "./mcp-tools.ts"
import { liveNetworkNames } from "./network-pages.ts"
import { CHECKED, CHECKED_LONG, SUPPORT, type Faq, type Page } from "./page.ts"
import { PLAN_PRICES, PRICE } from "./plans.ts"
import { TRIAL_DAYS } from "@postjr/domain/billing"

const disclosure = `<p class="note">We make PostJr, so read this with that in mind. Every statement about another product comes from the public page linked under Sources, read on ${CHECKED_LONG}. "Not listed" means the page did not mention it, not that the product cannot do it. If something here is wrong, write to <a href="mailto:${SUPPORT}">${SUPPORT}</a> and we will fix it.</p>`

const grid = (caption: string, heads: ReadonlyArray<string>, rows: ReadonlyArray<ReadonlyArray<string>>) =>
  `<div class="table-wrap"><table><caption class="sr-only">${esc(caption)}</caption><thead><tr><th scope="col">&nbsp;</th>${heads.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows
    .map(([feature, ...cells]) => `<tr><th scope="row">${esc(feature!)}</th>${cells.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`)
    .join("")}</tbody></table></div>`

const NOT_LISTED = "Not listed on the page we read"

const MCP_ROWS: ReadonlyArray<ReadonlyArray<string>> = [
  [
    "What the page says an agent can do",
    "Write, check, schedule, edit, cancel and delete posts. List accounts, groups, feeds, webhooks, media, review links and analytics. The list is on the AI agents page",
    "Schedule or publish posts (threads on X, Bluesky, Mastodon and Threads), edit and delete them, list channels, posts and drafts, add up post analytics, save ideas, manage post templates",
    "List channels, schedule or publish posts (threads, comments, per-platform settings), list and manage scheduled posts, read platform settings, analytics, upload media from a URL, generate images and videos, clip long videos",
    "Schedule posts, check analytics, list accounts, see whether each post succeeded, upload media from a URL, edit scheduled posts and delete drafts. Its page lists 16 tools",
  ],
  [
    "Sign-in",
    "OAuth in the browser, or an API key sent as a bearer token",
    "OAuth in most AI tools, no API key. Its requests count against the same rate limits as Buffer's API keys",
    "OAuth with your Postiz account, or an API key in the URL or as a bearer token",
    "OAuth. An API key goes in the URL for clients that take only a URL",
  ],
  ["Check a post against each network's limits before saving", "Yes (check_post)", NOT_LISTED, NOT_LISTED, NOT_LISTED],
  ["Retry a create without making a duplicate", "Yes. A create takes an id, and the same call again returns the same post", NOT_LISTED, NOT_LISTED, NOT_LISTED],
  ["Wait for a post to publish and read the result", "Yes (wait_for_publications)", NOT_LISTED, NOT_LISTED, NOT_LISTED],
  ["Delete a published post from its network", "Yes, where the network allows it. Not TikTok or Instagram", NOT_LISTED, NOT_LISTED, NOT_LISTED],
  ["Hold a post for a client's approval", "Yes (set_review_requirement)", NOT_LISTED, NOT_LISTED, NOT_LISTED],
  ["Cut one agent's access", "Yes. Each connected agent app is listed in Settings with its dates, and revoked on its own", NOT_LISTED, NOT_LISTED, NOT_LISTED],
  ["Generate images or video", "No", NOT_LISTED, "Yes in the custom MCP link and the ChatGPT connector. Not in Claude's directory connector", NOT_LISTED],
]

/** The rows of the other tables on this page that come from the pricing pages. */
const PRICING_ROWS: ReadonlyArray<ReadonlyArray<string>> = [
  ["Networks", `${liveNetworkNames()}`, "Instagram, Facebook, LinkedIn, X, Threads, Bluesky, Mastodon, TikTok, YouTube, Pinterest, Google Business Profile, Substack", "30+ platforms, by Postiz's count", "X, Instagram, LinkedIn, Facebook, TikTok, YouTube, Bluesky, Threads, Pinterest, Google Business Profile"],
  ["MCP access in the price", `In every plan. ${PLAN_PRICES}`, "On every plan, Free included", "On every plan", "On every plan"],
]

const MCP_FAQ: Faq = [
  ["Which social media schedulers have an MCP server?", `Buffer, Postiz, Post Bridge and PostJr each have one, as their own pages say (read ${CHECKED_LONG}). Typefully, Hootsuite, Publer, Metricool and Zernio also list one, on their own pricing, help or docs pages. The table covers the first four.`],
  ["Can an AI agent check a post against a network's limits before it is saved?", `PostJr's agent can: check_post validates a post without saving it. The pages of Buffer, Postiz and Post Bridge do not list it, as of ${CHECKED_LONG}.`],
  ["Buffer or Postiz for scheduling posts with an AI agent?", `Buffer if you post to 3 channels or fewer: its free plan includes the MCP server, and most AI tools sign in with OAuth. Postiz if you want 30+ networks, images and video made by the agent, or to self-host: hosted plans start at $29 a month for 5 channels. Neither page lists checking a post against each network's limits before saving it or waiting for the publish result, which PostJr's agent does.`],
  ["Do I need an API key to connect an agent?", "No. PostJr, Buffer, Postiz and Post Bridge all sign you in with OAuth. Postiz and Post Bridge also take an API key in the URL for clients that take only a URL."],
  ["Does the MCP server cost extra?", `Not at PostJr: it is in every plan, from ${PRICE.starter} a month, with ${TRIAL_DAYS} days free and a card required. See each product's pricing page for the others.`],
]

export const mcpSchedulersPage = (): Page => {
  requireTools("check_post", "wait_for_publications", "delete_from_networks", "set_review_requirement")

  return {
    path: "/compare/mcp-schedulers",
    title: "Social Media Schedulers With MCP Compared (2026)",
    description: `Which scheduler's MCP server to pick: PostJr checks, waits and deletes, Postiz generates media. Four tools, with sources, read ${CHECKED_LONG}.`,
    main: "doc doc-wide",
    crumbs: [["Alternatives", "/alternatives"]],
    card: ["MCP schedulers, compared", `What an agent can do in each. Read ${CHECKED_LONG}.`],
    updated: CHECKED,
    faq: MCP_FAQ,
    imageAlt: "A comparison of the MCP servers of four social media schedulers",
    body: `<h1>Social media schedulers with MCP, compared</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Buffer, Postiz, Post Bridge and PostJr all have an MCP server that can schedule posts. Pick PostJr if your agent publishes while you are not watching, because only PostJr lists checking limits before saving, waiting for the result and deleting from the network. Pick Postiz if you want the agent to generate images and videos.</p>
      ${disclosure}
      <section aria-labelledby="table">
        <h2 id="table">What an agent can do, as of ${CHECKED_LONG}</h2>
        ${grid("MCP servers of four social media schedulers", ["PostJr", "Buffer", "Postiz", "Post Bridge"], MCP_ROWS)}
      </section>
      <section aria-labelledby="price">
        <h2 id="price">Networks and price</h2>
        <p>These two rows come from the pricing pages.</p>
        ${grid("Networks and price of four social media schedulers", ["PostJr", "Buffer", "Postiz", "Post Bridge"], PRICING_ROWS)}
      </section>
      <section aria-labelledby="reading">
        <h2 id="reading">How to read this</h2>
        <p>Postiz and Post Bridge reach many more networks, and Postiz can generate images and video through its MCP server, which PostJr cannot. PostJr's list of tools is on the ${link("/agents", "AI agents page")}. If you only need an agent to queue posts, any of the four does that. The rows above matter when you let an agent publish without watching it.</p>
        <p>Buffer's tool list and sign-in, and Postiz's sign-in, were read again on 13 December 2026, from their MCP documentation.</p>
        <p>Typefully, Hootsuite, Publer, Metricool and Zernio list MCP servers too, but we did not read their tool lists, so they are not in the table. Read each comparison in full: ${link("/vs/buffer", "PostJr vs Buffer")}, ${link("/vs/postiz", "PostJr vs Postiz")}, ${link("/vs/post-bridge", "PostJr vs Post Bridge")}, ${link("/vs/typefully", "Typefully")}, ${link("/vs/hootsuite", "Hootsuite")}, ${link("/vs/publer", "Publer")}, ${link("/vs/metricool", "Metricool")}, ${link("/vs/zernio", "Zernio")} and ${link("/compare/postiz-vs-post-bridge", "Postiz vs Post Bridge")}. For schedulers with an API, read the ${link("/best/social-media-scheduler-api", "best social media schedulers with an API")}. Network pages for agents: ${link("/mcp/mastodon", "Mastodon")}, ${link("/mcp/bluesky", "Bluesky")} and ${link("/mcp/telegram", "Telegram")}.</p>
      </section>
      ${cta}
      <section aria-labelledby="sources">
        <h2 id="sources">Sources</h2>
        ${sources([...BUFFER_SOURCES, ...POSTIZ_SOURCES, ...POST_BRIDGE_SOURCES])}
        <p>All read on ${CHECKED_LONG}.</p>
      </section>`,
  }
}

type Row = readonly [feature: string, postiz: string, postBridge: string]

const POSTIZ_BRIDGE_ROWS: ReadonlyArray<Row> = [
  ["Price", "Standard $29 a month for 5 channels, Team $39 for 10, Pro $49 for 30, Ultimate $99 for 100. Yearly billing is $23, $31, $39 and $79 a month, about 20% less", "Marketer $39 a month for 15 accounts. Operator $99 a month for 99 accounts, then $1 for each account beyond that. Yearly billing gives 2 months free"],
  ["Trial", "7 days on every plan", "7 days, $0 due today"],
  ["Networks", "30+ platforms by Postiz's count, including X, LinkedIn, Instagram, Facebook, TikTok, YouTube, Threads, Pinterest, Reddit, Discord, Bluesky and Mastodon", "X, Instagram, LinkedIn, Facebook, TikTok, YouTube, Bluesky, Threads, Pinterest, Google Business Profile"],
  ["Open source", "Yes, AGPL-3.0. You can self-host it", "No"],
  ["Posts per month", "Unlimited on every plan", "Unlimited on paid plans. Its FAQ says 5 for free users"],
  ["Team members", "Not on Standard. Unlimited on Team and above", "Operator plan only"],
  ["Analytics", "Yes, on every plan", "In beta"],
  ["AI tools", "A writing copilot on every plan, and monthly allowances of AI videos and video clipping on every plan. AI images from Team up", "Not stated on the pages we read"],
  ["API, webhooks and MCP", "API, webhooks, MCP server and a command-line tool on every plan", "API and MCP server on every plan"],
  ["MCP sign-in", "OAuth with your Postiz account. No API key needed", "OAuth. An API key goes in the URL for clients that take only a URL"],
]

const POSTIZ_BRIDGE_FAQ: Faq = [
  ["Is Postiz or Post Bridge cheaper?", "It depends on how many accounts you connect. Postiz Standard is $29 a month for 5 channels and Post Bridge Marketer is $39 for 15 accounts. At the top, Postiz Ultimate is $99 for 100 channels and Post Bridge Operator is $99 for 99 accounts, then $1 for each beyond that."],
  ["Which has more networks?", "Postiz says more than 30 channels. Post Bridge lists ten networks on its pricing page, and Mastodon is not among them."],
  ["Can I self-host either one?", "Postiz is open source (AGPL-3.0) and can be self-hosted. Post Bridge is not open source."],
  ["Do both have an MCP server?", "Yes. Both sign you in with OAuth. See the MCP comparison for what an agent can do in each."],
]

export const postizVsPostBridgePage = (): Page => ({
  path: "/compare/postiz-vs-post-bridge",
  title: "Postiz vs Post Bridge: Prices, Networks and MCP (2026)",
  description: `Postiz vs Post Bridge side by side: plans, networks, open source, posts a month, analytics and MCP, read from each product's own pages on ${CHECKED_LONG}.`,
  main: "doc doc-wide",
  crumbs: [["Alternatives", "/alternatives"]],
  card: ["Postiz vs Post Bridge", `Prices and features. Read ${CHECKED_LONG}.`],
  updated: CHECKED,
  faq: POSTIZ_BRIDGE_FAQ,
  imageAlt: "Postiz compared with Post Bridge",
  body: `<h1>Postiz vs Post Bridge</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Pick Postiz if you want 30+ platforms, AI tools, team members on a mid-priced plan or to self-host: it starts at $29 for 5 channels. Pick Post Bridge if you want 15 accounts for $39 with unlimited posts, or bulk video scheduling.</p>
      ${disclosure}
      <section aria-labelledby="table">
        <h2 id="table">Side by side, as of ${CHECKED_LONG}</h2>
        ${grid("Postiz compared with Post Bridge", ["Postiz", "Post Bridge"], POSTIZ_BRIDGE_ROWS)}
      </section>
      <section aria-labelledby="choose">
        <h2 id="choose">Which one to choose</h2>
        <p><strong>Choose Postiz if</strong> you want the widest list of networks, built-in AI tools, team members on a mid-priced plan, or to run the software yourself.</p>
        <p><strong>Choose Post Bridge if</strong> you post to many accounts and want a flat price for 15 of them at $39, or want bulk video scheduling.</p>
        <p>Post Bridge publishes its own comparison with Postiz. It is listed under Sources, and we read it as one side's view.</p>
      </section>
      <section aria-labelledby="third">
        <h2 id="third">Where PostJr fits</h2>
        <p>PostJr is neither. It posts to ${esc(liveNetworkNames())} only, and checks every post against each network's limits before it is saved. Read ${link("/vs/postiz", "PostJr vs Postiz")}, ${link("/vs/post-bridge", "PostJr vs Post Bridge")} or ${link("/compare/mcp-schedulers", "the MCP comparison")}.</p>
      </section>
      <section aria-labelledby="sources">
        <h2 id="sources">Sources</h2>
        ${sources([...POSTIZ_SOURCES, ...POST_BRIDGE_SOURCES])}
        <p>All read on ${CHECKED_LONG}.</p>
      </section>`,
})
