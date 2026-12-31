import { esc } from "./layout.ts"
import { cta, link, sources, type Source } from "./compare-pages.ts"
import { liveNetworkNames, NO_FACEBOOK } from "./network-pages.ts"
import { SUPPORT, type Faq, type Page } from "./page.ts"
import { PLANS, TRIAL_DAYS } from "@postjr/domain/billing"
import { PRICE } from "./plans.ts"

/** The day the "best" pages' competitor facts were read, apart from CHECKED because these pages were read later than the /vs pages. */
const READ = "2026-12-10"
const READ_LONG = "10 December 2026"

interface Tool {
  readonly name: string
  /** The /vs page for this tool, when there is one. */
  readonly vs?: string
  readonly verdict: string
  readonly pickIf: string
  readonly strengths: string
  readonly tradeoffs: string
  readonly price: string
}

interface Best {
  readonly readDate?: readonly [short: string, long: string]
  /** The day the page last changed, when that is later than the day its sources were read. */
  readonly updated?: string
  readonly path: string
  readonly title: string
  readonly description: string
  readonly heading: string
  readonly lede: string
  readonly cardHeadline: string
  readonly cardLine: string
  /** The question the ranked list answers, as its heading. */
  readonly question: string
  readonly criteria: ReadonlyArray<string>
  readonly tableHeads: ReadonlyArray<string>
  readonly tableRows: ReadonlyArray<ReadonlyArray<string>>
  readonly tableNote: string
  readonly tools: ReadonlyArray<Tool>
  readonly faq: Faq
  readonly sources: ReadonlyArray<Source>
  /** Links to the other pages that answer the next question, as HTML. */
  readonly next: string
}

const disclosure = (readLong: string) => `<p class="note">We make PostJr, so read this with that in mind. We rank it first for the buyer named in the opening, and its weak spots are in its own entry. Every fact about another product comes from the page linked under Sources, which we read on ${readLong}. Prices change. If something here is out of date, write to <a href="mailto:${SUPPORT}">${SUPPORT}</a> and we will fix it.</p>`

const grid = (caption: string, heads: ReadonlyArray<string>, rows: ReadonlyArray<ReadonlyArray<string>>) =>
  `<div class="table-wrap"><table><caption class="sr-only">${esc(caption)}</caption><thead><tr>${heads.map((h, i) => `<th scope="col">${i === 0 ? "&nbsp;" : esc(h)}</th>`).join("")}</tr></thead><tbody>${rows
    .map(([first, ...cells]) => `<tr><th scope="row">${esc(first!)}</th>${cells.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`)
    .join("")}</tbody></table></div>`

const toolBlock = (t: Tool, rank: number) => `<h3>${rank}. ${esc(t.name)}</h3>
        <p><strong>Verdict.</strong> ${esc(t.verdict)}</p>
        <ul>
          <li><strong>Pick it if</strong> ${esc(t.pickIf)}</li>
          <li><strong>Strengths.</strong> ${esc(t.strengths)}</li>
          <li><strong>Trade-offs.</strong> ${esc(t.tradeoffs)}</li>
          <li><strong>Price.</strong> ${esc(t.price)}</li>
        </ul>${t.vs ? `\n        <p>${link(t.vs, `PostJr vs ${t.name}`)}, side by side.</p>` : ""}`

const best = (b: Best): Page => ({
  path: b.path,
  title: b.title,
  description: b.description,
  main: "doc doc-wide",
  crumbs: [["Alternatives", "/alternatives"]],
  card: [b.cardHeadline, b.cardLine],
  faq: b.faq,
  updated: b.updated ?? b.readDate?.[0] ?? READ,
  imageAlt: b.heading,
  body: `<h1>${esc(b.heading)}</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">${esc(b.lede).replace(/^PostJr/, `<a href="/pricing">PostJr</a>`)}</p>
      ${disclosure(b.readDate?.[1] ?? READ_LONG)}
      <section aria-labelledby="picked">
        <h2 id="picked">How we picked</h2>
        <ul>${b.criteria.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
      </section>
      <section aria-labelledby="table">
        <h2 id="table">At a glance, as of ${b.readDate?.[1] ?? READ_LONG}</h2>
        ${grid(b.heading, b.tableHeads, b.tableRows)}
        <p>${esc(b.tableNote)}</p>
      </section>
      <section aria-labelledby="ranked">
        <h2 id="ranked">${esc(b.question)}</h2>
        ${b.tools.map((t, i) => toolBlock(t, i + 1)).join("\n        ")}
      </section>
      <section aria-labelledby="next">
        <h2 id="next">Keep comparing</h2>
        <p>${b.next}</p>
      </section>
      ${cta}
      <section aria-labelledby="sources">
        <h2 id="sources">Sources</h2>
        ${sources(b.sources)}
        <p>We read the other products' pages on ${b.readDate?.[1] ?? READ_LONG}.</p>
      </section>`,
})

const NETWORKS = liveNetworkNames({ linkedin: "LinkedIn profiles", tiktok: "TikTok (as drafts)" })
const POSTJR_WEAK = `PostJr has no free plan. The ${TRIAL_DAYS}-day trial needs a card, and the card is charged on day ${TRIAL_DAYS}. It has no team seats, no comment inbox and no AI post writing. ${NO_FACEBOOK} It sends TikTok posts as drafts you finish in the TikTok app. Instagram, Threads and Pinterest are built but connect only once each network approves PostJr's app.`
const PLAN_LINE = `Starter ${PRICE.starter} a month for ${PLANS.starter.accounts} accounts, Pro ${PRICE.pro} for ${PLANS.pro.accounts}, Agency ${PRICE.agency} for ${PLANS.agency.accounts}. Each costs less billed yearly.`

const S = {
  buffer: ["Buffer pricing and plan table", "https://buffer.com/pricing"],
  bufferMd: ["Buffer pricing in plain text, with its API limits", "https://buffer.com/pricing.md"],
  bufferMcp: ["Buffer MCP page", "https://buffer.com/mcp"],
  bufferApi: ["Buffer developer portal", "https://developers.buffer.com/"],
  postiz: ["Postiz pricing and FAQ", "https://postiz.com/pricing"],
  postBridge: ["Post Bridge pricing and FAQ", "https://www.post-bridge.com/pricing"],
  zernio: ["Zernio pricing", "https://zernio.com/pricing"],
  zernioDocs: ["Zernio API documentation", "https://docs.zernio.com/"],
  ayrshare: ["Ayrshare pricing", "https://www.ayrshare.com/pricing/"],
  publer: ["Publer plans, with its price calculator, read again on 31 December 2026", "https://publer.com/plans"],
  typefully: ["Typefully pricing and plan table", "https://typefully.com/pricing"],
  typefullyMcp: ["Typefully MCP server help article", "https://support.typefully.com/en/articles/13128440-typefully-mcp-server"],
  metricool: ["Metricool pricing", "https://metricool.com/pricing/"],
  metricoolHome: ["Metricool home page and FAQ", "https://metricool.com/"],
  hootsuite: ["Hootsuite plans", "https://www.hootsuite.com/plans"],
  postdaily: ["PostDaily pricing", "https://postdaily.app/pricing"],
  postjrPricing: ["PostJr pricing", "https://postjr.com/pricing"],
  postjrFeatures: ["PostJr features", "https://postjr.com/features"],
  postjrAgents: ["PostJr AI agents page", "https://postjr.com/agents"],
  postjrCode: ["PostJr source code (AGPL-3.0)", "https://github.com/jhomra21/postjr"],
  postjrSelfHost: ["PostJr self-hosting guide", "https://github.com/jhomra21/postjr/blob/main/docs/self-hosting.md"],
  socialpilot: ["SocialPilot plans", "https://www.socialpilot.co/plans"],
  socialpilotMd: ["SocialPilot pricing in plain text", "https://www.socialpilot.co/socialpilot-pricing.md"],
  oneup: ["OneUp pricing", "https://www.oneupapp.io/price"],
  oneupApprovals: ["OneUp help article on post approvals", "https://help.oneupapp.io/en-us/article/post-approvals-can-i-send-posts-for-approval-to-a-client-f50fav/"],
  zoho: ["Zoho Social pricing", "https://www.zoho.com/social/pricing.html"],
  later: ["Later pricing", "https://later.com/pricing/"],
} satisfies Record<string, Source>

const AGENCY_READ = ["2026-12-30", "30 December 2026"] as const

const AGENCY_FAQ: Faq = [
  ["What is the best social media scheduler for a small agency with 30 client accounts?", `For one person running the agency, PostJr or Postiz: both cost ${PRICE.pro} a month for 30 accounts. PostJr adds client review links and checks each post against the network's limits. Postiz adds team logins and more networks. With staff who need their own logins and client approvals, SocialPilot Premium or OneUp Growth is $120 a month for 30 accounts.`],
  ["Can clients approve posts in PostJr?", "Yes. You share a review link, and the client opens it without an account to see the previews, comment, approve or request changes. You can hold a post's scheduled copies until the client approves."],
  ["Can PostJr keep each client's accounts together?", "Yes. An account group holds the accounts you choose, such as one client's, with starting text and per-account variants for new posts."],
  ["Does PostJr have team seats?", "No. PostJr has one workspace owner and no team logins. If colleagues must sign in, pick Postiz, SocialPilot, OneUp, Buffer Team, Publer with extra members, or Metricool Advanced."],
  ["How much do agency schedulers cost for 30 accounts?", `On monthly billing: PostJr ${PRICE.pro}, Postiz $49, SocialPilot $120, OneUp $120, Buffer $135 on Essentials or $195 on Team, Publer $120 on Professional or $210 on Business, and Metricool $210 for up to 50 brands. Read ${AGENCY_READ[1]}, and Publer a day later.`],
]

export const agencyBestPage = (): Page =>
  best({
    readDate: AGENCY_READ,
    updated: "2026-12-31",
    path: "/best/social-media-scheduler-for-agencies",
    title: "Social Media Scheduler for Agencies: 7 Compared by Price (2026)",
    description: `Choosing a social media scheduler for agencies: 7 tools at 30 client accounts, by monthly cost, team logins and client approvals. Read ${AGENCY_READ[1]}.`,
    heading: "Social media scheduler for agencies: 7 tools compared at 30 accounts (2026)",
    lede: `PostJr is a social media scheduler for agencies run by one person. Pro is ${PRICE.pro} a month for ${PLANS.pro.accounts} accounts on ${NETWORKS}, with an account group per client and review links clients approve without signing up. If your staff need their own logins, or your clients need Instagram, Facebook or direct TikTok posts today, pick Postiz at the same ${PRICE.pro}, or SocialPilot or OneUp at $120.`,
    cardHeadline: "Best for agencies",
    question: "Which scheduler fits a small agency with 30 client accounts?",
    cardLine: `7 schedulers priced at 30 accounts. Read ${AGENCY_READ[0]}.`,
    criteria: [
      "The monthly price for 30 accounts, worked out from each pricing page on monthly billing.",
      "Whether clients can approve posts, and whether teammates can sign in.",
      "Whether an API or MCP server is in the plan that holds 30 accounts.",
      "Whether the tool counts accounts, channels or brands, since that changes the price.",
    ],
    tableHeads: ["Tool", "30 accounts a month", "Team logins", "Client approval", "API or MCP"],
    tableRows: [
      ["PostJr", `${PRICE.pro} (Pro, up to ${PLANS.pro.accounts} accounts)`, "No, one workspace owner", "Review links, and a hold until approved", "Both, every plan"],
      ["Postiz", "$49 (Pro, 30 channels)", "Unlimited team members", "Not listed on its pricing page", "Both, every plan"],
      ["SocialPilot", "$120 (Premium, 25 accounts plus 5 at $4)", "6 users, more at $5 each", "Client approval workflows on Premium", "MCP on every paid plan, API on Enterprise only"],
      ["OneUp", "$120 (Growth, 30 accounts), or $84 billed yearly", "8 additional team members", "Post approvals, and a client link to approve or reject", "Both listed"],
      ["Buffer", "$135 on Essentials, $195 on Team", "Unlimited on Team only", "Approval workflows on Team only", "API on every plan"],
      ["Publer", "$120 on Professional, $210 on Business", "Extra members cost more", "Approval workflows with extra members", "API and MCP on Business"],
      ["Metricool", "$210 (Advanced, up to 50 brands), or $159 billed yearly", "Team and client management", "Post approval system", "API and MCP listed"],
    ],
    tableNote: "Monthly billing unless the cell says otherwise. Buffer charges $6 a channel for the first 10, $4 for the next 15 and $3 after that on Essentials, and $12, $4 and $3 on Team. Publer's figures are what its price calculator shows for 30 accounts. Its FAQ says every 10th account is free, and its yearly prices show that. Metricool counts brands, and 30 brands need its 50-brand tier.",
    tools: [
      {
        name: "PostJr",
        verdict: `The same price as Postiz at 30 accounts, with client review links, for an agency run by one person on ${NETWORKS}.`,
        pickIf: "you run the agency alone, your clients post on PostJr's live networks, and you want clients to approve posts from a link.",
        strengths: "An account group keeps one client's accounts together with starting text for new posts. A review link lets a client see the previews, comment, approve or request changes without an account, and you can hold scheduled copies until they approve. The API and MCP server are in every plan.",
        tradeoffs: POSTJR_WEAK,
        price: `Pro is ${PRICE.pro} a month for ${PLANS.pro.accounts} accounts. Agency is ${PRICE.agency} for ${PLANS.agency.accounts}. Each costs less billed yearly.`,
      },
      {
        name: "Postiz",
        vs: "/vs/postiz",
        verdict: "The same price for 30 channels, with unlimited team members and more networks.",
        pickIf: "your staff need their own logins, or your clients need Facebook, Instagram or direct TikTok posts.",
        strengths: "Pro lists 30 channels, unlimited team members and customer groups, and every plan has the API, webhooks, MCP server and command line.",
        tradeoffs: "Its pricing page does not list a client approval step.",
        price: "Pro is $49 a month for 30 channels. Ultimate is $99 for 100.",
      },
      {
        name: "SocialPilot",
        verdict: "Built for agencies, with client approval workflows and white label reports at $120 for 30 accounts.",
        pickIf: "you have a small team and want clients to approve posts inside the tool.",
        strengths: "Premium lists 25 accounts, 6 users, unlimited client seats, client approval workflows and white label reports. Every paid plan has an MCP server.",
        tradeoffs: "Thirty accounts cost $120 a month, more than twice PostJr or Postiz. Users beyond 6 cost $5 each, and API access is on Enterprise only.",
        price: "Premium is $100 a month for 25 accounts, plus $4 for each extra account. Ultimate is $200 for 50 accounts with unlimited users.",
      },
      {
        name: "OneUp",
        verdict: "Post approvals, a link for clients, and API and MCP at $120 for 30 accounts.",
        pickIf: "your staff need their own logins and your clients need Facebook, Instagram or TikTok posts.",
        strengths: "Growth lists 30 accounts, 8 additional team members, post approvals, API and MCP. A client who is not a team member can approve, reject and comment from a shareable calendar link. The networks listed include Facebook, Instagram, TikTok, LinkedIn, YouTube, Pinterest, Threads, X, Bluesky, Discord, Snapchat, WhatsApp and Google Business Profile.",
        tradeoffs: "Thirty accounts cost $120 a month on monthly billing, more than twice PostJr or Postiz. Growth allows at most 8 X accounts, X posts with links need an add-on, and Mastodon is not listed.",
        price: "Growth is $120 a month for 30 accounts on monthly billing, or $84 billed yearly.",
      },
      {
        name: "Buffer",
        vs: "/vs/buffer",
        verdict: "A well known tool priced per channel, with approvals only on Team.",
        pickIf: "you want Buffer's network list and its Team plan's approvals and access levels.",
        strengths: "Team adds unlimited team members, approval workflows and access levels per channel. Every plan has API access.",
        tradeoffs: "Thirty channels cost $135 a month on Essentials, which has 1 user and no approvals, and $195 on Team.",
        price: "Essentials from $6 a channel a month, Team from $12, both cheaper per channel as you add more.",
      },
      {
        name: "Publer",
        vs: "/vs/publer",
        verdict: "Priced per account, with the API and MCP on Business.",
        pickIf: "you want a long network list, including Facebook groups by reminder, and can pay per account.",
        strengths: "An account costs $5 a month on its own and $4 from three accounts up on Professional. Extra members bring collaboration and approval workflows. Business adds analytics, the API and MCP.",
        tradeoffs: "Thirty accounts cost $120 a month on Professional and $210 on Business, before extra members.",
        price: "At 30 accounts, Professional is $120 a month and Business $210, or $86.40 and $151.20 billed yearly.",
      },
      {
        name: "Metricool",
        vs: "/vs/metricool",
        verdict: "Analytics and reporting first, with team, client management and post approval on Advanced.",
        pickIf: "your clients pay for reports as much as for posting.",
        strengths: "Advanced lists team and client management, roles, a post approval system and the Metricool API, and the pricing page lists Metricool MCP.",
        tradeoffs: "It counts brands, and 30 brands need the 50-brand tier at $210 a month, or $159 billed yearly. The X add-on is $10 a month per connected account.",
        price: "Advanced is $67 a month for 15 brands, $107 for 25 and $210 for 50, or $53, $85 and $159 billed yearly.",
      },
    ],
    faq: AGENCY_FAQ,
    sources: [S.postjrPricing, S.postjrFeatures, S.postiz, S.socialpilot, S.socialpilotMd, S.oneup, S.oneupApprovals, S.buffer, S.bufferMd, S.publer, S.metricool],
    next: `See ${link("/pricing", "PostJr pricing")}, then ${link("/vs/postiz", "PostJr vs Postiz")}, ${link("/vs/metricool", "PostJr vs Metricool")}, ${link("/vs/publer", "PostJr vs Publer")} and ${link("/vs/buffer", "PostJr vs Buffer")}. For a few accounts, see ${link("/best/cheap-social-media-scheduler", "the best cheap schedulers")} or ${link("/best/social-media-scheduler-under-30", "the best schedulers under $30")}.`,
  })

const API_FAQ: Faq = [
  ["Which social media scheduler has the cheapest API?", `Buffer's Free plan lists API access for up to 3 channels, with 1,000 requests per channel a month. Zernio gives the first 2 accounts free. PostJr has no free plan, so its API starts at ${PRICE.starter} a month after a ${TRIAL_DAYS}-day trial. Publer keeps its API for the Business plan. Read ${READ_LONG}.`],
  ["Do I need a paid plan to use a scheduler's API?", `Not always. Buffer includes the API on Free. PostJr, Postiz and Post Bridge include it on every paid plan, and Zernio on every account. Publer lists its API only on Business, and Ayrshare starts at $149 a month for one profile. Check each pricing page before you build.`],
  ["Which scheduler's API suits building a product for my own customers?", "Zernio and Ayrshare. Zernio lists a way to give each customer a profile and post on their behalf. Ayrshare bills by social profile, so one customer with many networks counts once. PostJr is built for one workspace owner and has no team seats, so it fits your own accounts."],
  ["Is there a Buffer alternative with an API?", `Yes. Postiz and PostJr both put the API in every plan, from $29 a month, and Post Bridge includes it at $39 for 15 accounts. Buffer charges per channel while PostJr charges by plan, so PostJr costs less from 5 channels on monthly billing. Read ${READ_LONG}.`],
]

export const apiBestPage = (): Page =>
  best({
    path: "/best/social-media-scheduler-api",
    updated: "2026-12-31",
    title: "Best Social Media Schedulers With an API (2026)",
    description: `The best social media schedulers with an API, ranked: PostJr, Buffer, Postiz, Zernio, Post Bridge, Publer and Ayrshare. Prices and limits read ${READ_LONG}.`,
    heading: "Best social media schedulers with an API (2026)",
    lede: `PostJr is the best social media scheduler with an API if you post to X, Bluesky, Mastodon, LinkedIn or YouTube Shorts and want the REST API, an MCP server and webhooks in every plan from ${PRICE.starter} a month. Pick Buffer for an API on a free plan, or Zernio or Ayrshare if you build a product that posts for your own customers.`,
    cardHeadline: "Best schedulers with an API",
    question: "Which social media scheduler with an API should you pick?",
    cardLine: `7 schedulers with an API, ranked. Read ${READ}.`,
    criteria: [
      "Whether the API is in the plan you would pay for, or held back for a higher one.",
      "The monthly price for 5 to 6 accounts, because that is where a solo developer or small business sits.",
      "Whether an MCP server comes with it, so an agent can use the same account.",
      "How many networks the API reaches, and which ones.",
    ],
    tableHeads: ["Tool", "Price to start", "API in", "Networks", "MCP server"],
    tableRows: [
      ["PostJr", `${PRICE.starter} a month for ${PLANS.starter.accounts} accounts`, "Every plan", NETWORKS, "Every plan"],
      ["Buffer", "Free for 3 channels. Essentials from $6 a channel a month", "Every plan, Free included", "Instagram, Facebook, LinkedIn, X, Threads, Bluesky, Mastodon, TikTok, YouTube, Pinterest, Google Business Profile and Substack", "Every plan, Free included"],
      ["Postiz", "$29 a month for 5 channels", "Every plan", "X, LinkedIn, Instagram, Facebook, TikTok, YouTube, Threads, Pinterest, Reddit, Discord, Bluesky, Mastodon and more", "Every plan"],
      ["Zernio", "First 2 accounts free, then $6 each for accounts 3 to 10", "Every account", "68 platforms by its docs", "Yes"],
      ["Post Bridge", "$39 a month for 15 accounts", "Marketer and Operator", "X, Instagram, LinkedIn, Facebook, TikTok, YouTube, Bluesky, Threads, Pinterest and Google Business Profile", "Marketer and Operator"],
      ["Publer", "Free for 3 accounts. Business $10 a month for 1 account, $21 for 3", "Business only", "Facebook, Instagram, TikTok, X, Threads, LinkedIn, Pinterest, Mastodon, Google Business Profile, YouTube, Telegram, Bluesky and WordPress", "Business only"],
      ["Ayrshare", "$149 a month for 1 social profile", "Every plan", "14 or more networks", "Not listed on the page we read"],
    ],
    tableNote: "Prices are monthly billing unless the entry says otherwise. Buffer, Zernio and Publer price by channel or account, so their cost grows as you connect more.",
    tools: [
      {
        name: "PostJr",
        verdict: `A scheduler whose web app, command line and MCP server all call one REST API, so a script can do what you do in the calendar. It fits you if your accounts are on ${NETWORKS}.`,
        pickIf: "you want one flat plan price, a REST API with an OpenAPI description, webhooks and an MCP server in every plan, and posts checked against each network's limits before they are saved.",
        strengths: "The API can check a post against each network's limits without saving it, retry a create without making a second post, wait for a post to publish and report the result, and delete a published post from the network where the network allows it. Its agents page lists a limit of 600 requests a minute and 300 new posts a day per workspace.",
        tradeoffs: POSTJR_WEAK,
        price: PLAN_LINE,
      },
      {
        name: "Buffer",
        vs: "/vs/buffer",
        verdict: "An API and an MCP server on a free plan, and a long list of networks.",
        pickIf: "you connect 3 or fewer channels and want a free API, or you need Facebook, Instagram, Pinterest or direct TikTok posts today.",
        strengths: "Every plan has 5 API keys. The request allowance is 1,000 a channel a month on Free, up to 3,000, then 3,000 a channel on Essentials, up to 30,000, and 10,000 a channel on Team, up to 100,000. MCP access is also free on every plan.",
        tradeoffs: "It charges per channel, so the price climbs with every account. Free is 10 scheduled posts per channel and 1 thread. Approval workflows and extra users need the Team plan.",
        price: "Free for 3 channels. Essentials is $6 a channel a month for the first 10 channels, or $5 billed yearly. Team is $12, or $10 billed yearly. 5 channels on Essentials cost $30 a month.",
      },
      {
        name: "Postiz",
        vs: "/vs/postiz",
        verdict: "The closest match to PostJr on price and agent access, with more networks.",
        pickIf: "you want a long list of networks, or you want to run the software yourself.",
        strengths: "Every plan includes the API, webhooks, an MCP server and a command-line tool. It lists 30 channels on Pro and 100 on Ultimate, and a 7-day trial on every plan. Its FAQ says you can self-host it.",
        tradeoffs: "Standard stops at 5 channels and has no team support. Its pricing page calls self-hosting a secondary option, and says the hosted platform gets the agent features first.",
        price: "Standard $29 a month for 5 channels, Team $39 for 10, Pro $49 for 30, Ultimate $99 for 100.",
      },
      {
        name: "Zernio",
        vs: "/vs/zernio",
        verdict: "An API company first and a scheduler second, priced per connected account with no plans.",
        pickIf: "you write code against the API all day, want SDKs in your language, or give each of your customers a profile.",
        strengths: "Its docs list official SDKs for Node.js, Python, Go, Ruby, Java, PHP, .NET and Rust, an MCP server, a command-line tool, webhooks and a multi-tenant guide. Every feature is on every account.",
        tradeoffs: "The pricing page also sells phone numbers, SMS, WhatsApp and ads, so it is wider than a scheduler. X API usage is passed through at X's rates. Billing is by usage with a card on file.",
        price: "The first 2 accounts are free, accounts 3 to 10 cost $6 each, 11 to 100 cost $3 each and 101 and up cost $1 each. 6 accounts cost $24 a month.",
      },
      {
        name: "Post Bridge",
        vs: "/vs/post-bridge",
        verdict: "A video-first scheduler for one person with many accounts, with the API and MCP on every plan.",
        pickIf: "you post video to Instagram, TikTok and YouTube and connect 7 to 15 accounts.",
        strengths: "Marketer includes 15 accounts, unlimited posts, the API, MCP agent connect and bulk video scheduling. Its trial is 7 days with $0 due today.",
        tradeoffs: "Its FAQ lists no Mastodon, and it describes itself as built for one person, not a team. Analytics are in beta. Team invites need Operator.",
        price: "Marketer $39 a month for 15 accounts. Operator $99 a month for 99 accounts, then $1 for each account after that.",
      },
      {
        name: "Publer",
        vs: "/vs/publer",
        verdict: "Cheap per account, with the API held back for its top self-serve plan.",
        pickIf: "you already need Publer's calendar and analytics and will pay for Business to get the API and MCP.",
        strengths: "A free plan for 3 accounts, 13 networks including Mastodon and Bluesky, and a 14-day trial on Business.",
        tradeoffs: "Professional has no API. Access to the API and MCP is listed on Business, where 6 accounts cost $42 a month. The free plan cannot connect X.",
        price: "Business is $10 a month for 1 account, $21 for 3 and $42 for 6. Professional is $5, $12 and $24. Both cost 20% less billed yearly.",
      },
      {
        name: "Ayrshare",
        verdict: "A social API sold by profile, aimed at software products and agencies.",
        pickIf: "you build a product that posts for your customers, and want one profile to cover every network that customer connects.",
        strengths: "A profile can hold any number of networks. Every plan includes API access and documentation, and unlimited team members start at Launch. Launch has a 28-day free trial.",
        tradeoffs: "The cheapest plan is $149 a month for 1 social profile, far above a creator's budget. Its MCP support is not listed on the pricing page.",
        price: "Premium $149 a month for 1 profile. Launch $299 for up to 10 profiles. Business $599 for 30 profiles.",
      },
    ],
    faq: API_FAQ,
    sources: [S.postjrPricing, S.postjrFeatures, S.postjrAgents, S.buffer, S.bufferMd, S.bufferMcp, S.bufferApi, S.postiz, S.zernio, S.zernioDocs, S.postBridge, S.publer, S.ayrshare],
    next: `Read ${link("/compare/mcp-schedulers", "MCP schedulers compared")} for what an agent can do in each, the ${link("/api", "PostJr API reference")}, or ${link("/vs/buffer", "PostJr vs Buffer")} and ${link("/vs/postiz", "PostJr vs Postiz")}. For Bluesky and Mastodon see ${link("/best/bluesky-mastodon-scheduler", "the best tools for Bluesky and Mastodon")}, and for price see ${link("/best/cheap-social-media-scheduler", "the best cheap schedulers")}.`,
  })

const BSKY_FAQ: Faq = [
  ["Which tools schedule posts to both Bluesky and Mastodon?", "PostJr, Typefully, Buffer, Postiz, Publer and PostDaily all list both networks on their own pages. Post Bridge lists Bluesky but not Mastodon. Hootsuite's plans page does not name Mastodon. Check the network list of any tool before you pay. PostJr also posts to YouTube Shorts, Discord, Telegram and Slack, and sends TikTok drafts."],
  ["What are the post limits on Bluesky and Mastodon?", "Bluesky allows 300 characters, counted as graphemes, and 3,000 bytes. Mastodon allows 500 characters on a default server, and each server can change that. PostJr counts both the way each network does, and reads your Mastodon server's own limit once you connect."],
  ["Is there a free way to schedule Bluesky and Mastodon posts?", "Yes, within limits. Typefully Free has 10 posts a month. Buffer Free has 3 channels with 10 scheduled posts each. Publer Free has 3 accounts with 10 scheduled posts each. PostDaily Free has 1 channel and 5 scheduled posts a month. Hosted PostJr has no free plan, but its code is open source and you can run your own copy on Cloudflare's Workers Free plan."],
  ["Can I self-host a scheduler for Bluesky and Mastodon?", "Yes, with PostJr or Postiz. PostJr is open source under AGPL-3.0 and runs on your own Cloudflare account, on the Workers Free plan. Bluesky and Mastodon need no developer app of your own. X, LinkedIn, YouTube and TikTok do, and X charges for its API. Postiz can be self-hosted too, and it supports more networks."],
  ["What is an alternative to Typefully that also posts to Bluesky and Mastodon?", "Typefully already posts to both, so the question is usually about price or networks. Buffer and Publer have free plans and more networks. Postiz and PostJr start at $29 a month hosted, include an API and MCP in every plan, and can be self-hosted. PostJr also posts to YouTube Shorts, Discord, Telegram and Slack, and sends TikTok drafts."],
]

export const blueskyMastodonBestPage = (): Page =>
  best({
    path: "/best/bluesky-mastodon-scheduler",
    updated: "2026-12-31",
    title: "Best Tools to Schedule Posts to Bluesky and Mastodon (2026)",
    description: `Best tools to schedule posts to Bluesky and Mastodon, ranked: PostJr, Typefully, Buffer, Postiz, Publer, PostDaily. Prices and limits read ${READ_LONG}.`,
    heading: "Best tools to schedule posts to Bluesky and Mastodon (2026)",
    lede: `PostJr is the best tool to schedule posts to Bluesky and Mastodon if you also post to X, LinkedIn or YouTube Shorts: it counts characters the way each network does, reads your Mastodon server's own limits, and costs ${PRICE.starter} a month for ${PLANS.starter.accounts} accounts. It is also open source, so you can self-host it on your own Cloudflare account. Pick Typefully if writing threads is the hard part, or Buffer or Publer for a free hosted plan.`,
    cardHeadline: "Best for Bluesky and Mastodon",
    question: "Which tool should you use to schedule Bluesky and Mastodon posts?",
    cardLine: `6 schedulers that post to both, ranked. Read ${READ}.`,
    criteria: [
      "The tool lists both Bluesky and Mastodon on its own pages.",
      "It checks a post against each network's limit before it goes out, and handles threads.",
      "The monthly price for a developer or creator with 3 to 6 accounts, and whether you can use it free, on a free plan or by hosting it yourself.",
      "Whether an agent can schedule posts through an MCP server.",
    ],
    tableHeads: ["Tool", "Price to start", "Free plan or self-hosting", "Also posts to", "MCP server"],
    tableRows: [
      ["PostJr", `${PRICE.starter} a month for ${PLANS.starter.accounts} accounts`, `No free plan. ${TRIAL_DAYS}-day trial, card required. Open source, so you can self-host it`, "X, LinkedIn profiles, TikTok drafts, YouTube Shorts, Discord, Telegram and Slack", "Every plan"],
      ["Typefully", "Free, then paid plans on its pricing page", "Yes. 10 posts a month, 1 social set", "X, LinkedIn, Threads and Substack", "Listed on Free"],
      ["Buffer", "Free for 3 channels. Essentials from $6 a channel a month", "Yes. 3 channels, 10 scheduled posts each", "Instagram, Facebook, LinkedIn, X, Threads, TikTok, YouTube, Pinterest, Google Business Profile and Substack", "Every plan, Free included"],
      ["Postiz", "$29 a month for 5 channels", "No free plan. 7-day trial. You can self-host it", "X, LinkedIn, Instagram, Facebook, TikTok, YouTube, Threads, Pinterest, Reddit, Discord and more", "Every plan"],
      ["Publer", "Free for 3 accounts. Professional $5 a month for 1 account, $12 for 3", "Yes. 3 accounts, no X, 10 scheduled posts each", "Facebook, Instagram, TikTok, X, Threads, LinkedIn, Pinterest, Google Business Profile, YouTube, Telegram and WordPress", "Business only"],
      ["PostDaily", "Free for 1 channel, then paid plans by channel allowance", "Yes. 1 channel, no X, 5 scheduled posts a month", "Instagram, TikTok, YouTube, Facebook, Threads, Pinterest, X and LinkedIn", "Every plan"],
    ],
    tableNote: "Every tool here lists both Bluesky and Mastodon. The columns show what else you get and what it costs.",
    tools: [
      {
        name: "PostJr",
        verdict: "Built around the limits of the networks it posts to, with a Mastodon connection that works on any server.",
        pickIf: "you post to Bluesky and Mastodon and also to X, LinkedIn, YouTube Shorts or Discord, want each post checked before it is saved, want an agent to schedule for you, or want to self-host on Cloudflare.",
        strengths: `You enter your Mastodon server and sign in on it, and PostJr reads that server's post length, image count and file size limits. Bluesky counts graphemes and bytes, and PostJr tells you which limit a post breaks. Threads work on both networks. It reads likes, replies and reposts on both. The code is open source under AGPL-3.0, and on your own copy both networks connect without a developer app.`,
        tradeoffs: POSTJR_WEAK,
        price: PLAN_LINE,
      },
      {
        name: "Typefully",
        vs: "/vs/typefully",
        verdict: "A writing editor first, with scheduling to six networks including both.",
        pickIf: "writing is the hard part, you want a free plan to start, and you do not need YouTube Shorts, Discord, Telegram or Slack.",
        strengths: "Free has 10 posts a month and 1 social set. Its MCP server creates, edits and schedules drafts and reads your queue across X, LinkedIn, Threads, Bluesky and Mastodon, including threads, and signs in with OAuth.",
        tradeoffs: "The Free plan stops at 10 posts a month, and Creator is capped at 1,000. Its pricing page draws the paid amounts with an animation we could not read, so check it for the price.",
        price: "Free is $0. Creator and Business are paid, with Business priced per social set and billed yearly.",
      },
      {
        name: "Buffer",
        vs: "/vs/buffer",
        verdict: "The broadest network list with a free plan, and threads to Bluesky and Mastodon on paid plans.",
        pickIf: "you connect 3 or fewer channels and want them free, or you also need Facebook, Instagram, Pinterest or direct TikTok posts.",
        strengths: "Free covers 3 channels. Paid plans publish unlimited threads to X, Bluesky, Threads and Mastodon, and every plan has API access and MCP.",
        tradeoffs: "Free allows 10 scheduled posts per channel and 1 thread. It charges per channel, so 6 channels on Essentials cost $36 a month billed monthly.",
        price: "Free for 3 channels. Essentials is $6 a channel a month for the first 10 channels, or $5 billed yearly.",
      },
      {
        name: "Postiz",
        vs: "/vs/postiz",
        verdict: "A hosted scheduler with a long network list, which you can also host yourself.",
        pickIf: "you want many networks beside Bluesky and Mastodon, hosted or on your own server.",
        strengths: "Its FAQ lists Bluesky and Mastodon among its platforms, with scheduled comments and threads, and every plan has a 7-day trial. The API, webhooks, MCP server and command-line tool are in every plan.",
        tradeoffs: "Standard is capped at 5 channels with no team support. Its pricing page says self-hosting is a secondary option.",
        price: "Standard $29 a month for 5 channels, Team $39 for 10, Pro $49 for 30, Ultimate $99 for 100.",
      },
      {
        name: "Publer",
        vs: "/vs/publer",
        verdict: "Low per-account pricing with both networks on a free plan.",
        pickIf: "you want to pay per account, and you do not need the API on a low plan.",
        strengths: "Free covers 3 accounts. Professional adds unlimited scheduling and drafts and scheduled first comments and threads, and has a 7-day trial.",
        tradeoffs: "The free plan cannot connect X. Free keeps only 24 hours of post history. API and MCP access is listed on Business only.",
        price: "Professional is $5 a month for 1 account, $12 for 3 and $24 for 6. Business is $10, $21 and $42. Both cost 20% less billed yearly.",
      },
      {
        name: "PostDaily",
        verdict: "A newer scheduler that lists Bluesky and Mastodon and includes MCP on every plan.",
        pickIf: "you want a free plan with one channel, and an MCP server on every plan.",
        strengths: "Every plan lists posting from any MCP agent, a queue with time slots per channel, threads and scheduled first comments.",
        tradeoffs: "Free covers 1 channel with 5 scheduled posts a month, and no X. Its page showed a launch discount that was due to end on 10 December, so read its pricing page for the current prices.",
        price: "Free for 1 channel. Paid plans cover 3, 10 or 100 channels.",
      },
    ],
    faq: BSKY_FAQ,
    sources: [S.postjrPricing, S.postjrFeatures, S.postjrAgents, S.postjrCode, S.postjrSelfHost, S.typefully, S.typefullyMcp, S.buffer, S.bufferMd, S.postiz, S.publer, S.postdaily, S.postBridge, S.hootsuite],
    next: `PostJr has a page for each network: ${link("/schedule-bluesky-posts", "schedule Bluesky posts")} and ${link("/schedule-mastodon-posts", "schedule Mastodon posts")}. Look up any server with the ${link("/tools/mastodon-server-limits", "Mastodon server limits tool")}. For agents see ${link("/mcp/bluesky", "Bluesky MCP")} and ${link("/mcp/mastodon", "Mastodon MCP")}, and for a head-to-head read ${link("/vs/typefully", "PostJr vs Typefully")}.`,
  })

const CHEAP_FAQ: Faq = [
  ["What is the cheapest social media scheduler with MCP?", `Buffer, Typefully, Metricool and PostDaily list MCP on their free plans, and Zernio includes it with your first 2 accounts free, so they cost $0. PostJr includes it in every plan from ${PRICE.starter} a month. Postiz includes it from $29. Publer lists MCP on Business only, from $10 a month for 1 account.`],
  ["What is the cheapest social media scheduler for 6 accounts?", `Zernio, PostDaily and Publer Professional cost $24 a month for 6 accounts, and Publer is $19.20 billed yearly. PostJr Starter is ${PRICE.starter} flat. Buffer Essentials is $36 monthly or $30 billed yearly. Free plans cover 3 accounts at most. Read ${READ_LONG}, and Publer on 31 December 2026.`],
  ["Is there a free social media scheduler?", "Yes, with limits. Buffer Free covers 3 channels with 10 scheduled posts each. Publer Free covers 3 accounts without X. Typefully Free allows 10 posts a month. Metricool Free covers 1 brand with 20 posts a month. PostJr has no free plan, only a 7-day trial."],
  ["What is cheaper than Hootsuite for scheduling posts?", `Every other tool in the table. Hootsuite Essentials is $69 a month for 5 accounts and 1 user, on annual billing. Five Buffer channels cost $30 monthly, and PostJr Starter is ${PRICE.starter} for ${PLANS.starter.accounts} accounts. Hootsuite adds an inbox from Standard and approvals on Advanced.`],
]

export const cheapBestPage = (): Page =>
  best({
    path: "/best/cheap-social-media-scheduler",
    updated: "2026-12-31",
    title: "Cheapest Social Media Schedulers With MCP (2026)",
    description: `The cheapest social media schedulers with MCP, ranked for 3 to 6 accounts: free plans and the monthly cost at 3 and 6 accounts. Prices read ${READ_LONG}.`,
    heading: "Cheapest social media schedulers with MCP, for a few accounts (2026)",
    lede: `PostJr includes MCP in every plan from ${PRICE.starter} a month for up to ${PLANS.starter.accounts} accounts, but the cheapest social media scheduler with MCP costs $0: Buffer, Metricool, Typefully and PostDaily include MCP on a free plan for 1 to 3 accounts, and Zernio with your first 2 accounts free. At 6 accounts Zernio, PostDaily and Publer cost $24 a month, though Publer has MCP only on its $42 plan, while PostJr's price stays flat as you add accounts, with the API and webhooks included.`,
    cardHeadline: "Best cheap schedulers",
    question: "Which cheap social media scheduler should you pick for a few accounts?",
    cardLine: `Priced at 3 and 6 accounts. Read ${READ}.`,
    criteria: [
      "Monthly cost at 3 accounts and at 6 accounts, worked out from each pricing page.",
      "Whether a free plan exists, and what it limits.",
      "Whether the API or MCP server is in the price, or sold in a higher plan.",
      "How the tool counts what you pay for, as accounts, channels or brands.",
    ],
    tableHeads: ["Tool", "3 accounts a month", "6 accounts a month", "Free plan", "MCP server"],
    tableRows: [
      ["PostJr", `${PRICE.starter}`, `${PRICE.starter}`, "No. 7-day trial, card required", "Every plan"],
      ["Buffer", "$18, or $15 billed yearly", "$36, or $30 billed yearly", "Yes. 3 channels", "Every plan, Free included"],
      ["Publer", "$12, or $9.60 billed yearly", "$24, or $19.20 billed yearly", "Yes. 3 accounts, no X", "Business only"],
      ["PostDaily", "$9", "$24", "Yes. 1 channel, no X", "Every plan"],
      ["Zernio", "$6", "$24", "First 2 accounts free", "Yes"],
      ["Metricool", "Priced by brand, from $25 for up to 5 brands", "Priced by brand, from $25 for up to 5 brands", "Yes. 1 brand, 20 posts a month", "Listed on Free"],
      ["Typefully", "Free, or a paid plan", "Free, or a paid plan", "Yes. 10 posts a month", "Listed on Free"],
      ["Postiz", "$29, for up to 5 channels", "$39, for up to 10 channels", "No. 7-day trial", "Every plan"],
      ["Hootsuite, for reference", "$69, for up to 5 accounts", "$99 per user, for up to 10 accounts", "No. 14-day trial", "MCP connectors on every plan"],
    ],
    tableNote: "Monthly billing unless the cell says billed yearly. Hootsuite lists its prices on annual billing. Publer's prices are for its Professional plan, which has no API.",
    tools: [
      {
        name: "PostJr",
        verdict: "A flat price for up to 6 accounts, with the API and the MCP server included.",
        pickIf: `you have 4 to 6 accounts on ${NETWORKS}, and want a price that does not change as you add an account.`,
        strengths: `Starter is ${PRICE.starter} a month, or $${PLANS.starter.yearlyCents / 100} a year, which is $${(PLANS.starter.yearlyCents / 1200).toFixed(2)} a month. Posts are not capped by the plan. The API, command line, MCP server and webhooks are in every plan.`,
        tradeoffs: `At 3 accounts it costs more than Buffer, Publer or Zernio. ${POSTJR_WEAK}`,
        price: PLAN_LINE,
      },
      {
        name: "PostDaily",
        verdict: "Lists the lowest flat prices here, with MCP on every plan, and a cap on X posts.",
        pickIf: "you want the lowest monthly price and can live with a cap on X posts and no REST API on the pages we read.",
        strengths: "List prices are $9 a month for 3 channels and $24 for 10, with a free plan for 1 channel. Every plan lists posting from any MCP agent, and paid plans list a queue with time slots, threads and scheduled first comments.",
        tradeoffs: "Starter lists about 40 X posts a month and Pro about 170. Free has no X. Its page showed a 50% launch discount due to end on 10 December, so we use its list prices. It lists no REST API or command line.",
        price: "Free for 1 channel. Starter $9, Pro $24 and Agency $59 a month at list price.",
      },
      {
        name: "Buffer",
        vs: "/vs/buffer",
        verdict: "Free for 3 channels, then priced per channel.",
        pickIf: "you connect 3 or fewer channels, or need Facebook, Instagram, Pinterest or direct TikTok posts.",
        strengths: "A free plan for 3 channels with an AI assistant, 30 days of insights and API access. Essentials is $6 a channel a month for the first 10, so 5 channels cost $30.",
        tradeoffs: "Free allows 10 scheduled posts per channel. Per-channel pricing makes 6 channels $36 a month, above PostJr's flat price.",
        price: "Free, then $6 a channel a month, or $5 billed yearly.",
      },
      {
        name: "Publer",
        vs: "/vs/publer",
        verdict: "The lowest per-account price among the established tools, if you can do without the API.",
        pickIf: "you want paid features at $4 an account from 3 accounts, and do not need the API.",
        strengths: "Free covers 3 accounts. Professional adds unlimited scheduling and drafts and has a 7-day trial. Six accounts cost $24 a month, or $19.20 billed yearly.",
        tradeoffs: "The free plan cannot connect X and keeps 24 hours of post history. API and MCP access is on Business, where 6 accounts cost $42 a month.",
        price: "Professional is $5 a month for 1 account, $12 for 3 and $24 for 6, or 20% less billed yearly.",
      },
      {
        name: "Zernio",
        vs: "/vs/zernio",
        verdict: "The lowest paid price at 3 accounts in this list, billed by usage with a card on file.",
        pickIf: "you are comfortable with an API-first tool and want the first 2 accounts free.",
        strengths: "Accounts 1 and 2 are free with no card, then $6 for accounts 3 to 10 and $3 for 11 to 100. It also includes comments, reviews and direct messages and an MCP server.",
        tradeoffs: "It is a developer platform, with phone numbers, SMS and ads on the same pricing page. X API usage is passed through at X's rates. Billing is usage-based.",
        price: "$6 a month at 3 accounts, $24 at 6 and $48 at 10.",
      },
      {
        name: "Metricool",
        vs: "/vs/metricool",
        verdict: "Priced by brand, not by account, with a free plan that includes MCP.",
        pickIf: "your accounts are one business on different networks, and you want analytics more than scheduling.",
        strengths: "A brand holds one profile for each network, so one brand can hold 6 accounts on 6 networks. Free covers 1 brand with 20 posts a month and 30 days of analytics. Starter is up to 5 brands for $25 a month, or $20 billed yearly.",
        tradeoffs: "Free leaves out LinkedIn and X. A second account on the same network needs a second brand. The API is on Advanced, from $67 a month.",
        price: "Free. Starter from $25 a month for up to 5 brands. Advanced from $67 for 15 brands.",
      },
      {
        name: "Typefully",
        vs: "/vs/typefully",
        verdict: "A free plan for writing and scheduling threads, with the API and MCP listed on it.",
        pickIf: "you post a few times a week to X, Bluesky, LinkedIn, Threads, Mastodon or Substack and want to pay nothing.",
        strengths: "Free allows 10 posts a month and 1 social set, and lists scheduling, the API and MCP. Creator allows 1,000 posts a month.",
        tradeoffs: "Ten posts a month ends quickly. Its pricing page draws the paid amounts with an animation we could not read, so we cannot give a paid price.",
        price: "Free is $0. Creator and Business are paid plans on its pricing page.",
      },
      {
        name: "Postiz",
        vs: "/vs/postiz",
        verdict: "The same entry price as PostJr, with fewer accounts at the bottom and many more networks.",
        pickIf: "you need networks PostJr does not have, such as Facebook, or want to self-host.",
        strengths: "Standard is $29 a month for 5 channels with unlimited posts, and the API, MCP server and webhooks are in every plan. Team is $39 for 10 channels.",
        tradeoffs: "The 6th channel moves you to a $39 plan. Standard has no team support, and there is no free plan, only a 7-day trial.",
        price: "Standard $29 a month for 5 channels, Team $39 for 10, Pro $49 for 30.",
      },
    ],
    faq: CHEAP_FAQ,
    sources: [S.postjrPricing, S.buffer, S.bufferMd, S.bufferMcp, S.publer, S.zernio, S.metricool, S.metricoolHome, S.typefully, S.postiz, S.postdaily, S.hootsuite],
    next: `Read ${link("/pricing", "PostJr's pricing")}, then ${link("/vs/hootsuite", "PostJr vs Hootsuite")}, ${link("/vs/publer", "PostJr vs Publer")} and ${link("/vs/buffer", "PostJr vs Buffer")}. For an API see ${link("/best/social-media-scheduler-api", "the best schedulers with an API")}, and for Bluesky and Mastodon see ${link("/best/bluesky-mastodon-scheduler", "the best tools for both")}. For six accounts under $30, see ${link("/best/social-media-scheduler-under-30", "the best schedulers under $30")}.`,
  })

const UNDER30_READ = ["2026-12-22", "22 December 2026"] as const

const UNDER30_FAQ: Faq = [
  ["What is the best social media scheduler under $30 a month for 6 accounts?", `PostJr is a fit if you want a flat price for six accounts, with the API and MCP server in every plan. It is not the cheapest: Zoho Social is $15 for one brand, and PostDaily, Zernio and Publer are $24 for six accounts. Read ${UNDER30_READ[1]}, and Publer on 31 December 2026.`],
  ["Which scheduler is cheapest for 6 accounts?", "Zoho Social is $15 if the six accounts are one brand with one account per network; otherwise PostDaily, Zernio or Publer costs $24."],
  ["Can I manage 6 accounts on the same network for under $30?", "PostJr, PostDaily, Zernio and Publer count accounts, so six on one network fit under $30. Zoho Social and Later allow one account per network, while Metricool allows one per brand and up to five brands, so it allows five on one network."],
  ["Is Buffer or Publer under $30 for 6 accounts?", "Publer is: six accounts cost $24 a month on Professional, or $19.20 billed yearly. Buffer is not: six channels cost $36 a month, or $30 billed yearly."],
]

export const under30BestPage = (): Page =>
  best({
    readDate: UNDER30_READ,
    updated: "2026-12-31",
    path: "/best/social-media-scheduler-under-30",
    title: "Best Social Media Schedulers Under $30 for 6 Accounts (2026)",
    description: "Social media schedulers under $30 a month for 6 accounts, ranked, with what 6 accounts cost on monthly billing. Prices read 22 December 2026.",
    heading: "Best social media schedulers under $30 a month for 6 accounts (2026)",
    lede: `PostJr is a social media scheduler under $30 a month for 6 accounts: Starter is ${PRICE.starter} flat for up to ${PLANS.starter.accounts} accounts on ${NETWORKS}, with the API and MCP server included. Zoho Social is $15 for one brand, and PostDaily, Zernio and Publer are $24, so pick one of those if price decides it. If you need Instagram or Facebook today, pick Zoho Social, PostDaily, Publer, Metricool or Later, since PostJr does not post to them yet. PostJr sends TikTok posts as drafts you finish in the TikTok app.`,
    cardHeadline: "Best under $30",
    cardLine: "6 accounts, priced on monthly billing. Read 2026-12-22.",
    question: "Which scheduler under $30 a month fits 6 accounts?",
    criteria: [
      "Monthly-billing price for 6 accounts worked out from each pricing page.",
      "Whether 6 accounts can include two on the same network, since some tools count brands.",
      "Which networks the price covers and whether X costs extra.",
      "Whether the plan limits posts.",
    ],
    tableHeads: ["Tool", "6 accounts, billed monthly", "Billed yearly, per month", "What the price counts", "Worth knowing"],
    tableRows: [
      ["PostJr", `${PRICE.starter}`, `$${(PLANS.starter.yearlyCents / 1200).toFixed(2)}`, `Up to ${PLANS.starter.accounts} accounts, any mix`, "No monthly post limit set by the plan; API and MCP in every plan"],
      ["PostDaily", "$24", "$19", "10 channels, 3 workspaces and 3 seats", "MCP on every plan; X is capped at about 170 posts a month on Pro"],
      ["Zernio", "$24", "No yearly price shown", "Accounts 3 to 10 cost $6 each", "Unlimited posts and full API; X API usage is extra at X rates"],
      ["Zoho Social", "$15", "$10", "1 brand, 1 team member and 14 channels, one of each network", "Two accounts on the same network do not fit; bulk scheduling starts at $40 monthly"],
      ["Metricool", "$25", "$20", "Up to 5 brands, one profile per network per brand", "X costs another $10 monthly per connected account; API starts at $67"],
      ["Later", "$25", "$18.75", "1 social set, 8 profiles, one per listed network", "30 scheduled posts per profile monthly; no X, Bluesky or Mastodon"],
      ["Publer", "$24", "$19.20", "Accounts, at $4 each once you have 3 or more", "API and MCP only on Business, $42 for 6 accounts"],
      ["SocialPilot", "$30", "$25.50", "7 accounts and 1 user", "Monthly price is exactly $30"],
      ["Buffer", "$36", "$30", "$6 per channel monthly, or $5 yearly", "Free covers 3 channels"],
    ],
    tableNote: "Publer's price was read on 31 December 2026. SocialPilot costs exactly $30 billed monthly and drops under $30 only when billed yearly. Buffer reaches $30 only when billed yearly.",
    tools: [
      {
        name: "PostJr",
        verdict: `A flat monthly price for up to ${PLANS.starter.accounts} accounts, with the API and MCP server included.`,
        pickIf: `you want six accounts in any mix on ${NETWORKS} at one flat price, with no extra charge for X.`,
        strengths: `Starter is ${PRICE.starter} a month, or $${PLANS.starter.yearlyCents / 100} a year, which is $${(PLANS.starter.yearlyCents / 1200).toFixed(2)} a month. Any mix of accounts is allowed, including several on one network. The plan sets no monthly post limit, though each account has a daily limit. The API, command line, MCP server and webhooks are in every plan.`,
        tradeoffs: `${POSTJR_WEAK} A seventh account means Pro at ${PRICE.pro}.`,
        price: `Starter is ${PRICE.starter} monthly for up to ${PLANS.starter.accounts} accounts. Yearly billing is $${PLANS.starter.yearlyCents / 100} a year.`,
      },
      {
        name: "PostDaily",
        verdict: "A low flat price for 10 channels, with MCP on every plan.",
        pickIf: "you want the $24 list price and do not need more than about 170 X posts a month.",
        strengths: "Pro costs $24 a month billed monthly, or $228 a year. It includes 10 channels, 3 workspaces and 3 seats. It lists Bluesky, Mastodon, X, LinkedIn, Instagram, Facebook, TikTok, Threads, YouTube and Pinterest. MCP is on every plan.",
        tradeoffs: "X is capped at about 170 posts a month on Pro, and a post with a link counts as about four. Its pricing page lists no REST API. A 30% launch offer is shown until 14 January, but these prices use list rates.",
        price: "Pro is $24 monthly or $228 yearly, which is $19 a month.",
      },
      {
        name: "Zernio",
        vs: "/vs/zernio",
        verdict: "Usage billing makes six accounts cost $24, with every feature and unlimited posts.",
        pickIf: "you are comfortable with a developer-focused tool and X API usage billed at X rates.",
        strengths: "The first two accounts are free, then accounts 3 to 10 cost $6 each. Every feature is available on every account, with unlimited posts and a full API.",
        tradeoffs: "X API usage is passed through at X's rates and paid from a prepaid balance. Its FAQ says it is built for developers and teams with technical resources.",
        price: "Six accounts cost $24 monthly by usage. No yearly price is shown.",
      },
      {
        name: "Publer",
        vs: "/vs/publer",
        verdict: "Priced per account at $24 for six, with a long network list and no API at that price.",
        pickIf: "you need Instagram, Facebook or direct TikTok posts and do not need an API or MCP server.",
        strengths: "Professional is $24 a month for six accounts, or $19.20 billed yearly, with unlimited scheduling and drafts, first comments and threads. Its list includes Facebook, Instagram, TikTok, X, Threads, LinkedIn, Pinterest, Mastodon, Bluesky, YouTube and Telegram.",
        tradeoffs: "The API and MCP server are on Business, which is $42 a month for six accounts. The price goes up with each account you add.",
        price: "Professional is $24 monthly or $19.20 a month billed yearly for six accounts.",
      },
      {
        name: "Zoho Social",
        verdict: "The lowest listed price if all six accounts are one brand with one account on each network.",
        pickIf: "you want to pay $15 monthly for one account on each of six different networks.",
        strengths: "Standard is $15 billed monthly or $10 a month billed yearly for one brand, one team member and 14 channels. It lists one each of Facebook Page, X, Instagram Business, LinkedIn profile, LinkedIn company page, Google Business Profile, YouTube, Pinterest, TikTok, Mastodon, Threads, Bluesky, Snapchat and Arattai.",
        tradeoffs: "It does not fit two accounts on the same network. Bulk scheduling and repeat posting start on Professional at $40 billed monthly.",
        price: "Standard is $15 monthly or $10 a month billed yearly.",
      },
      {
        name: "Metricool",
        vs: "/vs/metricool",
        verdict: "A five-brand plan with Instagram, Facebook and TikTok, but X adds to the bill.",
        pickIf: "your accounts fit within five brands and you need its included networks, including LinkedIn.",
        strengths: "Starter is $25 monthly or $20 a month billed yearly, for up to five brands. A brand holds one profile for each network. LinkedIn is included from Starter.",
        tradeoffs: "X needs an add-on at $10 a month per connected account, so one X account brings the monthly bill to $35. API access starts on Advanced, from $67.",
        price: "Starter is $25 monthly or $20 a month billed yearly for up to five brands.",
      },
      {
        name: "Later",
        verdict: "A $25 plan for eight listed profiles, with a 30-post monthly limit per profile.",
        pickIf: "your accounts fit its social set and you do not need X, Bluesky or Mastodon.",
        strengths: "Starter is $25 monthly or $18.75 a month billed yearly. It includes one social set, eight profiles and one user, with one each of Instagram, Facebook, Threads, Pinterest, TikTok, LinkedIn, YouTube and Snapchat.",
        tradeoffs: "It allows 30 scheduled posts per profile a month. X, Bluesky and Mastodon are not in its list.",
        price: "Starter is $25 monthly or $18.75 a month billed yearly.",
      },
    ],
    faq: UNDER30_FAQ,
    sources: [S.postjrPricing, S.postjrFeatures, S.postdaily, S.zernio, S.zoho, S.metricool, S.later, S.publer, S.socialpilot, S.buffer, S.bufferMd],
    next: `Read ${link("/pricing", "PostJr pricing")}, then ${link("/best/cheap-social-media-scheduler", "cheap schedulers")} or compare ${link("/vs/publer", "PostJr vs Publer")}, ${link("/vs/metricool", "PostJr vs Metricool")}, ${link("/vs/buffer", "PostJr vs Buffer")} and ${link("/vs/zernio", "PostJr vs Zernio")}.`,
  })
