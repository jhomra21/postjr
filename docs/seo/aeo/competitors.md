# Why competitors win, and what PostJr has instead

Collected 2026-12-06. Sources: `aeo/results.json`, `aeo/results-answers-s2.json`, `aeo/results-answers-s3.json` (88 discovery answers in all), live fetches of the pages named below, and web search. My search tool is not Google, so the search rows below show what one search engine returned, not Google's ranking. Check 2 or 3 of them on google.com before acting.

## 1. The pages AI cites

Counts are answers that cite the domain, out of 88 discovery answers (48 main, 20 second sample, 20 third sample). 82 of the 88 answers cited at least one link. ChatGPT cited 11.0 links per answer on average, Claude 6.1.

| Domain | Answers citing it | Type |
|---|---|---|
| buffer.com (plus developers.buffer.com 12, support.buffer.com 8, mcp.buffer.com 7) | 60 | Competitor's own pages |
| github.com (31 of them are github.com/gitroomhq/postiz-app) | 37 | Competitor's repo |
| postiz.com (plus docs.postiz.com 18) | 32 | Competitor's own pages |
| publer.com | 21 | Competitor's own pages |
| zernio.com (plus docs.zernio.com 8) | 19 | Competitor's own pages |
| metricool.com (plus help.metricool.com 8) | 18 | Competitor's own pages |
| ayrshare.com | 12 | Competitor's own pages |
| blotato.com | 12 | Competitor's blog, mostly Postiz comparison posts |
| oneupapp.io | 11 | Competitor's blog, "Best Postiz alternatives" |
| socialpilot.co | 11 | Third-party list, itself a scheduler |
| post-bridge.com | 9 | Competitor's own pages |
| typefully.com, upload-post.com | 8 each | Competitor's own pages |
| fedica.com | 7 | Competitor's own pages |

Page types, from the 88 answers:

- 76 answers cite a page owned by one of the tracked competitors. Only 6 answers cite third-party pages alone, and 6 cite nothing.
- Reddit cited in 0 answers. YouTube cited in 0. G2 cited in 0. Product Hunt cited in 0. Capterra cited in 1. In Jam's audits YouTube and Reddit were the two most-cited sources (`references/jam-data.md`). In this category, on this day, they were not. Competitors' own pages and GitHub were.
- postjr.com cited in 0 of 88 discovery answers. It was cited in 8 of 10 branded answers.
- Most cited single pages: github.com/gitroomhq/postiz-app (31), buffer.com/pricing (27), postiz.com (23), postiz.com/pricing (16), publer.com/plans (13), metricool.com/pricing (13), docs.postiz.com (12), buffer.com/mcp (10), buffer.com/resources/best-social-media-apis (8).

## 2. Why AI trusts their pages over PostJr's

Compared on what an answer engine can use. "PostJr" means the closest PostJr page, which I fetched today.

| Check | Buffer (buffer.com/resources/best-social-media-apis, /mcp) | Postiz (postiz.com/mcp, /claude-code) | Zernio and OneUp blog posts | PostJr (/alternatives, /vs/buffer, /compare/mcp-schedulers, /pricing) |
|---|---|---|---|---|
| First paragraph answers the exact question | Yes. Title is the buyer's query ("Best Social Media APIs for Developers", "Buffer MCP: manage social media using an AI agent") | Yes. First line is "Postiz MCP is a social media MCP server that lets Claude, ChatGPT, Cursor, Codex..." | Yes. Titles copy the query ("12 Best Buffer Alternatives for Developers", "8 Best Postiz Alternatives for AI Agents") | Partly. /vs/buffer is titled "Buffer Alternative With API and MCP on Every Plan", so it matches p11. The others are titled by product pair, not by the buyer's question |
| Written for one buyer | Developers and vibe coders | AI agent users, one page per agent (Claude Code, Claude Cowork, YouTube from Claude Code) | Developers leaving Buffer or Postiz | Creators and small businesses on the home page, developers on /agents. No persona or agent-by-agent pages |
| Prices as text | Yes | Yes (postiz.com/pricing cited 16 times) | Yes | Yes. Prices are in the raw HTML (site-check.json) |
| Comparison table with real numbers | Yes, 10 products | Table on the compare pages | Yes | Yes, but only 4 products and 2 networks' worth of rivals. No Typefully, Publer, Metricool, Zernio, Hootsuite or Upload-Post |
| Says who it is not for | Yes for rivals | Yes | Yes, written as a sales pitch for the author | Yes, and it is honest. /pricing lists "What no plan includes" and /vs/buffer says "Buffer fits if you want a free plan" |
| Dated | "Published May 28, 2026" | Docs updated continuously | Rivals' posts say "2026" | Comparison pages say "checked 14 November 2026". That is 22 days old today. The sitemap gives every URL the same lastmod |
| Third parties point to it | Thousands of reviews and links | Product Hunt #1 of the day on 2026-05-01, G2, 42k GitHub stars (reported) | Each is cited by other answer pages | No third-party list I opened names PostJr (see section 4) |

The pattern: competitors have a page for the exact question and other sites link to them. PostJr has the pages for several of those questions but no outside page confirms them.

## 3. Prompts where PostJr has a page that answers the question and AI did not use it

| Prompt | PostJr page that answers it | Result |
|---|---|---|
| p19 scheduler under $30 for 6 accounts | https://postjr.com/pricing says "$29 a month, up to 6 connected accounts" | Not named in 6 answers. ChatGPT put AdaptlyPost first in 3 of 3 samples |
| p09 GitHub release announcements to Discord, Slack and X | https://postjr.com/guides/announce-github-releases | Both engines answered with a GitHub Actions script. No vendor named |
| p21 schedule an X thread | https://postjr.com/guides/schedule-x-thread | Buffer and Fedica named. PostJr not named |
| p23 Claude Code to Bluesky | https://postjr.com/mcp/bluesky | ChatGPT pointed to kud/mcp-bsky, Claude gave a Bun script |
| p24 posts when the laptop is closed | Home page FAQ "Does PostJr post when my computer is off? Yes" | Both answered with cron and cloud advice |
| p11 Buffer alternative with an API | https://postjr.com/vs/buffer | Not cited. Zernio, Postiz named |
| p12 Postiz alternatives, hosted | https://postjr.com/vs/postiz | Not cited. Buffer, OneUp, Zernio named |
| p15 Buffer vs Postiz with an AI agent | https://postjr.com/compare/mcp-schedulers covers Buffer, Postiz, Post Bridge and PostJr | Not cited |
| p17 Post Bridge vs Postiz | https://postjr.com/compare/postiz-vs-post-bridge | Not cited |

What one search engine returned for the same prompts (top 10 results each, run 2026-12-06): postjr.com appeared for none of p01, p02, p09, p11, p12, p15, p17, p18, p19, p21, p23. Rivals' pages filled the lists: zernio.com/blog and zernio.com/alternatives/buffer, upload-post.com/buffer-alternative, postfa.st/buffer-alternatives for p11; posteverywhere.ai, postfa.st, plugkit.co, upload-post.com, outstand.so for p12; postiz.com/compare/postiz/buffer and blotato.com/blog/postiz-vs-buffer for p15; postiz.com/compare/postiz/post-bridge and post-bridge.com/postiz-alternative for p17. Pages that rank there and also appear in AI answers are the best places to be.

## 4. Lists, threads and videos that name competitors and not PostJr

I opened each page below. "PostJr: no" means the word PostJr is not on the page.

| Page | Publisher and date | Names | PostJr | Contact route |
|---|---|---|---|---|
| alternativeto.net/software/postiz | AlternativeTo, last updated 2026-11-11. Cited by Claude p12 | Buffer, Postiz, Typefully, Post Bridge, Hootsuite, OneUp | no | AlternativeTo takes user submissions of new apps and alternatives. Form not opened |
| il.ly/blog/social-media-scheduling-tools | Cited by Claude p07 | Buffer, Typefully, Publer, Metricool, Hootsuite | no | No contact found on the page |
| typeshare.co/compare/best-social-media-schedulers | Typeshare, a Typefully rival. Cited by Claude p05, p16 | Buffer, Typefully, Publer, Metricool, Hootsuite | no | help@typeshare.co |
| help.nuelink.com/article/259 | Nuelink help center. Cited by Claude p03 | Buffer, Publer, Fedica | no | None on the page |
| socialpilot.co/blog/hootsuite-alternatives | SocialPilot. Cited in 11 answers | Buffer, Hootsuite | no | None on the page |
| smartpoststudio.com/blog/social-media-schedulers-with-mcp-2026 | Updated 2026-11-10. Top result for p02 and p18 | Buffer, Postiz, Publer, Metricool, Hootsuite | no | support@smartpoststudio.com |
| oneupapp.io/blog/7-best-social-media-schedulers-with-an-mcp-server-2026 | OneUp. Top result for p02 | Buffer, Postiz, Metricool, Hootsuite, OneUp, Ayrshare | no | Rival. Do not expect inclusion |
| pallyy.com/blog/social-media-mcp-servers | Pallyy. Top-5 result for p02 | Buffer, Postiz, Typefully, Publer, Metricool, Hootsuite | no | None on the page |
| blotato.com/blog/best-chatgpt-plugins-social-media | Blotato, a rival. Cited by Claude p06 | Buffer, Postiz, Publer, Metricool, Zernio, Blotato, Upload-Post | no | Rival. PostJr is missing from this list of eight |
| ryandoser.com/claude-code-social-media | Ryan Doser, "Updated December 4, 2026". Affiliate disclosure, promotes Blotato | Blotato | no | ryan@ryandoser.com. LinkedIn: ryan-doser-ai-marketing. X: @ryan_doser13. He also runs ryandoser.com/postiz-alternatives (a top-10 result for p12). He earns affiliate commission, so expect a request for a payout |
| postiz.com/claude-code | Postiz | Postiz | no | Rival |
| upload-post.com/how-to/schedule-social-media-posts-with-claude-code | Upload-Post | Upload-Post | no | Rival. info@upload-post.com on the home page |
| schedulenchill.com/integrations/claude | Schedule & Chill, "23 tools", free, no card | Schedule & Chill | no | Rival. zakir@lomeyo.com on the home page |
| dev.to/postdelegate | PostDelegate, 2 posts ("Scheduling social posts from Claude with an MCP server") | PostDelegate | no | Rival. DEV comments |

Reddit threads. Reddit blocks my fetch tool, so I confirmed each thread through web search excerpts only. I did not read the comments. Treat the notes as unverified until you open the threads.

| Thread | What the search excerpt says | PostJr | Route |
|---|---|---|---|
| reddit.com/r/mcp/comments/1wfzmys "8 social media MCP tools we tested and what each..." | A vendor post. One excerpt promotes mallary.ai with "MCP available with OAuth authentication or API key" | Not in the excerpts | Comment, with your affiliation stated |
| reddit.com/r/ClaudeAI/comments/1u94645 "I built an MCP connector so Claude can schedule..." | A PostFast post. "7-day trial with no card", Claude Code install via postfast-mcp | Not in the excerpts | Same |
| reddit.com/r/SocialMediaManagers/comments/1spr8ij "A True alternative to Buffer offering free tier X..." | Poster says Buffer suspended their free account and wants X and Bluesky scheduling | Not in the excerpts. PostJr has no free tier, so it fits only if the poster will pay | Same. Say plainly that PostJr starts at $29 |
| reddit.com/r/SocialMediaMarketing/comments/1r01yr4 "I'm looking for Buffer alternatives" | Team of 5 on Buffer for 3 months, messy interface, team access complaints. 72 comments | Not in the excerpts. PostJr has no team seats | Skip unless the thread is about solo users |

Other Reddit threads the same searches found that name rivals: r/SocialMediaManagers/1wce9l7 (running social through Claude or ChatGPT MCP), r/agencynewbies/1ukncnm, r/mcp/1vl9td8 ("What social media tools have MCP integration"), r/SocialMediaScheduling/1srgmvr ("Buffer Alternatives in 2026", by the maker of SocialRails). I did not open them.

YouTube. Searches for Claude and social scheduling returned no PostJr video. The one YouTube result, an MCP tutorial for beginners, names no scheduler. No answer cited YouTube. I did not find a video that compares schedulers.

## 5. Why the winner wins, one line per prompt

These lines are my reading of the pages each answer cited. I did not test them. Where a line says a page is "cited", the count comes from the results files.

First picks are from the first sample on each engine. "ChatGPT / Claude" order.

| Prompt | Winner (ChatGPT / Claude) | PostJr's closest page | Why the winner wins |
|---|---|---|---|
| p01 best scheduler with an API | Zernio / Postiz | /api, /cli | Zernio is called "API-first" in its first line and its pricing doc is cited 7 times. PostJr has an API page but no page that ranks APIs against each other |
| p02 best scheduler with MCP | Postiz / Buffer | /compare/mcp-schedulers | Buffer and Postiz each have an official MCP page (buffer.com/mcp cited 10 times) and appear in every roundup. PostJr's compare page is cited nowhere |
| p03 Bluesky and Mastodon | Buffer / Buffer | /schedule-bluesky-posts, /schedule-mastodon-posts | Buffer has a free plan and is named first by both engines. PostJr starts at $29 |
| p04 Claude posts to X and LinkedIn | Buffer / Typefully | /agents | Claude's own connector search listed Typefully, Buffer and Zapier cards. PostJr's directory listing is in review, so no card appears |
| p05 one post to X, Bluesky, LinkedIn | Buffer / Buffer | /features | Buffer is named first by both engines and buffer.com/pricing is its most cited page |
| p06 ChatGPT schedules posts | Buffer / Buffer | /agents | A roundup Claude cited (blotato.com) lists eight tools that post from ChatGPT and leaves PostJr out. Buffer is named first |
| p07 solo dev plans the week | none / Typefully | /playbooks/how-often-to-post | ChatGPT gave a content plan and named no tool. Claude's cited lists name Typefully, Publer, Buffer |
| p08 agency, 30 client accounts | Metricool / none | /pricing (Pro, 30 accounts, $49) | Metricool is cited for pricing in 16 ChatGPT answers. PostJr has no agency page and no team seats (its pricing page says so) |
| p09 GitHub release announcements | none / none | /guides/announce-github-releases | Both engines wrote a GitHub Actions script. The guide exists but nothing links to it |
| p10 YouTube Shorts and LinkedIn for a small business | Buffer / Buffer | /schedule-youtube-shorts | Buffer's free plan and Publer's $5 per account beat $29 on the buyer's budget |
| p11 Buffer alternative with an API | Zernio / Postiz | /vs/buffer | Zernio's "12 Best Buffer Alternatives for Developers" is cited. PostJr's page matches the query but is not linked from anywhere |
| p12 hosted Postiz alternatives | Buffer / Buffer | /vs/postiz | OneUp's "8 Best Postiz Alternatives for AI Agents" is the page Claude cites. Blotato's Postiz pricing post is cited 5 times |
| p13 Typefully alternative for Bluesky and Mastodon | Buffer / Buffer | none | PostJr has no Typefully page. Fedica and Nuelink pages are the sources the answers use |
| p14 cheaper than Hootsuite | Buffer / Meta Business Suite | none | PostJr has no Hootsuite page. socialpilot.co is cited in 11 answers |
| p15 Buffer vs Postiz for an AI agent | Buffer / Buffer | /compare/mcp-schedulers | Buffer's MCP and API docs and postiz.com/pricing hold every fact the answer needs |
| p16 Typefully vs Buffer for X threads | Typefully / Typefully | /guides/schedule-x-thread | PostJr is not a party to the comparison and has no Typefully page |
| p17 Post Bridge vs Postiz | Postiz / Postiz | /compare/postiz-vs-post-bridge | postiz.com/compare/postiz/post-bridge and post-bridge.com/postiz-alternative own the query. PostJr's page is not in the top 10 |
| p18 cheapest scheduler with MCP | Buffer / Buffer | /pricing | Buffer's free plan includes MCP. PostJr has no free plan, so on "cheapest" it cannot win. It can win "under $30 for 6 accounts" |
| p19 under $30 for 6 accounts | AdaptlyPost / OneUp, Publer, Metricool | /pricing | PostJr's Starter matches the budget exactly but the answers named AdaptlyPost, Publer, Metricool and OneUp instead (I did not check their prices) |
| p20 is it worth paying | Buffer, Metricool, Later / Buffer | none | Answers say try free tiers first. PostJr has no free tier |
| p21 schedule an X thread | Buffer / Fedica | /guides/schedule-x-thread | Buffer's help center and Fedica's thread page are cited. PostJr's guide is not |
| p22 schedule on Mastodon | Phanpy, Buffer / Buffer | /schedule-mastodon-posts | Mastodon's own docs are the first source, then Buffer and Fedica |
| p23 Claude Code to Bluesky | kud/mcp-bsky / none | /mcp/bluesky | Open-source packages and a Bun script answer it for free |
| p24 posts when laptop closed | none / Buffer, Typefully | home page FAQ | Answers are generic cloud-scheduling advice. No page of PostJr's is titled for this |

## 6. Profiles on the sites AI leans on

Found by web search on 2026-12-06. A blank means I did not find a profile. G2 and Capterra block fetches, so counts come from search excerpts.

| Site | PostJr | Competitors found |
|---|---|---|
| G2 | none found | Buffer 1,043 reviews. Publer 555. Postiz 51. Typefully listed. Blotato listed |
| Capterra | none found | Buffer 1,492 reviews. Publer 922. OneUp, Blotato and Zernio (listed as "Late") have pages |
| Product Hunt | none found | Postiz (#1 of the day on 2026-05-01, 444 upvotes per hunted.space). Post Bridge has a page |
| GitHub | github.com/jhomra21/postjr-plugins is public. No organization or product repo | gitroomhq/postiz-app, about 42.5k stars as reported by third-party pages |
| Crunchbase | none found. Search returns "Postjer", a different company | not checked for competitors |
| npm | `postjr` 0.1.1, published 2026-11-18 (the CLI) | `postiz` 2.0.29. Other names not checked |
| MCP Registry | com.postjr/postjr 0.1.0, active, published 2026-11-15 | not checked |
| MCP directories | mcpservers.org, Glama, findmcp.dev, mcpcentral.io, mcpbeat.com, agentready.co, verifymcp.io | not checked |
| Claude connector directory | listing in review | Buffer, Typefully and Zapier appear in Claude's connector search |
| AlternativeTo | not checked | Postiz page last updated 2026-11-11 lists six rivals and no PostJr |

One-line descriptions today: the MCP Registry says "Write, schedule, check and cancel social posts on your PostJr calendar from any AI agent." The home page says "a social media scheduler for creators and small businesses." mcpservers.org says "...with checks against each network's limits before anything goes out." These agree on the product. They differ on the audience (creators versus agent users), which is also a positioning choice to settle.

Wrong or stale third-party descriptions are in `aeo/accuracy.md` (inite.ai, agentready.co, the owner's blog post).

## 7. Step 7 note, devtools

I skipped the install test, which needs the owner's approval. What I checked:

- https://postjr.com/llms.txt exists, 135 lines, and lists 53 MCP tools and every comparison page.
- https://postjr.com/openapi.json returns 200 as JSON.
- No Markdown versions of pages: /pricing.md and /agents.md return 404. /llms-full.txt returns 404.
- The CLI page gives copyable commands. `npm install -g postjr` resolves to version 0.1.1.
- The agents page carries setup steps for agents. I did not re-check each one for this note.
