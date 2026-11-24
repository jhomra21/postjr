# Search Console and Bing baseline (2026-11-24)

Read in the browser on 2026-11-24 from Google Search Console (domain property `sc-domain:postjr.com`, owner jhonra121@gmail.com) and Bing Webmaster Tools (same Google sign-in). Use it as the starting point for later checks.

## Google

- Sitemap `https://postjr.com/sitemap.xml` submitted 2026-11-18, last read 2026-11-24, 40 URLs discovered.
- Performance, all dates (data through 2026-11-22): 0 clicks, 15 impressions, average position 13.9. Queries: "mastodon instance limits" (2 impressions, position 54), "www.postj.com" (1). Pages: app.postjr.com/ (10 impressions, position 8.7), /playbooks/newsletter-first-15000-subscribers (3, position 4.7), /tools/mastodon-server-limits (2, position 54).
- The Pages report lags (it still showed 1 indexed page). URL Inspection of every sitemap URL showed 26 of 40 indexed:
  - Indexed: /, /features, /pricing, /alternatives, /mcp/bluesky, every network page except Telegram and X, /tools/character-counter, /tools/mastodon-server-limits, /guides/auto-reply-after-likes, /playbooks, /playbooks/daily-linkedin-habit, /playbooks/newsletter-first-15000-subscribers, /vs/postiz, /vs/post-bridge, /privacy, /terms, /data-deletion.
  - Discovered, not indexed: /schedule-x-posts, /vs/buffer, /agents, /mcp/mastodon, /api, /cli, /compare/mcp-schedulers, /guides/announce-github-releases, /playbooks/small-business-tiktok-video.
  - Crawled, not indexed: /mcp/telegram, /schedule-telegram-posts, /compare/postiz-vs-post-bridge.
  - Unknown to Google: /playbooks/how-often-to-post, /playbooks/cross-posting-by-format.
- Indexing requested on 2026-11-24 for /vs/buffer, /schedule-x-posts, /agents, /mcp/mastodon, /playbooks/how-often-to-post, /playbooks/cross-posting-by-format, /compare/mcp-schedulers, /api, then the new /guides/schedule-x-thread and /guides after deploy.
- The one "Blocked by robots.txt" page is on app.postjr.com, which blocks crawlers on purpose.

## Bing

- postjr.com is verified; the same sitemap was read 2026-11-21 with 40 URLs. 0 clicks and 0 impressions so far.
- Bing's recommendations: set up IndexNow (done: `bun run --cwd apps/site indexnow` after each site deploy), and "not enough inbound links from high quality domains".
- Keyword Research had no data for the long-tail phrases below; "social media scheduler" showed 1.5K Bing impressions in three months.

## Keyword targets

Google autocomplete (2026-11-24) suggests these phrases near PostJr's features. None has a measured volume; no Ahrefs or DataForSEO data was available.

- "how to schedule a thread on x", "how to schedule a thread on twitter": X's own composer schedules single posts only. Covered by /guides/schedule-x-thread.
- "schedule youtube shorts", "bulk schedule youtube shorts": /schedule-youtube-shorts (indexed).
- "schedule bluesky posts free", "can you schedule bluesky posts": /schedule-bluesky-posts (indexed).
- "social media mcp for claude", "social media scheduler mcp": /agents, /compare/mcp-schedulers.
- "buffer alternative with api", "postiz alternative self hosted": /vs/buffer, /vs/postiz. AlternativeTo ranks first on Bing for "postiz alternative"; a PostJr listing there is an owner task.

## What limits ranking now

The site is new to Google (sitemap one week old) and has no links from other sites. Content and markup pass the checks in `e2e/specs/seo.spec.ts`; the next gains come from links (directories, AlternativeTo, MCP registries, Show HN, guest posts) and from time. Check again after 28 days: indexed count, impressions per page, and queries.
