import { API_CELL, APPROVAL_CELL, MCP_CELL, NETWORKS_CELL, NO_FREE_PLAN_CELL, NUMBERS_CELL, page, TEAM_CELL, THREADS_CELL, link, type Row, type Source } from "./compare-pages.ts"
import { CHECKED_LONG, type Faq } from "./page.ts"
import { PLAN_PRICES, PRICE } from "./plans.ts"
import { PLANS, TRIAL_DAYS } from "@postjr/domain/billing"

/** The five comparison pages written from each product's own pages, read on CHECKED_LONG. A fact that could not be read there is left out. */

const TRIAL_CELL = `${TRIAL_DAYS} days, card required, charged on day ${TRIAL_DAYS}`
const NO_LIMIT_CELL = "No limit set by the plan"

const TYPEFULLY_SOURCES: ReadonlyArray<Source> = [
  ["Typefully pricing and plan table", "https://typefully.com/pricing"],
  ["Typefully MCP server help article", "https://support.typefully.com/en/articles/13128440-typefully-mcp-server"],
]

const TYPEFULLY_ROWS: ReadonlyArray<Row> = [
  ["Price", PLAN_PRICES, "Free is $0. Creator is billed yearly only. Business is billed yearly, per social set. The page draws its amounts with an animation we could not read, so see its pricing page for them"],
  ["Free plan", NO_FREE_PLAN_CELL, "Yes. 10 posts a month, 1 social set, 1 user"],
  ["Networks", NETWORKS_CELL, "X, Bluesky, LinkedIn, Threads, Mastodon and Substack"],
  ["Posts per month", NO_LIMIT_CELL, "10 on Free, 1,000 on Creator, 1,500 a social set on Business"],
  ["Threads of posts", THREADS_CELL, "Thread tools listed: auto-numbering and a thread finisher quote"],
  ["AI writing", "None. PostJr drafts nothing for you", "AI writing features from Creator, with a writing assistant"],
  ["Analytics", NUMBERS_CELL, "X analytics from Creator"],
  ["Team and approval", `${TEAM_CELL}. ${APPROVAL_CELL}`, "Business adds collaborative writing, comments, roles and permissions, and unlimited users, up to 50 social sets"],
  ["API", API_CELL, "Listed on the Free plan"],
  ["MCP server for AI agents", MCP_CELL, "Yes, listed on the Free plan. OAuth sign-in. It creates, edits and schedules drafts and reads your queue on X, LinkedIn, Threads, Bluesky and Mastodon"],
]

const TYPEFULLY_FAQ: Faq = [
  ["Is there a Typefully alternative that posts to Bluesky and Mastodon?", "Typefully already posts to both, so a switch is about price or other networks. PostJr schedules posts and threads to Bluesky and Mastodon, checks each Mastodon post against your own server's limits, and also posts to X, LinkedIn profiles, TikTok (as drafts), YouTube Shorts, Discord, Telegram and Slack. Buffer and Publer list both networks and have free plans."],
  ["Is Typefully better than PostJr for X threads?", "Typefully is built around writing. Its pricing page lists a writing editor, auto-numbering, a thread finisher, X analytics and AI writing from Creator. PostJr schedules threads to X, Bluesky, Mastodon, Discord and Slack and checks each one against the network's limits before it is saved. If writing the thread is the hard part, pick Typefully. If scheduling to several networks or from an agent is, pick PostJr."],
  ["Does Typefully have a free plan?", `Yes. Free has 10 posts a month, 1 social set and 1 user, and lists scheduling, the API and MCP. PostJr has no free plan. It has a ${TRIAL_DAYS}-day trial with a card required.`],
  ["Does Typefully have an MCP server?", "Yes. Its help article says it signs you in with OAuth, and the server address is the same for everyone. PostJr has an MCP server too, on every plan."],
]

const HOOTSUITE_SOURCES: ReadonlyArray<Source> = [
  ["Hootsuite plans and feature table", "https://www.hootsuite.com/plans"],
  ["Hootsuite social network integrations", "https://www.hootsuite.com/platform/integrations"],
]

const HOOTSUITE_ROWS: ReadonlyArray<Row> = [
  ["Price", PLAN_PRICES, "Essentials $69 a month for 5 accounts and 1 user. Standard $99 per user for 10 accounts. Professional $199 per user for unlimited accounts. Advanced $399 per user. Enterprise is custom. Its prices are based on annual billing"],
  ["Free plan or trial", `No free plan. ${TRIAL_DAYS}-day trial, card required`, "No free plan on its plans page. 14-day free trial"],
  ["Networks", NETWORKS_CELL, "Facebook, Instagram, X, LinkedIn, TikTok, YouTube, Threads, WhatsApp and Pinterest on its support list. Its integrations page also lists Bluesky"],
  ["Posts per month", NO_LIMIT_CELL, "Unlimited scheduled posts on every plan"],
  ["Team members", TEAM_CELL, "1 seat on Essentials. From Standard you buy as many seats as you need"],
  ["Approval", APPROVAL_CELL, "Approval workflows on Advanced only"],
  ["Comment and message inbox", "No", "Yes, from Standard"],
  ["Analytics", NUMBERS_CELL, "Core reports on Essentials. Custom reports from Professional"],
  ["AI", "None. PostJr drafts nothing for you", "Wisdom, its AI assistant, with 100 AI credits a month on every plan except Enterprise"],
  ["MCP server for AI agents", MCP_CELL, "MCP connectors for ChatGPT, Claude, Gemini and Copilot on every plan"],
]

const HOOTSUITE_FAQ: Faq = [
  ["Is PostJr cheaper than Hootsuite?", `For one person, yes. Hootsuite Essentials is $69 a month for 5 accounts and 1 user, on annual billing. PostJr Starter is ${PRICE.starter} a month for ${PLANS.starter.accounts} accounts, or $${PLANS.starter.yearlyCents / 100} a year. Hootsuite's plans page gives no monthly price. At the top, Hootsuite Professional is $199 per user a month for unlimited accounts, and PostJr Agency is ${PRICE.agency} for ${PLANS.agency.accounts}.`],
  ["Does Hootsuite have an MCP server?", "Its plans page lists Hootsuite MCP connectors for ChatGPT, Claude, Gemini and Copilot on every plan. It does not list what an agent can do with them, so we do not compare tools."],
  ["Which networks does Hootsuite support?", "Its integrations page names Facebook, Instagram, X, LinkedIn, TikTok, YouTube, Threads, WhatsApp and Pinterest, and lists Bluesky. Mastodon, Discord, Telegram and Slack are not on the pages we read."],
]

const PUBLER_SOURCES: ReadonlyArray<Source> = [["Publer plans, feature table and price calculator, prices read again on 31 December 2026", "https://publer.com/plans"]]

const PUBLER_ROWS: ReadonlyArray<Row> = [
  ["Price", PLAN_PRICES, "By number of accounts. Professional is $5 a month for 1, $12 for 3, $24 for 6 and $40 for 10. Business is $10, $21, $42 and $70. Billed yearly both cost 20% less, and every 10th account is free"],
  ["Free plan", NO_FREE_PLAN_CELL, "Yes. 3 social accounts, none on X, 10 scheduled posts per account, 24-hour post history"],
  ["Trial", TRIAL_CELL, "7 days on Professional, 14 days on Business"],
  ["Networks", NETWORKS_CELL, "Facebook, Instagram, TikTok, X, Threads, LinkedIn, Pinterest, Mastodon, Google Business Profile, YouTube, Telegram, Bluesky and WordPress. X needs a paid plan"],
  ["Posts per month", NO_LIMIT_CELL, "Unlimited scheduling and drafts from Professional"],
  ["Team members", TEAM_CELL, "Extra members can be added to a paid plan, with collaboration and approval workflows. The plans page gives no price for them"],
  ["Analytics", NUMBERS_CELL, "Analytics insights and reports on Business, with best times to post and competitor analysis"],
  ["API and MCP", "REST API and MCP server on every plan", "Business only"],
]

const PUBLER_FAQ: Faq = [
  ["Is Publer cheaper than PostJr?", `For a few accounts without an API, yes. Billed monthly, 6 accounts on Publer Professional cost $24 against PostJr Starter's ${PRICE.starter}. With the API and MCP, which Publer has on Business, PostJr is cheaper from 5 accounts: Business is $28 for 4, $35 for 5 and $42 for 6. Billed yearly, 6 accounts on Business are $33.60 a month, and PostJr Starter is $${PLANS.starter.yearlyCents / 100} a year, which is $${(PLANS.starter.yearlyCents / 1200).toFixed(2)} a month.`],
  ["Does Publer have a free plan?", "Yes. It covers 3 social accounts, not X, with 10 scheduled posts per account. PostJr has no free plan."],
  ["Does Publer have an API and MCP server?", "Its plans page lists access to the Publer API and MCP on Business, and not on Free or Professional. PostJr has both on every plan."],
]

const METRICOOL_SOURCES: ReadonlyArray<Source> = [
  ["Metricool pricing", "https://metricool.com/pricing/"],
  ["Metricool home page and FAQ", "https://metricool.com/"],
]

const METRICOOL_ROWS: ReadonlyArray<Row> = [
  ["Price", PLAN_PRICES, "Starter from $20 a month for up to 5 brands, and $36 for 10. Advanced from $53 for 15 brands, $85 for 25 and $159 for 50. Billed yearly. Billed monthly they are $25, $45, $67, $107 and $210"],
  ["Free plan", NO_FREE_PLAN_CELL, "Yes, for 1 brand. 20 posts a month, 30 days of analytics, an AI assistant and Metricool's MCP. LinkedIn and X are not on Free"],
  ["What a plan counts", "Connected accounts", "Brands. A brand holds one profile for each network"],
  ["Networks", NETWORKS_CELL, "The pages we read do not list the networks. Free covers every network except LinkedIn and X. Starter adds LinkedIn and an X add-on"],
  ["Posts per month", NO_LIMIT_CELL, "20 on Free. Starter lists unlimited publishing, subject to its fair use policy"],
  ["Team and approval", `${TEAM_CELL}. ${APPROVAL_CELL}`, "Team and client management, roles and a post approval system on Advanced"],
  ["Analytics", NUMBERS_CELL, "Yes. 30 days of history on Free, unlimited history from Starter"],
  ["API", API_CELL, "Metricool API on Advanced, listed with Zapier and Make"],
  ["MCP server for AI agents", MCP_CELL, "Metricool MCP, listed on the Free plan. Its pricing page does not list what an agent can do"],
]

const METRICOOL_FAQ: Faq = [
  ["Is Metricool free?", "Yes, for 1 brand. The free plan allows 20 posts a month and 30 days of analytics, and lists an AI assistant and Metricool's MCP. LinkedIn and X are not included. PostJr has no free plan."],
  ["How does Metricool charge?", "By the number of brands. Starter covers up to 5 brands from $20 a month billed yearly, and Advanced covers up to 15 from $53. PostJr charges by plan, for a set number of accounts."],
  ["Which is better for analytics?", "Metricool. It lists analytics on every plan, with unlimited history from Starter and reports on higher plans. PostJr reads post numbers and follower counts on X, Bluesky, Mastodon and YouTube only."],
]

const ZERNIO_SOURCES: ReadonlyArray<Source> = [
  ["Zernio pricing", "https://zernio.com/pricing"],
  ["Zernio documentation", "https://docs.zernio.com/"],
  ["Zernio about page, which says it was called Late", "https://zernio.com/about"],
  ["Zernio home page", "https://zernio.com/"],
]

const ZERNIO_ROWS: ReadonlyArray<Row> = [
  ["Price", PLAN_PRICES, "Per connected account a month, in tiers. The first 2 are free, accounts 3 to 10 cost $6 each, 11 to 100 cost $3 each and 101 and up cost $1 each"],
  ["Cost at 6, 30 and 100 accounts", `Starter ${PRICE.starter}, Pro ${PRICE.pro}, Agency ${PRICE.agency}`, "$24, $108 and $318, worked out from its tiers"],
  ["Free plan", NO_FREE_PLAN_CELL, "Yes. The first 2 accounts are free, no card required"],
  ["Networks", NETWORKS_CELL, "16 for posting, by its docs. Its home page shows X, LinkedIn, Instagram, TikTok, Facebook, YouTube, Bluesky, Discord, Telegram and Slack"],
  ["Posts per month", NO_LIMIT_CELL, "Unlimited, with threads, first comment, queue and calendar listed"],
  ["Plans and seats", "Three plans by account count. One owner per workspace", "No plans and no seats. Every feature is on every account"],
  ["Comment and message inbox", "No", "Comments, reviews and direct messages are included"],
  ["Analytics", NUMBERS_CELL, "Impressions, reach, engagement and follower tracking. X reads are billed at cost"],
  ["API", API_CELL, "Full REST API on every account, with 8 SDKs and webhooks"],
  ["MCP server for AI agents", MCP_CELL, "A hosted MCP server for Claude, ChatGPT, Codex, Cursor and other MCP clients"],
  ["Beyond social posts", "No. PostJr schedules social posts", "Blogs, ads, phone numbers, SMS and WhatsApp, with some billed by use"],
]

const ZERNIO_FAQ: Faq = [
  ["Is Zernio the same as Late?", "Yes. Zernio's about page says it was previously called Late, at getlate.dev."],
  ["How much does Zernio cost for 6, 30 or 100 accounts?", `By its tiers, $24, $108 and $318 a month, with the first 2 accounts free. PostJr Starter is ${PRICE.starter} for ${PLANS.starter.accounts} accounts, Pro ${PRICE.pro} for ${PLANS.pro.accounts} and Agency ${PRICE.agency} for ${PLANS.agency.accounts}. Zernio also bills some features by use, such as messages and ads, and passes X's API costs through.`],
  ["Is PostJr an API like Zernio?", "PostJr has a REST API with an OpenAPI description, a command-line tool and an MCP server, all on every plan. It is a scheduler for your own accounts, up to 100 on Agency. Zernio is an API you build a product on."],
]

export const typefullyPage = () =>
  page({
    path: "/vs/typefully",
    other: "Typefully",
    title: "Typefully Alternative for Bluesky and Mastodon (2026)",
    description: `Both post to Bluesky and Mastodon. Typefully has a free plan. PostJr checks your server's limits and adds YouTube Shorts and Discord. Checked ${CHECKED_LONG}.`,
    heading: "A Typefully alternative for Bluesky and Mastodon: PostJr vs Typefully",
    lede: "Typefully already posts to Bluesky and Mastodon, and so does PostJr. Pick Typefully if you mostly write X threads and want a writing editor, AI help, X analytics and a free plan. Pick PostJr if you also post to YouTube Shorts, Discord, Telegram or Slack, want each post checked against your Mastodon server's own limits before it is saved, or have an agent do the scheduling.",
    rows: TYPEFULLY_ROWS,
    verdict: [
      "writing is the hard part. It has a writing editor, AI writing from Creator, X analytics, a free plan, and it also posts to Threads and Substack.",
      `you post to Discord, Telegram, Slack or YouTube Shorts as well, want a flat price for ${PLANS.starter.accounts} accounts at ${PRICE.starter} a month, or want a review link for a client. Read the ${link("/guides/schedule-x-thread", "guide to scheduling an X thread")} or the ${link("/best/bluesky-mastodon-scheduler", "tools ranked for Bluesky and Mastodon")}.`,
    ],
    sources: TYPEFULLY_SOURCES,
    faq: TYPEFULLY_FAQ,
  })

export const hootsuitePage = () =>
  page({
    path: "/vs/hootsuite",
    other: "Hootsuite",
    title: "Hootsuite Alternative: PostJr vs Hootsuite on Price (2026)",
    description: `Cheaper than Hootsuite? PostJr is ${PRICE.starter} a month for ${PLANS.starter.accounts} accounts, Hootsuite is $69 for 5. Hootsuite adds an inbox and approvals. Checked ${CHECKED_LONG}.`,
    heading: "A Hootsuite alternative that costs less: PostJr vs Hootsuite",
    lede: `Pick PostJr if you run your own accounts and want to pay ${PRICE.starter} a month for ${PLANS.starter.accounts} of them: Hootsuite Essentials is $69 a month for 5 accounts and 1 user, billed yearly. Pick Hootsuite if you need a shared inbox, team seats, approvals, or Facebook, Instagram, Pinterest, WhatsApp or direct TikTok posts today.`,
    rows: HOOTSUITE_ROWS,
    verdict: [
      "you work in a team. It has an inbox from Standard, approvals on Advanced, more seats, and Facebook, Instagram, Pinterest, WhatsApp and direct TikTok posts today.",
      "you are one person or a small shop, post to X, Bluesky, Mastodon, LinkedIn, TikTok (as drafts), YouTube Shorts, Discord, Telegram or Slack, and want a flat price with the API and MCP in every plan. PostJr has no inbox and no team seats.",
    ],
    sources: HOOTSUITE_SOURCES,
    faq: HOOTSUITE_FAQ,
  })

export const publerPage = () =>
  page({
    path: "/vs/publer",
    updated: "2026-12-31",
    other: "Publer",
    title: "Publer Alternative: PostJr vs Publer on Price and API (2026)",
    description: `Publer is cheaper for a few accounts and has a free plan. PostJr is flat at ${PRICE.starter} for ${PLANS.starter.accounts} accounts with the API and MCP on every plan. Checked ${CHECKED_LONG}.`,
    heading: "A Publer alternative with an API: PostJr vs Publer",
    lede: `Pick Publer if you want a free plan, or the lower price and no API: Professional is $24 a month for 6 accounts. Pick PostJr if you want the API and MCP: it has both at a flat ${PRICE.starter} for ${PLANS.starter.accounts} accounts, and Publer has them only on Business, at $42 for 6.`,
    rows: PUBLER_ROWS,
    verdict: [
      "you want a free plan, a per-account price for a few accounts, or Facebook, Instagram, Pinterest and direct TikTok posts today. It also lists Telegram, Google Business Profile and WordPress.",
      "you want the API and MCP in every plan, a price set by plan and not by account, and every post checked against each network's limits before it is saved. PostJr has no free plan.",
    ],
    sources: PUBLER_SOURCES,
    faq: PUBLER_FAQ,
  })

export const metricoolPage = () =>
  page({
    path: "/vs/metricool",
    other: "Metricool",
    title: "Metricool Alternative: PostJr vs Metricool (2026)",
    description: `Metricool has a free plan and deeper analytics. PostJr is a flat ${PRICE.starter} a month with the API and MCP on every plan. Prices and sources, checked ${CHECKED_LONG}.`,
    heading: "A Metricool alternative: PostJr vs Metricool",
    lede: "Pick Metricool if you want a free plan, analytics with unlimited history, reports, or to manage many brands. Pick PostJr if you want a flat price by account count, the API and MCP on every plan, and every post checked against each network's limits before it is saved.",
    rows: METRICOOL_ROWS,
    verdict: [
      "analytics and reporting matter most, you want a free plan to start, or you manage many brands and clients. Its Advanced plan adds team roles and post approval.",
      `you want a price set by plan, ${PLANS.starter.accounts} accounts for ${PRICE.starter} a month, the API on every plan, and posts to Discord, Telegram or Slack. PostJr reads post numbers on X, Bluesky, Mastodon and YouTube only.`,
    ],
    sources: METRICOOL_SOURCES,
    faq: METRICOOL_FAQ,
  })

export const zernioPage = () =>
  page({
    path: "/vs/zernio",
    other: "Zernio",
    title: "Zernio (Late) Alternative: PostJr vs Zernio (2026)",
    description: `Zernio, once called Late, is an API priced per account with 2 free. PostJr is a scheduler with a calendar from ${PRICE.starter} a month. Checked ${CHECKED_LONG}, with sources.`,
    heading: "A Zernio (Late) alternative: PostJr vs Zernio",
    lede: `Pick Zernio, which was called Late, if you build a product on a social API and want to pay per connected account, the first 2 free. Pick PostJr if you want a calendar app for your own accounts, with the API, command line and MCP on the same plan: ${PRICE.starter} a month covers ${PLANS.starter.accounts} accounts.`,
    rows: ZERNIO_ROWS,
    verdict: [
      "you ship a product that posts for your customers, need messaging, ads or more networks, or want to pay only for the accounts you connect, with the first 2 free.",
      `you want a scheduler with a calendar, a review link for clients, and a fixed price. At 30 and 100 accounts PostJr is ${PRICE.pro} and ${PRICE.agency}, against $108 and $318 on Zernio's tiers.`,
    ],
    sources: ZERNIO_SOURCES,
    faq: ZERNIO_FAQ,
  })
