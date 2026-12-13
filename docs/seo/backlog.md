# SEO backlog

Each item names the number behind it. Items without one wait until a number shows up.

## Waiting on data

- **Brave index (Dec 13).** `site:postjr.com` on Brave showed 8 of the 50 sitemap URLs: /, /api, /agents, /pricing, /features, /alternatives, /vs/buffer, /vs/postiz. Claude searches with Brave, and on p15 to p18 it cited buffer.com, postiz.com and post-bridge.com pages where /compare/mcp-schedulers, /compare/postiz-vs-post-bridge and /best/cheap-social-media-scheduler answer the same questions. On Dec 13, at the owner's request, the other 42 were submitted at https://search.brave.com/submit-url, and each one returned "Success". At the next weekly check, count `site:postjr.com` on Brave again and rerun p15 to p18 in Claude.
- **First picks not in brand.json**, for the next full audit: AdaptlyPost (ChatGPT p19 Dec 8, "best value" at $19 for 30 accounts), Phanpy (ChatGPT p22 Dec 8, a free Mastodon web client), X Pro (Claude p21 Dec 6 and 8), @kud/mcp-bsky (ChatGPT p23 Dec 9, an open-source Bluesky MCP server), Shaflex (ChatGPT p13 Dec 12, "closest to Typefully", posts to Bluesky and Mastodon).
- **Claude named PostJr on p02 (Dec 9)**, the first discovery answer to name it since the Dec 6 baseline: "a smaller, agent-first option", citing lobehub.com/mcp/jhomra21-postjr, not postjr.com. The same session has the PostJr connector on, which may have nudged it. Watch whether p02 names it again when it comes round (Dec 15).
- **/schedule-x-thread names X Pro (Dec 9).** Shipped. When p21 comes round again, check whether Claude's answer changes.
- **/guides/announce-github-releases names Discord, Slack and X (Dec 11).** Shipped for p09. When p09 comes round (Dec 17), check whether either engine cites it, and whether its 4 impressions at 32.8 move.
- **/best pages on Google (Dec 12)**, a day after the Dec 11 requests. Watch for their first impressions.
- **/vs/typefully answers p13 (Dec 12).** Title, heading, lede and a new FAQ now say both tools post to Bluesky and Mastodon and how they differ. When p13 comes round (Dec 18), check whether either engine cites /vs/typefully or /best/bluesky-mastodon-scheduler.
- **/compare/mcp-schedulers and /vs/buffer carry Buffer's current MCP facts (Dec 13).** Shipped for p15. When p15 comes round (Dec 19), check whether either engine cites /compare/mcp-schedulers.
- **Claude named PostJr on p11 (Dec 12)** under "Already connected here", citing lobehub.com/mcp/jhomra21-postjr, and picked it with Buffer for posting to your own accounts. Its facts were right. Connector-led, like p02 on Dec 9.
- **/schedule-telegram-posts, /mcp/telegram, /compare/postiz-vs-post-bridge: crawled, not indexed (Nov 27).** The two Telegram pages share 38% of their 5-word runs with each other (`crawl`), but /mcp/bluesky and /mcp/mastodon share 40% and are indexed, so overlap alone does not explain it. Dec 4: still out, last crawled Nov 19 to 21; robots, canonical, schema, headings and size match the indexed /schedule-slack-posts, /mcp/bluesky and /compare/mcp-schedulers, so the pages lack nothing a crawl can see. Wait for a recrawl.
- **/playbooks/small-business-tiktok-video unknown to Google again (Dec 9)**, after "discovered, not crawled" from Dec 3 to Dec 8; last requested Dec 1. Request indexing on Dec 9 failed with "Something went wrong"; on Dec 10 it was still unknown, with "No referring sitemaps detected" although the live sitemap lists it, and the request went through (priority crawl queue).
- **/schedule-x-posts unknown to Google** although it is in the sitemap, has 20 links into its main content and was requested on Nov 24 and Nov 27. Dec 4: now discovered, not crawled (from the sitemap), so Google knows it; wait for the crawl.
- **Query filters** in daily.md: wait for 200 impressions in 28 days.
- **Translation.** Pages with impressions in a country but few clicks are the first to translate. On Nov 29 no country had more than 13 impressions; wait for one with 50.

## Needs the owner

- **ChatGPT buyer questions (Nov 30).** The signed-in chatgpt.com account has the PostJr app connected, so ChatGPT answers from the app instead of the web. The weekly check needs an account or session without that app, or the app disconnected for the check.
- **ChatGPT memory shapes answers (Dec 11).** In the temporary chat, p07 used the owner's DAW project as its example and p08 read "scheduler for a small agency" as building one on Cloudflare, so ChatGPT answered the owner, not a buyer. Turning memory off for the check (Settings > Personalization) would make the answers comparable to the Dec 6 audit.
- **Brand profiles.** On Dec 4 the AI Overview for "postjr" names PostJr the scheduler first and The Post-Journal second. The Organization markup on postjr.com has no `sameAs`, and the only PostJr-named profile found is pinterest.com/postjrdev. Once PostJr has its own X, LinkedIn or GitHub page, list them in `sameAs`.
- **Links.** Search Console shows 0 external links. Listings (AlternativeTo, MCP registries, directories) wait for the owner's go-ahead.
- **Claim: Typefully alternative listings (Dec 12, p13).** Claude answered "alternatives to typefully that also post to bluesky and mastodon" from alternativeto.net/software/typefully and openalternative.co/alternatives/typefully; neither lists PostJr, and both engines left it out. PostJr is open source (AGPL-3.0), so it fits both. Draft for the owner to submit, nothing sent:
  - Name: PostJr. URL: https://postjr.com. Source: https://github.com/jhomra21/postjr (AGPL-3.0). Alternative to: Typefully (and Buffer, Postiz).
  - Short description: "Open-source social media scheduler for X, Bluesky, Mastodon, LinkedIn, Discord, Telegram and Slack, with a REST API, CLI and MCP server so AI agents can schedule posts."
  - Long description: "Write a post or thread once, pick accounts and a time, and PostJr publishes it from Cloudflare, with your laptop closed. It checks each post against each network's limits before saving it, including your own Mastodon server's limits. Claude, ChatGPT and Codex schedule posts through its MCP server. Hosted plans start at $29 a month for 6 accounts; you can also run it on your own Cloudflare account."
  - Tags: social media scheduler, bluesky, mastodon, open source, mcp.
- **X articles (Postiz's playbook).** Nevo David says Postiz grows through X articles with the outcome in the title, which then show up on Google and in ChatGPT, then turns them into blog posts. A PostJr version needs the owner's X account; drafts can come from the playbooks.
