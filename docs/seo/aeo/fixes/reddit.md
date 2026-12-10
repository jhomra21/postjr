# Reddit replies for PostJr

Collected 2026-12-10. Nothing here has been posted. Juan posts each reply himself, under his own name, from an account with history in that subreddit.

## Read this first

- Checked in a signed-in browser on 2026-12-10: all three threads below load, show a reply box and are not archived or locked, and none names PostJr. Thread 3's own post was removed by Reddit's filters; its comments stay open and vendors still add their servers there, so it is worth less than 1 and 2. The facts "53 tools" (llms.txt) and "com.postjr/postjr" (official MCP registry, active) were checked the same day.

- Reddit returns 403 to my fetch tool and to curl, even with a custom user agent. I could not open any thread, read a comment, check the locked flag, or read a sidebar. Everything about a thread comes from search-result excerpts and dates. Check each thread in a browser before replying: it must still show a reply box, and you should read the top comments so the reply does not repeat one.
- Reddit archives a post 6 months after its date, so the cutoff today is 2026-06-10. Every thread below is newer than that. "Open" below means "not yet at 6 months", not "confirmed open".
- The search tool is not Google. The "Found by" column says which query returned the thread and that the engine showed it near the top. It is not a Google position. Check each query on google.com once before you spend time on a reply.
- No Reddit URL appears in any AI answer in `results.json`, `results-answers-s2.json`, `results-answers-s3.json` or `daily/*.json`. A search for `reddit.com` across all of `docs/seo/aeo` finds only the four threads that `competitors.md` lists. None are cited by an engine. So these threads matter for Google and for what engines may cite later, not because an engine cited them already.
- PostJr facts used in the replies were checked on 2026-12-10 against postjr.com/pricing, /features, /agents, /llms.txt and `accuracy.md`.
- Disclosure is in every reply. The link is optional: each reply has one address, and you can delete it if a subreddit's filter holds link comments.

## Threads, ordered by expected impact

### 1. r/mcp: "What social media tools have MCP integration for AI agents that actually works"

- URL: https://www.reddit.com/r/mcp/comments/1vl9td8/what_social_media_tools_have_mcp_integration_for/
- Date: 2026-08-11 (4 months old, under the 6 month limit)
- Found by: the query "social media scheduler MCP server recommend december 2026" and the query "what social media tools have MCP integration" returned it. `competitors.md` lists it too. It maps to p02, p04, p06 and p18.
- Replies open: unverified, see above.
- Subreddit rules: I found no published rule on promotion. Third-party rule checkers say r/mcp's written rules take no clear position and advise asking the moderators first. Treat it as "disclose, no hard sell".
- Why it fits: the asker wants a tool whose MCP does real write actions, not a badge on a pricing page. That is PostJr's buyer. Commenters already name SocialAPI and a few others, and none mention PostJr.
- Weakness to say out loud: no free plan, and no Instagram or TikTok yet.

Reply:

```text
The check I'd use is whether the agent can write and confirm, not just draft. I make PostJr, so I'm biased. Its MCP server (https://app.postjr.com/mcp, OAuth sign-in) has create, check, schedule, cancel and delete tools on the same REST API the web app uses. check_post tells you which network limit a post breaks before anything is saved, and a failed post says why it failed. It publishes to X, Bluesky, Mastodon, LinkedIn personal profiles, YouTube Shorts, Discord, Telegram and Slack. Instagram and TikTok wait on network approval. It costs $29 a month for 6 accounts, with a 7-day trial that needs a card and no free plan. If you want MCP on a free plan, Buffer is the one to look at. If you want to self-host, Postiz.
```

Word count: 127.

### 2. r/vibecoding: "I checked which social media schedulers actually work with AI agents"

- URL: https://www.reddit.com/r/vibecoding/comments/1xnx0ln/i_checked_which_social_media_schedulers_actually/
- Date: 2026-11-04 (about 5 weeks old)
- Found by: the query "social media scheduler MCP server recommend december 2026" returned it. Maps to p02, p06 and p15.
- Replies open: unverified.
- Subreddit rules: I found no published rules. Third-party guides say posts are held heavily by AutoModerator and that answering questions without a product pitch is welcome. A comment with one link and a plain disclosure is the safest shape.
- Why it fits: the excerpt shows a commenter listing "can it confirm the post is actually up" as a check for agent publishing. PostJr has a tool for exactly that (`wait_for_publications`) and one for an unconfirmed result (`resolve_publication`). Other founders in the thread are pitching their own tools, so say what PostJr cannot do.
- Do not take the OP's offer of sponsored reviews. Answer the thread only.

Reply:

```text
On "can it confirm the post is actually up": that is the part most agent integrations skip. I make PostJr, so I'm biased. Its MCP tools include wait_for_publications, which waits until each network confirms or fails, and resolve_publication for a post a network never confirmed. An agent can also run check_post first to catch a limit before saving. It posts to X, Bluesky, Mastodon, LinkedIn personal profiles, YouTube Shorts, Discord, Telegram and Slack, and it keeps posting when your laptop is closed. It is $29 a month for 6 accounts, no free plan, and no team seats. Buffer has the free plan and the bigger name. Postiz is the pick if you want to self-host. Setup steps for Claude, Codex and ChatGPT are at postjr.com/agents.
```

Word count: 124.

### 3. r/mcp: "24 social media scheduling MCP servers verified"

- URL: https://www.reddit.com/r/mcp/comments/1wbknqv/24_social_media_scheduling_mcp_servers_verified/
- Date: 2026-09-09 (3 months old)
- Found by: the query "social media scheduler MCP server recommend december 2026" returned it. Maps to p02 and p18.
- Replies open: unverified.
- Subreddit rules: same as thread 1.
- Check before posting: the excerpt I saw mixed this thread's title with sidebar text from other posts. I could not see whether PostJr is already in the list or what the post asks for. Open it first. If PostJr is listed, skip. If the post is a vendor's own launch, make the reply shorter and add the facts as a plain addition to the list.
- Why it fits: a list thread that people use as a source. A correct entry here is the cheapest way to reach readers who compare MCP servers.

Reply:

```text
Useful list. For completeness, PostJr isn't on it. I make it, so I'm biased. It is a remote MCP server at https://app.postjr.com/mcp with OAuth sign-in, 53 tools, and an entry in the official registry as com.postjr/postjr. It covers X, Bluesky, Mastodon, LinkedIn personal profiles, YouTube Shorts, Discord, Telegram and Slack. TikTok, Threads, Instagram and Pinterest are built but wait on each network's app approval. MCP, the API and the CLI are in every plan, which is $29 a month for 6 accounts. There is no free plan, no Facebook, and no team seats, so it will not fit every column of your table.
```

Word count: 104.

## Skipped threads

| Thread | Date | Why skipped |
|---|---|---|
| r/SocialMediaManagers "Is there a social media scheduler that doesn't..." (1x9jakw) | 2026-10-19 | The sub bans self-promotion ("Rule #2 prohibits self-promotion", per a 2026 snippet and a rules summary; flair is required on posts). The asker names Buffer, Later and Hootsuite and wants a cheap tool, and I could not see which networks they need. Nuelink's founder and others already pitch there. |
| r/SocialMediaManagers "Anyone actually running their social posting through Claude or ChatGPT connectors (MCP)" (1wce9l7) | 2026-09-10 | Same self-promotion ban. The thread is about drafting and brand context for managers, and a Schedulala user already answers it. |
| r/socialmedia "Claude Pro for Social Media Managers" (1xhhlz4) | 2026-10-28 | The asker is a manager running client brands. The answers center on Metricool and analytics, which PostJr does not have, and PostJr has no team seats. |
| r/ContentCreators "I need simply & affordable social media scheduler" (1wtesu4) | 2026-09-29 | Replies point to Facebook, Instagram and Threads, plus a free plan. PostJr has no free plan and Instagram and Threads are not live. |
| r/SocialMediaMarketing "Best social media management platform for simple scheduling" (1vnljxq), "What is the best social media scheduling software" (1w9miz8), r/content_marketing "good free social media scheduler" (1vy8kl6), r/growmybusiness "Which social media scheduler are you guys using" (1vxa70w) | Aug to Sep 2026 | Free-plan or Facebook and Instagram buyers, or a general small-business ask with no sign the person needs X, Bluesky or an agent. Only titles seen. |
| r/SaaS "Solo founder social media stack in 2026" (1ur4yxp) | 2026-07-08 | Links need sub karma first, per an AutoModerator reply in the thread. The cheap-tool answers ($15 to $22 tools) win on price against $29. |
| r/mcp "8 social media MCP tools we tested" (1wfzmys), r/ClaudeAI "I built a way to schedule social media posts" (1y56gwd, PostSyncer), r/ClaudeAI "I built an MCP connector so Claude can schedule..." (1u94645, PostFast), r/agencynewbies "Why is nobody talking about scheduling social..." (1ukncnm) | Jun to Nov 2026 | Launch posts by competitors, or threads whose first post I could not read. Replying under a rival's launch reads as a hijack, and thread 1 and thread 3 cover the same MCP buyer. r/ClaudeAI also asks for the affiliation to be stated and the workflow to help without a product. 1u94645 reaches 6 months on 2026-12-18. |
| r/SideProject "Any API-only social-media tools" (1sh0mq2) | 2026-04-09 | Best fit for p01, but archived since about 2026-10-09. |
| r/SocialMediaManagers "A True alternative to Buffer offering free tier X..." (1spr8ij), r/SocialMediaMarketing "I'm looking for Buffer alternatives" (1r01yr4), r/SocialMediaScheduling "Buffer Alternatives in 2026" (1srgmvr), r/ClaudeAI "Claude to LinkedIn posts directly from the chat" (1tpyp68), r/vibecoding "Best third-party API for posting images" (1t8yzyv) | Feb to May 2026 | Archived (older than 6 months, or about to be). `competitors.md` already marked 1spr8ij as a free-tier ask and 1r01yr4 as a team ask. |
| r/BlueskySocial and r/Mastodon scheduling threads (1pyfz6y, 1eiew35, 199yylu, 18khlsj, g4ttbw, 125gamt and others) | 2020 to Dec 2025 | These are the threads that answer p03 and p22, but all are archived and several ask for a free tool. I found no Bluesky or Mastodon scheduling thread newer than June 2026. |
| r/selfhosted Postiz threads, r/SaaS "Found an open-source alternative" (1l33nn6) | 2024 to Jan 2026 | Self-hosting is the asker's goal, or archived. PostJr cannot be self-hosted. |
| X thread, Hootsuite alternative, GitHub release announcement, "posts don't go out when my laptop is closed" searches (p14, p21, p24, p09) | any | The only matches were older than 6 months or about GitHub notification bots (Slack and Discord webhooks), not social posts. No thread worth a reply. |

## How I checked

1. Read `prompts.md`, `competitors.md`, `accuracy.md`, and searched every file under `docs/seo/aeo` for `reddit.com`. Only `competitors.md` has Reddit URLs (four threads, none cited by an engine).
2. Ran about 55 web searches shaped like "site:reddit.com <buyer prompt>" for p01 to p07, p09 to p14, p18 to p19 and p21 to p24, then six searches for named threads and their sidebars. The tool returns a publish date for each result, which I used for the 6 month cutoff.
3. Tried `old.reddit.com/.../.json` through the fetch tool and `curl.exe -A "seo-agent/1.0"` on eight threads. All returned 403, so no comment, locked flag, or sidebar was read first-hand.
4. Fetched postjr.com/pricing, /features, /agents and /llms.txt on 2026-12-10 and checked every PostJr claim in the replies against them and `accuracy.md`.
5. Ran the three replies through the unslop rules: no em dashes, no marketing words, plain disclosure, 100 to 130 words.

## Before you post

- Open each thread. Skip it if the reply box is gone or the answer you would give is already the top comment.
- Post from an account with history in that sub. Reply to at most one thread a day.
- Do not ask anyone to upvote.
- Look at the thread again 3 days later. If the comment was removed, do not repost it.
