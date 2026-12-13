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

- **Listings (Dec 13).** AlternativeTo: PostJr has been in the normal queue since Dec 6; the queue holds several thousand apps, and a $25 priority review (1 to 2 business days) is offered on alternativeto.net/my-submissions. OpenAlternative: not submitted, since its guidelines ask for 250+ GitHub stars from a repository under 6 months old, and jhomra21/postjr has 0. mcp.so: only a $69 paid listing is offered, signed in or not; not submitted. mcp.directory: submitted Dec 13 (repository URL, notice to support@postjr.com), review "within 24 hours". Smithery has closed. Glama, the official MCP Registry and LobeHub already list PostJr. Paid options wait for the owner's go-ahead.
- **Brand profiles.** The Organization markup lists https://github.com/jhomra21/postjr in `sameAs` since Dec 13. Add PostJr's own X or LinkedIn page there once one exists.
- **X articles (Postiz's playbook).** Two drafts are in [x-articles.md](x-articles.md), for the owner to post from PostJr's X account: Justin Welsh's daily LinkedIn habit, and Mastodon instance limits.
