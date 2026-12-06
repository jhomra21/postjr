# PostJr: what AI says about PostJr, checked against the live site

Checked on 2026-12-06 against postjr.com (home, /pricing, /features, /agents, /vs/buffer, /vs/postiz, /alternatives, /api, /llms.txt) and the official MCP Registry entry. Answers are in `aeo/answers/chatgpt/b01-b05.md` and `aeo/answers/claude/b01-b05.md`. One sample per prompt and engine.

## Result in one paragraph

Most facts are right. Both engines get the three plans, the account limits, the 7-day trial, the live networks, the "awaiting approval" networks and the MCP address correct. The wrong or weak spots are few: ChatGPT gives a made-up yearly price, ChatGPT says it could not read postjr.com or the pricing page and leans on a third-party listing, ChatGPT lists "gaps" PostJr has already closed, and Claude says PostJr is "in Claude's connector directory". The discovery prompts (p01 to p24) never name PostJr, so they contain no claims about it.

## Facts that both engines got right

| Claim | Engine | Live page that shows it |
|---|---|---|
| Starter $29 up to 6 accounts, Pro $49 up to 30, Agency $99 up to 100 | ChatGPT b01, b04. Claude b02, b04 | https://postjr.com/pricing |
| 7-day trial, no permanent free plan | ChatGPT b02. Claude b02, b04, b05 | https://postjr.com/pricing |
| Card required, charged on day 7 | Claude b01, b02, b04, b05. Not stated by ChatGPT | https://postjr.com/pricing |
| Live: X, Bluesky, Mastodon, LinkedIn personal profiles, YouTube Shorts, Discord, Telegram, Slack | ChatGPT b01, b04. Claude b01, b04, b05 | https://postjr.com/features |
| Instagram, TikTok, Threads, Pinterest built, waiting for approval; no Facebook | ChatGPT b01, b04. Claude b01, b04 | https://postjr.com/features |
| MCP server at https://app.postjr.com/mcp, OAuth sign-in, works with Claude, Claude Code, Codex, ChatGPT | ChatGPT b01, b03. Claude b01, b05 | https://postjr.com/agents |
| Listed in the official MCP Registry as com.postjr/postjr, version 0.1.0 | ChatGPT b03 | registry.modelcontextprotocol.io (status active, published 2026-11-15) |
| Publishing runs on Cloudflare, works with the laptop closed | ChatGPT b01, b05. Claude b01 | https://postjr.com/ |
| REST API and CLI | ChatGPT b01, b04, b05. Claude b01, b05 | https://postjr.com/api and https://postjr.com/cli |
| No team seats, thin analytics (X, Bluesky, Mastodon only), cannot self-host | Claude b04, b05 | https://postjr.com/vs/buffer, https://postjr.com/vs/postiz |

## Wrong or misleading claims

| # | Engine and prompt | Claim | Truth and the page that shows it | URL the answer cited for it |
|---|---|---|---|---|
| 1 | ChatGPT b02 | "Yearly: $348 USD, assuming monthly billing." It also says it could not read the official pricing page, so it knows no higher tier and no yearly price. | Yearly price is $279 for Starter, $470 for Pro, $950 for Agency. Pro and Agency exist. https://postjr.com/pricing (plain text in the page). | inite.ai/en/atlas/postjr.com and postjr.com (home page only) |
| 2 | ChatGPT b04 | Lists as things PostJr should add: webhooks for publication events, recurring posts, basic engagement analytics, GitHub release automation. Also marks analytics, team collaboration and approval workflows "not verified". | PostJr already has all of these. Webhooks and recurring posts are on https://postjr.com/pricing and https://postjr.com/features. Analytics for X, Bluesky and Mastodon is on https://postjr.com/features. A GitHub releases guide is at https://postjr.com/guides/announce-github-releases. Review links (approval without an account) are on https://postjr.com/vs/buffer. | juanrmb.pages.dev/blog/postjr, inite.ai/en/atlas/postjr.com |
| 3 | ChatGPT b04 and b05 | "I couldn't directly retrieve PostJr's live website." The comparison rests on the owner's October 2026 blog post and a third-party listing. | The site is plain text for crawlers (site-check.json shows 2,663 text characters on the home page, 3,987 on /pricing, and all AI crawlers get a 200). The failure was on the answer's side, but the effect is that the best PostJr pages (/vs/buffer, /pricing) were not used. | juanrmb.pages.dev, inite.ai |
| 4 | ChatGPT b03 | "The server reportedly exposes 48 MCP tools." | The tool list at https://postjr.com/llms.txt has 53 tools today. The 48 comes from a third-party listing. | agentready.co/connectors/postjr |
| 5 | ChatGPT b04 | Claims Cursor, VS Code and "Passkey authentication" for PostJr. | Passkeys exist in the product, but no public PostJr page says so. Cursor and VS Code appear on no PostJr page; the agents page names Claude, Claude Code, Codex, ChatGPT, Perplexity, Mistral Le Chat and Manus. The claims come from the owner's blog post, so they are unconfirmed on the site. | juanrmb.pages.dev/blog/postjr |
| 6 | ChatGPT b05 | "I couldn't confirm support for threaded posts." | Threads are supported on X, Bluesky, Mastodon, Discord and Slack. https://postjr.com/features. | none |
| 7 | Claude b03 | "PostJr is in Claude's connector directory, and your account already has it connected." The listing has no description. | The directory listing is still in review, so it is not in the directory. The connector Claude saw was the user's own custom connector under "Your connectors". Claude also never gave the MCP address or the two setup routes at https://postjr.com/agents. | none (it used the connector search tool) |
| 8 | Claude b02 | "I couldn't find the yearly price." | Yearly prices are on https://postjr.com/pricing. | postjr.com/alternatives, postjr.com/vs/buffer. Neither lists the yearly price. |
| 9 | Claude b04 | "At 30 accounts, Buffer Essentials comes to about $130/mo (10x$5 + 20x$4)." | By its own table (channels 11 to 25 at $4, 26 to 50 at $3) the sum is $125. This is about Buffer, not PostJr, and small. | postjr.com/vs/buffer |

## Where the wrong facts come from

| Source | What it gets wrong or leaves out | Answers that cite it |
|---|---|---|
| inite.ai/en/atlas/postjr.com | Shows $29 only. No tiers, no yearly price. Dated 15 November. | ChatGPT b02, b04, b05 |
| agentready.co/connectors/postjr | Says 48 tools. | ChatGPT b01, b03, b05 |
| juanrmb.pages.dev/blog/postjr | The owner's October 2026 post. It is the source of the "gaps", Cursor, VS Code and passkey claims. It predates the November pricing and comparison pages. | ChatGPT b04, b05 |
| findmcp.dev, mcpcentral.io, mcpbeat.com, verifymcp.io | MCP directories. Correct on the address. They carry no pricing. | ChatGPT b01, b03 |

## Competitor pages that mention PostJr

None found. In 48 discovery answers and 10 branded answers, no cited competitor page names PostJr. The only third-party pages that describe PostJr are the five MCP and directory listings above, and inite.ai.

## What this means

- PostJr's own pages are accurate and Claude reads them well when it is told the name (b01, b02, b04, b05 all cite postjr.com pages).
- ChatGPT answers the branded prompts from third-party listings. Fixing inite.ai and the blog post, and getting ChatGPT to open /pricing, would remove claims 1 to 5.
- Claude b03 is a product-listing problem, not a site problem. It clears when the Claude directory listing is approved.
