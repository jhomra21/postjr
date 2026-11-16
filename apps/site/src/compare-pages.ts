import { esc } from "./layout.ts"
import { APP, CHECKED, CHECKED_LONG, SUPPORT, type Faq, type Page } from "./page.ts"

type Row = readonly [feature: string, postjr: string, other: string]

type Source = readonly [label: string, href: string]

const table = (caption: string, otherName: string, rows: ReadonlyArray<Row>) =>
  `<div class="table-wrap"><table><caption class="sr-only">${esc(caption)}</caption><thead><tr><th scope="col">&nbsp;</th><th scope="col">PostJr</th><th scope="col">${esc(otherName)}</th></tr></thead><tbody>${rows
    .map(([feature, a, b]) => `<tr><th scope="row">${esc(feature)}</th><td>${esc(a)}</td><td>${esc(b)}</td></tr>`)
    .join("")}</tbody></table></div>`

const sources = (list: ReadonlyArray<Source>) =>
  `<ul>${list.map(([label, href]) => `<li><a href="${href}" rel="noopener">${esc(label)}</a></li>`).join("")}</ul>`

const disclosure = `<p class="note">We make PostJr, so read this with that in mind. Every figure for another product comes from the public page linked under Sources, which we read on ${CHECKED_LONG}. Prices change. If something here is out of date, write to <a href="mailto:${SUPPORT}">${SUPPORT}</a> and we will fix it.</p>`

const cta = `<p class="doc-cta"><a class="button" href="${APP}/">Start for $0</a></p>
      <p class="price">$0 today. 7 days free, card required, then $29 a month for up to 6 accounts.</p>`

const POSTJR_FACTS: ReadonlyArray<string> = [
  "PostJr has one plan: $29 a month for up to 6 connected accounts, with a 7-day free trial. The card is taken at the start and charged on day 7.",
  "PostJr publishes to X, Bluesky, Mastodon, LinkedIn (personal profiles) and TikTok. Threads and Instagram are built and wait on Meta's app review.",
  "PostJr reads post numbers and follower counts on X, Bluesky and Mastodon, and nothing from LinkedIn or TikTok yet. It has no inbox for comments, no AI writing tools and no team seats yet. One person owns a workspace.",
]

const NUMBERS_CELL = "Post numbers and follower counts on X, Bluesky and Mastodon only. Nothing from LinkedIn or TikTok yet"

const link = (path: string, label: string) => `<a href="${path}">${esc(label)}</a>`

const BUFFER_SOURCES: ReadonlyArray<Source> = [
  ["Buffer pricing and feature table", "https://buffer.com/pricing"],
  ["Buffer's machine-readable pricing", "https://buffer.com/pricing.md"],
  ["Buffer MCP server", "https://buffer.com/mcp"],
]

const POSTIZ_SOURCES: ReadonlyArray<Source> = [
  ["Postiz pricing", "https://postiz.com/pricing"],
  ["Postiz MCP server", "https://postiz.com/mcp"],
  ["Postiz documentation", "https://docs.postiz.com/"],
  ["Postiz source code (AGPL-3.0)", "https://github.com/gitroomhq/postiz-app"],
]

const POST_BRIDGE_SOURCES: ReadonlyArray<Source> = [
  ["Post Bridge pricing", "https://www.post-bridge.com/pricing"],
  ["Post Bridge MCP", "https://www.post-bridge.com/mcp"],
  ["Post Bridge's own Postiz comparison", "https://www.post-bridge.com/postiz-alternative"],
]

const BUFFER_ROWS: ReadonlyArray<Row> = [
  ["Pricing model", "One flat plan: $29 a month for 6 accounts", "Per channel: Free, Essentials from $5 a month and Team from $10 a month for each channel, when billed yearly"],
  ["Free plan", "No. 7-day trial, card required", "Yes. 3 channels, 10 scheduled posts per channel. Paid plans have a 14-day trial"],
  ["Networks", "X, Bluesky, Mastodon, LinkedIn profiles, TikTok. Threads and Instagram coming soon", "Bluesky, Facebook, Google Business Profile, Instagram, LinkedIn, Mastodon, Pinterest, Threads, TikTok, X, YouTube"],
  ["Threads of posts", "X, Bluesky, Mastodon and Threads, plus first comments on Instagram; sent at once, after a wait, or at a like or comment count", "X, Bluesky, Threads and Mastodon. 1 on Free, unlimited on paid plans"],
  ["Calendar and drafts", "Yes", "Yes, on every plan"],
  ["Approval", "A review link lets someone without an account approve a post or ask for changes", "Approval workflows for your team, on the Team plan only"],
  ["Team members", "One owner per workspace", "1 user on Free and Essentials, unlimited on Team"],
  ["Analytics", NUMBERS_CELL, "Yes. 30 days of history on Free, 2 years on paid plans"],
  ["Comment inbox and AI assistant", "No", "Yes, on every plan"],
  ["API", "REST API with an OpenAPI description, on the one plan", "Yes, with request limits by plan: 1,000 a month per channel on Free, 3,000 on Essentials, 10,000 on Team"],
  ["MCP server for AI agents", "Yes, with OAuth sign-in", "Yes, for Claude, ChatGPT and other MCP clients"],
]

const BUFFER_FAQ: Faq = [
  ["Is PostJr cheaper than Buffer?", "It depends on how many accounts you connect. Buffer's Essentials plan is $5 a month per channel when billed yearly, so up to five channels cost less than PostJr's $29. At six channels the two cost about the same, and Buffer's price per channel falls once you pass ten. PostJr is a flat $29 with no yearly commitment."],
  ["Does PostJr have a free plan like Buffer?", "No. PostJr has a 7-day free trial with a card required. Buffer has a free plan for 3 channels."],
  ["Which should I pick to schedule posts from an AI agent?", "Both have an MCP server. PostJr is built around one API that the app, the command line and agents all use, and its agent setup is on the AI agents page. Buffer's agent integrations are listed on its site."],
]

const POSTIZ_ROWS: ReadonlyArray<Row> = [
  ["Price", "$29 a month for 6 accounts, one plan", "Standard $29 a month for 5 channels, Team $39 for 10, Pro $49 for 30, Ultimate $99 for 100. About 20% less on yearly billing"],
  ["Trial", "7 days, card required", "7 days on every plan"],
  ["Networks", "X, Bluesky, Mastodon, LinkedIn profiles, TikTok. Threads and Instagram coming soon", "More than 30 channels, including Facebook, YouTube, Pinterest, Reddit, Discord and Telegram, by Postiz's count"],
  ["Open source", "No. PostJr is a hosted service", "Yes, AGPL-3.0. You can self-host it"],
  ["Posts per month", "No limit set by the plan", "Unlimited on every plan"],
  ["API, webhooks and MCP", "REST API, webhooks and an MCP server on the one plan", "API, webhooks, MCP server and a command-line tool on every plan"],
  ["Recurring posts and threads", "Yes", "Yes (repeated posts and scheduled comments or threads)"],
  ["Team members", "One owner per workspace", "Not on Standard. Unlimited on Team and above"],
  ["Analytics", NUMBERS_CELL, "Yes, on every plan"],
  ["AI tools", "None. PostJr drafts nothing for you", "A writing copilot on every plan, plus monthly allowances of AI images, AI videos and video clipping"],
  ["Deleting a published post from the network", "Yes for Bluesky, Mastodon and X. TikTok and Instagram do not allow it through their APIs", "Not stated on the pages we read"],
]

const POSTIZ_FAQ: Faq = [
  ["Is Postiz or PostJr better for me?", "If you want the most networks, built-in AI tools, analytics beyond X, Bluesky and Mastodon, or the option to self-host, Postiz does more. If you want a smaller tool with one price, a calendar and an API that agents use, PostJr is simpler. Both have a 7-day trial."],
  ["Are PostJr and Postiz priced the same?", "The entry price is the same, $29 a month. PostJr includes 6 accounts and Postiz Standard includes 5 channels. Postiz Standard has no team members, and Postiz's higher plans add channels and AI allowances."],
  ["Can I self-host PostJr?", "PostJr is sold as a hosted service at app.postjr.com. Postiz is open source and can be self-hosted."],
]

const POST_BRIDGE_ROWS: ReadonlyArray<Row> = [
  ["Price", "$29 a month for 6 accounts", "Marketer $39 a month for 15 accounts. Operator $99 a month for 99 accounts, then $1 for each account beyond that"],
  ["Trial", "7 days, card required, charged on day 7", "7 days, $0 due today"],
  ["Networks", "X, Bluesky, Mastodon, LinkedIn profiles, TikTok. Threads and Instagram coming soon", "X, Instagram, LinkedIn, Facebook, TikTok, YouTube, Bluesky, Threads, Pinterest, Google Business Profile"],
  ["Mastodon", "Yes", "Not in the list on its pricing page"],
  ["Posts per month", "No limit set by the plan", "Unlimited on paid plans, 5 on the free tier"],
  ["Calendar and scheduling", "Yes", "Yes, with bulk video scheduling and carousels"],
  ["Approval link for a client", "Yes, a review link per post", "Not stated on the pages we read"],
  ["Team members", "One owner per workspace", "Operator plan only"],
  ["Analytics", NUMBERS_CELL, "In beta"],
  ["API and MCP", "REST API and MCP server on the one plan", "API and MCP server on every plan"],
]

const POST_BRIDGE_FAQ: Faq = [
  ["Is PostJr cheaper than Post Bridge?", "For six accounts or fewer, yes: $29 a month against $39. Post Bridge is the only one of the two that takes more than six accounts, and its $39 covers 15."],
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
): Page => ({
  path,
  title,
  description,
  main: "doc",
  crumbs: [["Alternatives", "/alternatives"]],
  card: [`PostJr vs ${other}`, `Prices and features, checked ${CHECKED}.`],
  faq,
  imageAlt: `PostJr compared with ${other}`,
  body: `<h1>PostJr vs ${esc(other)}</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">${esc(home)}</p>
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
        <p>See the other comparisons on the ${link("/alternatives", "alternatives page")}, or read about ${link("/pricing", "PostJr's pricing")} and ${link("/features", "features")}.</p>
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
    "PostJr vs Buffer: Prices and Features Compared (2026)",
    "PostJr vs Buffer, side by side: per-channel pricing against one $29 plan, networks, approvals, analytics, API and MCP. Checked 14 November 2026, with sources.",
    BUFFER_ROWS,
    [
      "you want a free plan, analytics beyond X, Bluesky and Mastodon, a comment inbox, or Facebook, Instagram, YouTube or Pinterest today, or you need team approvals. Buffer also costs less when you connect fewer than six channels.",
      "you connect around six accounts on X, Bluesky, Mastodon, LinkedIn or TikTok, want one flat price, and want the same API for the app, the command line and your AI agent.",
    ],
    BUFFER_SOURCES,
    BUFFER_FAQ,
    "Buffer is the best-known scheduler and charges per channel. PostJr charges one flat price. This page puts the facts next to each other so you can decide.",
  )

export const postizPage = () =>
  page(
    "/vs/postiz",
    "Postiz",
    "PostJr vs Postiz: Prices and Features Compared (2026)",
    "PostJr vs Postiz, side by side: price, networks, open source, API, MCP, analytics and AI tools. Checked 14 November 2026, with sources.",
    POSTIZ_ROWS,
    [
      "you want the widest choice of networks, built-in AI tools, analytics beyond X, Bluesky and Mastodon, team members or the option to run it yourself. Postiz is open source and does more than PostJr today.",
      "you want a smaller tool with one price and one plan, a calendar that shows each network's version of a post, and an API that checks a post before saving it.",
    ],
    POSTIZ_SOURCES,
    POSTIZ_FAQ,
    "Postiz is the open-source scheduler with the longest feature list. PostJr is smaller and has one plan. This page puts the facts next to each other so you can decide.",
  )

export const postBridgePage = () =>
  page(
    "/vs/post-bridge",
    "Post Bridge",
    "PostJr vs Post Bridge: Prices and Features Compared (2026)",
    "PostJr vs Post Bridge, side by side: price per account, networks, approvals, analytics, API and MCP. Checked 14 November 2026, with sources.",
    POST_BRIDGE_ROWS,
    [
      "you post to many accounts, need YouTube, Pinterest, Facebook or Instagram today, or want to schedule video in bulk. Post Bridge includes 15 accounts for $39.",
      "you want Mastodon and LinkedIn, a per-post review link for clients, and a flat $29 for six accounts.",
    ],
    POST_BRIDGE_SOURCES,
    POST_BRIDGE_FAQ,
    "Post Bridge is a flat-price scheduler aimed at one person posting everywhere. PostJr is also flat-price. This page puts the facts next to each other so you can decide.",
  )

const ALT_ROWS: ReadonlyArray<readonly [string, string, string, string, string]> = [
  ["Starting price", "$29 a month, 6 accounts", "Free; paid from $5 a month per channel, billed yearly", "$29 a month, 5 channels", "$39 a month, 15 accounts"],
  ["Free plan or trial", "7-day trial, card required", "Free plan for 3 channels; 14-day trial", "7-day trial; self-host for free", "7-day trial"],
  ["How it charges", "Flat", "Per channel", "By plan, by channel count", "By plan, by account count"],
  ["Open source", "No", "No", "Yes, AGPL-3.0", "No"],
  ["MCP server", "Yes", "Yes", "Yes", "Yes"],
  ["Analytics", "Limited: X, Bluesky and Mastodon", "Yes", "Yes", "Beta"],
  ["Team members", "No", "Team plan", "Team plan and up", "Operator plan"],
]

export const alternativesPage = (): Page => ({
  path: "/alternatives",
  title: "Buffer, Postiz and Post Bridge Alternatives (2026)",
  description: "Four social media schedulers side by side: PostJr, Buffer, Postiz and Post Bridge. Prices, free plans, MCP, analytics and who each fits. Checked 14 November 2026.",
  main: "doc",
  crumbs: [],
  card: ["Scheduler alternatives, compared", `PostJr, Buffer, Postiz and Post Bridge. Checked ${CHECKED}.`],
  imageAlt: "A comparison of four social media schedulers",
  body: `<h1>Social media scheduler alternatives, compared</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Four schedulers that suit people who run their own accounts, with the facts we could check on ${CHECKED_LONG}. Each has its own page with more.</p>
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
        <p>You want one flat price, one calendar, a preview of each network's version of a post, and one API for the app, the command line and your AI agent. PostJr reads post numbers only on X, Bluesky and Mastodon and has no team seats yet. Read the ${link("/features", "features")} and the ${link("/pricing", "pricing")}.</p>
      </section>
      ${cta}
      <section aria-labelledby="sources">
        <h2 id="sources">Sources</h2>
        ${sources([...BUFFER_SOURCES.slice(0, 1), ...POSTIZ_SOURCES.slice(0, 1), ...POST_BRIDGE_SOURCES.slice(0, 1)])}
        <p>All read on ${CHECKED_LONG}.</p>
      </section>`,
})
