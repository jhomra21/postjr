# PostJr SEO review (2026-11-18)

Reviewer: Fable, as strategist. No code was changed. Sources: live `curl.exe` fetches of postjr.com on 2026-11-18, the generator in `apps/site`, `docs/seo/roast-roadmap.md`, and about 40 web searches run through a search tool (not Google's own results page). Where I name who ranks, that is what the tool returned on that day. I state no search volume, difficulty or position for PostJr, because none was observed. Anything I could not check is marked "unverified".

## 1. Verdict

Three things limit PostJr over the next 90 days, in this order.

1. **The agent angle is no longer a difference, and the site sells it as one.** A search for "social media scheduler MCP server" returns roundups that list 20 or more schedulers with MCP, Buffer's free plan included (smartpoststudio.com's table, a dev.to copy of it, an r/mcp thread titled "24 social media scheduling MCP servers verified"). PostJr is in none of them. "Has an MCP server" earns a row in a table. What the agent can do safely is what gets a tool picked, and the site barely says it: check a post against each network's limits before saving, retry a create without a duplicate, wait for a post to publish, delete a published post from the network, revoke one agent's access. Those facts sit in one paragraph on /features and half a sentence on /agents.
2. **No authority, and no page is aimed at a query a new domain can win.** The network pages target head terms ("schedule Bluesky posts": Buffer, Hootsuite, Sprout, bsky.social). The comparison pages are titled "PostJr vs X", which nobody searches because nobody knows PostJr yet. /agents, the page that should carry the site, is titled like a help article ("Connect Your AI Agent to PostJr") and has two internal links in its body.
3. **On the comparison a buyer actually makes, PostJr loses on paper.** Seven live networks against 10 to 30, no Instagram, TikTok or Facebook, no free plan, a card before the trial, and Pro and Agency priced exactly like Postiz ($49 for 30, $99 for 100), which does more. The pages admit this honestly, which is right, but they then give no concrete reason to choose PostJr ("a smaller tool with three plans" is not a reason). Ranking will not fix a page that argues for the competitor.

So the 90-day job is narrow: own the text-first, developer-heavy network set (X, Bluesky, Mastodon, LinkedIn, Discord, Telegram, Slack) for people who post through an agent or a script, say exactly what the agent can and cannot do, and get named in the lists that Google and the AI assistants already quote. Everything else can wait.

## 2. Positioning and query targets

**Position:** "The scheduler your agent can use without supervision on the networks developers post to." Not "a Buffer alternative". PostJr can back three claims today: every post is checked against the network's own counting rules before it is saved; the agent uses the same API as the app, with per-agent revoke; Mastodon limits are read from the person's own server.

One page per query. "New" means the page does not exist. Why-winnable is based on who the search tool returned, not on measured difficulty.

| # | Query (and close variants) | Page | Why it is winnable |
|---|---|---|---|
| 1 | social media MCP server; MCP server for social media scheduling | /agents (retitled, see 3.2) | Results are small vendor pages and roundups (trypost, socialync, opentweet, dev.to). No large brand owns it. |
| 2 | which social media schedulers support MCP; social media schedulers with MCP compared | new /compare/mcp-schedulers | The ranking page is one small vendor's dated table. PostJr can publish a stricter one: what each server lets an agent do, with sources. |
| 3 | schedule Mastodon posts; Mastodon post scheduler; Mastodon thread scheduler | /schedule-mastodon-posts | Weakest head-term results I saw: a GitHub Pages hobby tool, scheduler.mastodon.tools, fedi.tips, then Buffer. Reading the server's own limits is a real, rare feature. |
| 4 | Mastodon server character limit; character limit on [instance] | new /tools/mastodon-server-limits | Results are counters fixed at 500 and forum threads asking how to read a server's limit. No lookup tool appeared. |
| 5 | Mastodon MCP server; schedule Mastodon posts from Claude | new /mcp/mastodon | Results: upload-post, socialrobot, postwire, Activepieces. All small, all generic. |
| 6 | Bluesky MCP server; schedule Bluesky posts from Claude | new /mcp/bluesky | Same small set plus single-purpose GitHub servers that do not schedule. |
| 7 | Telegram channel MCP server; post to Telegram channel from Claude | new /mcp/telegram | Thin results: one vendor page, Glama tool listings, scrapers. |
| 8 | Bluesky thread scheduler; schedule Bluesky thread | /schedule-bluesky-posts | The plain head term is not winnable. The thread variant returns Fedica and small single-purpose tools. |
| 9 | Postiz alternative | /vs/postiz (retitled) | Every result is a small vendor (socialclaw, upload-post, postfast, blotato, eden). |
| 10 | Post Bridge alternative | /vs/post-bridge (retitled) | AlternativeTo first, a Reddit thread, then small vendors. |
| 11 | Postiz vs Post Bridge | new /compare/postiz-vs-post-bridge | Both vendors' own pages and a few thin blogs. PostJr already holds sourced facts for both and is a neutral third party here. |
| 12 | Buffer alternative with API; Buffer alternative for developers | /vs/buffer (retitled) | Plain "Buffer alternative" is out of reach. The developer variant returns zernio, postfast, social-api.ai, Ayrshare. |
| 13 | social media scheduler CLI; schedule posts from the command line | new /cli | posteverywhere, postctl.sh, socialclaw. Small sites. Needs the CLI to be installable by the public (unverified). |
| 14 | announce GitHub release on Bluesky and Mastodon; post release notes to Discord and X | new /guides/announce-github-releases | Results are single-network scripts, GitHub PRs and one small tool. Nothing covers all seven networks with one call. |
| 15 | auto plug; reply to your own post after N likes | new /guides/auto-reply-after-likes | Results are Tweet Hunter's help page, Circleboom and a script. All X only. PostJr does it on X, Bluesky and Mastodon. |
| 16 | schedule Telegram channel posts | /schedule-telegram-posts | Small vendors (postly, nuelink, robinreach). Medium odds. |
| 17 | schedule posts from ChatGPT | /agents#chatgpt for now | Crowded with vendor pages (Postiz, posteverywhere, xpost). Low odds; do not build a page until Search Console shows impressions. |
| 18 | social media scheduler for AI agents | / (home) | The title already says it. Blotato, Postiz and posteverywhere hold it; home competes on brand over time. |

Not worth a page now: "schedule Discord messages" and "schedule Slack messages" (results are in-app bots and Slack itself; the searcher wants a bot), "schedule LinkedIn posts" (no Company Pages), any Instagram, TikTok, Threads, YouTube or Pinterest query, and plain "Buffer alternative".

**Pages competing for one query**

- **/alternatives and the three /vs pages.** /alternatives is titled "Buffer, Postiz and Post Bridge Alternatives (2026)" and so claims all three "[X] alternative" queries that the /vs pages should own. Fix: each /vs page takes its "[X] alternative" query in the title; /alternatives becomes the hub with a title that names no single competitor query (3.5).
- **/ and /agents.** Both speak to "AI agent scheduler". Keep home on "social media scheduler for you and your AI agent" and move /agents to "MCP server". Do not put "MCP server" in the home title.
- **/agents and the new /mcp/[network] pages.** /agents keeps client setup (Claude, ChatGPT, Codex). A /mcp/[network] page holds only what differs for that network (how the account connects, the limits the check enforces, prompts, a sample result) and links to /agents for setup. No setup steps are repeated.
- **/schedule-threads-posts (the network) and "threads" the feature.** Titles such as "Schedule X Posts and Threads" are fine. Do not add a generic "thread scheduler" page.
- **/tools/character-counter and a Mastodon limits tool.** The counter keeps "social media character counter". The new tool is a server lookup, not a counter. Do not split the counter into one page per network: that result set already holds eight or more near-identical vendor tools per network.

## 3. Review of existing pages

### 3.1 Home (/)

Current title is good (55 characters). Keep it.

- H1 now: "Your social posts, handled. By you or your AI agent." It names no action and no network.
  Rewrite: **"Schedule your social posts yourself, or let your AI agent do it"**
- Lede now: "PostJr schedules and publishes your own posts to your social accounts: write once, pick the accounts, choose a time."
  Rewrite: **"PostJr publishes your posts to X, Bluesky, Mastodon, LinkedIn, Discord, Telegram and Slack at the time you choose. Write them in the calendar, or ask Claude, ChatGPT or Codex to. Every post is checked against each network's limits before it is saved."**
- Description now ends "by hand or your AI agent" (missing word).
  Rewrite: **"Schedule posts to X, Bluesky, Mastodon, LinkedIn, Discord, Telegram and Slack from one calendar, by hand or through your AI agent. 7 days free, from $29 a month."**
- "Fill it from your agent or the API. One calendar, however you fill it." says nothing checkable. Rewrite: **"Your agent uses the same API you do. It can check a post against each network's limits, schedule it, wait for it to publish, and delete it from the network. You can cut an agent's access in Settings at any time."**
- The two demo videos carry the proof and have no text. Add a three-line transcript under each (what was asked, what PostJr did, what appeared on the network).
- The page links to no comparison page from its body. Add one sentence above the FAQ: "See how PostJr compares with Buffer, Postiz and Post Bridge."

### 3.2 /agents (the page that matters most)

- Title now: "Connect Your AI Agent to PostJr: Claude, Codex, ChatGPT". This only matches someone who already chose PostJr.
  Rewrite: **"Social Media MCP Server for Claude, ChatGPT and Codex | PostJr"** (63 characters)
- H1 now: "Connect your AI agent to PostJr".
  Rewrite: **"Schedule social posts from Claude, ChatGPT or Codex"**
- Description rewrite: **"PostJr's MCP server lets Claude, ChatGPT or Codex schedule posts to X, Bluesky, Mastodon, LinkedIn, Discord, Telegram and Slack. Add app.postjr.com/mcp, sign in once, and ask."**
- First paragraph rewrite: **"PostJr is a social media scheduler with an MCP server. Add one address to Claude, Claude Code, Codex or ChatGPT, sign in once, and your agent can write, check, schedule, cancel and delete posts on X, Bluesky, Mastodon, LinkedIn, Discord, Telegram and Slack, on the same calendar you see."**
- Missing, and each is a fact an assistant can quote:
  1. **A table of the tools**, generated from `apps/worker/src/mcp.ts` at build time so it cannot drift: name, what it does, whether it changes anything. The server exposed about 50 tools in this session (`check_post`, `create_posts`, `wait_for_publications`, `delete_from_networks`, `create_review_link`, and so on). Competitors advertise "44 tools" and "53 tools"; PostJr states no count.
  2. **"What your agent cannot do"**: make or remove API keys (already stated), plus whatever else is true (billing changes, connecting accounts). Unverified beyond the first; read it from the code.
  3. **"How it stays safe"**: OAuth consent, per-agent revoke with approved and last-used dates, a check before save, a hold for client approval (`set_review_requirement`), idempotent creates.
  4. **A Questions block with FAQPage JSON-LD.** The page has none, while every network page does. Suggested questions: "Can Claude schedule posts to Bluesky and Mastodon?", "Can an agent publish without asking me?", "Which networks can the MCP server post to?", "Does the MCP server cost extra?", "How do I stop an agent?".
  5. **Links** to the seven live network pages, /features and /vs pages. The body links only to / and /pricing today.
- The Claude and ChatGPT steps describe other companies' menus and limits ("A free Claude plan can have one custom connector"). These go stale and I could not verify them. Date them the way the comparison pages do: "Steps checked on 14 November 2026."

### 3.3 /pricing

Title, H1 and description are good and specific. Keep them.

- "Every network, the calendar, API, command line and MCP server" and "All the networks" read as if TikTok and Instagram are included. Rewrite: **"All 7 live networks, and each new one when it opens, plus the calendar, API, command line and MCP server."**
- The trial limits (20 posts a day, X numbers start with the paid plan) appear only in a FAQ answer. Put one line under the plan cards: **"During the trial: up to 20 posts a day, and X post numbers start when your plan does."** A person who hits a hidden limit on day 2 cancels.
- "What no plan includes" says "It does not publish to Facebook" while the home page lists Facebook as coming soon. See 3.6.

### 3.4 Network pages

The limits tables are the best content on the site: exact, sourced from the product's own rules, and quotable. Keep the structure.

- Add one section to each of the seven live pages, from the template: **"From your agent"**, with one prompt for that network and a link to /agents. Example for Mastodon: *"Ask: 'Post this to my Mastodon account tomorrow at 9:00 and tell me if it is over my server's limit.' Your agent checks the post against your server's limits before it saves it."*
- /schedule-mastodon-posts. Title rewrite: **"Mastodon Post Scheduler for Any Server, With Threads | PostJr"**. The H1 stays. Add to the first paragraph: **"It works with any Mastodon server, and with servers that raise the 500-character limit."** Whether it works with Mastodon-compatible software (Pleroma, Akkoma, GoToSocial) is unverified; say so on the page either way, because that searcher asks it.
- /schedule-bluesky-posts. Title rewrite: **"Bluesky Post and Thread Scheduler | PostJr"**. Add a question to the FAQ: "Does PostJr work with a custom domain handle or my own PDS?" (answer from the product; unverified).
- "Publishes on time" appears on most pages with no number. Either state what the product does ("usually within a minute of the time you chose", if a receipt shows it) or drop "on time" and keep "publishes it at that time".
- The six coming-soon pages (TikTok, Threads, Instagram, YouTube Shorts, Pinterest, Reddit):
  - The TikTok, YouTube, Pinterest and Reddit descriptions are in the present tense: "Schedule Reddit posts with PostJr: pick the subreddit and flair ... it posts as you at the time you choose." A search snippet or an AI answer built from that says PostJr posts to Reddit. Use the wording the Threads and Instagram pages already use. Example: **"PostJr's Reddit support is built and waiting on Reddit's approval. Here is what it will check: the subreddit and flair, a 300-character title, text or one image."**
  - The Threads lede says "PostJr publishes to Threads at that time" before the notice. Rewrite: **"Threads support is built and waits for Meta's app review. Once it opens, you write once, choose a time, and PostJr publishes to Threads at that time."**
  - These pages keep the "Start for $0" button directly under a notice that the network does not work. Replace it on these six with an email field ("Tell me when Threads opens"). Without that, the pages cannot produce a signup that stays.
  - Remove FAQPage JSON-LD from these six until the network is live.

### 3.5 Comparison pages

Honest, dated and sourced. That is their strength and it should stay. Two problems: the titles, and the "Choose PostJr if" lines.

| Page | New title | New H1 |
|---|---|---|
| /vs/postiz | **Postiz Alternative: PostJr vs Postiz Compared (2026)** | PostJr vs Postiz: a hosted Postiz alternative |
| /vs/post-bridge | **Post Bridge Alternative: PostJr vs Post Bridge (2026)** | PostJr vs Post Bridge |
| /vs/buffer | **Buffer Alternative With API and MCP on Every Plan (2026)** | PostJr vs Buffer |
| /alternatives | **Social Media Schedulers Compared: PostJr, Buffer, Postiz, Post Bridge** | keep |

- /vs/postiz, "Choose PostJr if" now: "you want a smaller tool with three plans, a calendar that shows each network's version of a post, and an API that checks a post before saving it." Postiz has four plans at the same prices, so "three plans" argues nothing.
  Rewrite: **"Choose PostJr if you post mostly to X, Bluesky, Mastodon and LinkedIn, want every post checked against each network's limits before it is saved, by you or by your agent, and want to delete a published post from the network without leaving the calendar. PostJr does less than Postiz, and at 30 and 100 accounts it costs the same."**
- /vs/postiz, "API, webhooks and MCP" row: Postiz is credited with a command-line tool and PostJr is not, though PostJr has one. Add it.
- /vs/buffer, "Choose PostJr if you connect six or more accounts on X, Bluesky, Mastodon or LinkedIn" leaves out Discord, Telegram and Slack, the three networks where PostJr and Buffer differ most (Buffer lists none of the three in the row above it). Add them.
- /vs/buffer FAQ, "Which should I pick to schedule posts from an AI agent?": the answer says both have MCP and stops. Rewrite: **"Both have an MCP server. Buffer's is on every plan, the free one included. PostJr's agent can also check a post against each network's limits before saving it, wait for a post to publish and report the result, and delete a published post from the network. If you only need an agent to queue posts, Buffer's free plan does that."** (Check Buffer's tool list before publishing the last sentence; unverified.)
- Add a first-50-words verdict to each /vs page: one sentence on when the competitor wins, one on when PostJr does. The pages hold this in "Which one to choose", 400 words down.
- /alternatives is 385 words and adds nothing the three /vs pages lack. Once /compare/mcp-schedulers exists, link it from here as the fourth comparison.

### 3.6 Claims that are wrong, vague or unsupported

| Where | Claim | Problem |
|---|---|---|
| Home, /features, comparison pages vs /pricing, /features | "Facebook ... coming soon" and also "It does not publish to Facebook" / "No Facebook" | Two statements about one network. If the Facebook connection is not built, take it out of the coming-soon lists. The same check applies to Reddit: the site calls it built and waiting. |
| TikTok, YouTube, Pinterest, Reddit descriptions | Present-tense "Schedule ... with PostJr" | Reads as live. See 3.4. |
| /pricing plan cards | "Every network" | Includes networks that are not live. |
| /features | "No AI writing or image tools" and "writes alt text you can edit" | The MCP tool `describe_media` is "Suggest alt text for an image". If a model writes the alt text, say "suggests alt text with AI, which you can edit", and make the "no AI" line "No AI post writing or image generation". |
| /tools/character-counter | "every network PostJr supports" | The list holds six networks that are not live (the roast flagged this as fluff; it is the same error as the rows above). Rewrite: "on 13 networks". |
| Most pages | "publishes on time" | No measure given. |
| /agents | Claude and ChatGPT plan rules and menu names | Third-party facts with no check date. |
| /vs/postiz | PostJr row omits the command line | Undersells the product against a row that credits Postiz for the same thing. |
| /vs/postiz, /alternatives | "smaller tool", "small on purpose" | A choice the reader gets nothing from. Replace with the concrete things it does. |

## 4. Content and pages to add

Ordered by my estimate of signups per hour of work. That order is a judgment; nothing here has measured demand.

| # | Page | Query | What it has that current results lack | Effort |
|---|---|---|---|---|
| 1 | Rework /agents (3.2) | social media MCP server | A generated tool table, a "cannot do" list, safety facts, FAQ schema. Vendor pages in the results list networks and a tool count, not behavior. | 3 h, agent |
| 2 | Retitle the /vs pages, add verdicts, fix "Choose PostJr if" (3.5) | Postiz alternative; Post Bridge alternative | Dated sources and an honest "when the other one wins". Most results are listicles where the author's tool is first. | 2 h, agent |
| 3 | /compare/mcp-schedulers | which schedulers support MCP | Columns nobody publishes: can the agent check before saving, publish at once, delete from the network, wait for the result; sign-in method; price of access; check date and source per cell. Start with 8 tools PostJr can verify from public docs. Mark every cell not verified. | 6 h, agent drafts, owner checks sources |
| 4 | /tools/mastodon-server-limits | Mastodon server character limit | Type a server, see its real post length, media count and file size from the server's public instance endpoint. Counters in the results assume 500. Check that servers allow the browser request before building (unverified). | 4 h, agent |
| 5 | /mcp/mastodon, /mcp/bluesky, /mcp/telegram | [network] MCP server; schedule [network] posts from Claude | The network's own connect step (server sign-in, app password, bot), the limits the check enforces, three prompts, and a real result with a failure in it. Results today are generic templates. Build three; add Discord, Slack, X, LinkedIn only if Search Console shows impressions for these three. | 5 h for three, agent |
| 6 | /compare/postiz-vs-post-bridge | Postiz vs Post Bridge | A third party with sources for both. PostJr appears once, at the end. Reuses facts already in `compare-pages.ts`. | 2 h, agent |
| 7 | /guides/announce-github-releases | announce GitHub release on Bluesky, Mastodon, Discord | One workflow file that posts a release to all seven networks through the API with a key, and a second path through an agent. Results are single-network scripts. A published GitHub Action would also earn a Marketplace listing (owner decision). | 5 h, agent; owner publishes the Action |
| 8 | /guides/auto-reply-after-likes | auto plug; auto reply to own post after likes | The same on Bluesky and Mastodon, not only X, with the exact setting. State plainly that X numbers are not read during the trial. | 2 h, agent |
| 9 | /docs (API reference built from the OpenAPI file) | PostJr API; long-tail endpoint questions | app.postjr.com is noindex and its robots.txt blocks crawlers, so the API description is invisible to search and to AI crawlers. A static reference on postjr.com fixes that. | 6 h, agent |
| 10 | /cli | social media scheduler CLI | Install line, five commands, output. Only if the public can install it (unverified). | 2 h, agent |
| 11 | /changelog | brand and freshness | Dated entries give real `lastmod` values and tell an assistant the product is maintained. It is also the raw material PostJr posts with its own tool. | 1 h to set up, then owner |

Do not build: more creator playbooks (section 8), per-network character counter pages, a thread splitter (eight or more exist), or network-by-client page grids (7 networks times 4 clients is 28 near-identical pages on a domain with no authority).

## 5. Off-site: first links and mentions

The owner does all contact and submission. Ordered by value for the time.

**Already done (verified today):** the official MCP Registry lists `com.postjr/postjr` as active since 2026-11-15, and Glama has a page for it (glama.ai/mcp/connectors/com.postjr/postjr), which was the first result for "postjr" in my search.

1. **Claim the Glama listing** and fill in the description, then check the directories that copy from the registry (PulseMCP, mcp.directory) after a week and submit by hand to those that have not picked it up: mcpservers.org, Smithery, mcp.so, LobeHub, MCP Market, cursor.directory. One hour.
2. **Ask the roundup authors for a row.** The smartpoststudio.com table has a visible history of adding tools and correcting rows when a founder writes in (its notes say so, dated 29 October and 10 November 2026). Send the facts in the table's own columns: cost of access, whether the agent can publish at once. Do the same in the r/mcp thread "24 social media scheduling MCP servers verified" as a comment that says you are the maker (I could not open the thread; read its rules first). These lists are what the AI assistants quote.
3. **AlternativeTo:** add PostJr and mark it as an alternative to Buffer, Postiz and Post Bridge. AlternativeTo was the first result for "Post Bridge alternative". Then SaaSHub. Skip G2 and Capterra until there are customers who will write a review.
4. **The plugin repo.** github.com/jhomra21/postjr-plugins is public. Give it a README that opens with one sentence and a link to postjr.com/agents, add topics (`mcp`, `mcp-server`, `claude-code-plugin`, `social-media`), and submit it to the Claude Code plugin directories and the ChatGPT app directory. Then one pull request to the awesome-mcp-servers list, after reading its contributing rules.
5. **One honest build post on dev.to**, with the canonical address set to a copy on postjr.com. Three of the results for my MCP scheduling queries were dev.to posts by makers of small tools. The subject is what was learned letting an agent publish: why a check before save, why creates must be safe to retry, why per-agent revoke. No pitch beyond one link.
6. **Show HN**, once sections 3.2 and 3.5 are live, with the same angle and a way to try it. A card-required trial will be the first comment; decide beforehand whether to answer it or change it (section 8).
7. **Fediverse and Bluesky lists.** fedi.tips has a page on scheduling Mastodon posts that ranked second for "Mastodon post scheduler"; ask to be listed, with the server-limits fact. blueskydirectory.com lists utilities. Whether either accepts paid tools is unverified.
8. **Launch sites with a real audience:** Product Hunt (its alternatives pages rank; a listing puts PostJr on Typefully's and Buffer's), Peerlist, Uneed, DevHunt, Indie Hackers. One a week, not all at once.
9. **Stack showcases:** Cloudflare's, Effect's, Solid's, Better Auth's and Alchemy's community lists or Discord showcase channels, where they exist (unverified). A short note on what PostJr runs on is welcome there.
10. **PostJr's own accounts** on X, Bluesky, Mastodon and LinkedIn, run with PostJr, linked from the footer with `rel="me"` and listed in `sameAs` in the Organization JSON-LD (it has none today). A scheduler with no public posts looks unused. Also confirm the Mastodon app is registered with the name PostJr and the website https://postjr.com: Mastodon shows the posting app, with that link, on public posts (verify on a test post).

Skip: paid directory fast-tracks, AI-tool directories in bulk, design galleries, and any link exchange.

## 6. AI search

Assistants answer "which scheduler can my agent use" from three kinds of source: third-party lists, registry and directory entries, and vendor pages with plain facts. PostJr has the second, part of the third, and none of the first.

1. **Get into the lists** (5.2, 5.3). This matters more than anything on the site.
2. **Put the quotable facts on /agents** (3.2): the tool table, the networks, what it cannot do, the price ("in every plan, from $29 a month"), the sign-in method. Write each as a full sentence with "PostJr" as the subject so it survives being quoted alone.
3. **Remove what would be quoted wrongly:** the present-tense coming-soon descriptions, "every network", and the Facebook contradiction (3.6). `llms.txt` repeats those descriptions today, so an assistant reading it learns that PostJr schedules Reddit posts.
4. **Extend `llms.txt`** with three short blocks after the summary: "Publishes today" (the seven networks), "Not yet" (the coming-soon list and what is missing: inbox, team seats, LinkedIn Company Pages), and "What an agent can do" (the tool groups). Keep the page list.
5. **Make the API readable.** Serve the OpenAPI file and a reference under postjr.com (4.9). The app subdomain blocks crawlers, which is right for the app and wrong for the docs.
6. **Add FAQPage to /agents and a first-sentence verdict to each /vs page.** Retrieval favors the opening lines and question-shaped headings.
7. **Bing.** ChatGPT's search draws on Bing's index (my understanding; unverified for today). Bing Webmaster Tools is set up; also turn on IndexNow, which Cloudflare offers as Crawler Hints, so new pages are picked up the day they ship.
8. **Check by hand once a month.** Ask ChatGPT, Perplexity, Claude and Google the same 20 questions ("social media scheduler with MCP for Mastodon", "can Claude schedule Bluesky posts", "Postiz alternative with MCP"), and record which tools and which source pages are named in `docs/seo/ai-answers.md`. No paid tracker is needed at this size.

## 7. 30/60/90 day plan

**Days 1 to 30: fix what is shipped, get listed.**

| Who | Task |
|---|---|
| agent | Rework /agents (3.2). Retitle the /vs pages and /alternatives, add verdicts, rewrite the "Choose PostJr if" lines (3.5). |
| agent | Fix every row in 3.6. Rewrite the coming-soon descriptions and ledes, swap their start button for an email field, drop their FAQ schema. |
| agent | Home H1, lede and description (3.1). "From your agent" section on the seven live network pages. `llms.txt` blocks. `sameAs`. |
| owner | Claim Glama; submit to the other MCP directories; AlternativeTo and SaaSHub; README and topics on the plugin repo. |
| owner | Write to the smartpoststudio author; comment on the r/mcp thread. |
| owner | Open public PostJr accounts and post from them weekly. Decide the Facebook and Reddit wording. Decide on the trial (section 8). |
| owner | Search Console: URL Inspection on /, /agents, /pricing, /vs/postiz, /schedule-mastodon-posts. |

**Days 31 to 60: build the pages that can rank.**

| Who | Task |
|---|---|
| agent | /compare/mcp-schedulers, /tools/mastodon-server-limits, /mcp/mastodon, /mcp/bluesky, /mcp/telegram, /compare/postiz-vs-post-bridge. |
| agent | /docs from the OpenAPI file. /changelog. |
| owner | Verify every competitor cell in the MCP comparison against its source. dev.to build post. Show HN. fedi.tips and Bluesky directory requests. |
| owner | First monthly AI-answer check. Read Search Console at day 28: which pages have impressions, for which queries. |

**Days 61 to 90: follow the data.**

| Who | Task |
|---|---|
| agent | The two guides (GitHub releases, auto reply). /cli if public. More /mcp/[network] pages only where Search Console shows impressions. |
| agent | Re-read competitor sources and update the check date (roast row 10). |
| owner | Product Hunt and one launch site a week. Publish the GitHub Action if the guide gets use. The review-link footer credit (roast row 7). |
| owner | Pick the one page with the most impressions between positions 8 and 20 and put the next month's links and edits into it alone. Do not do this earlier; there is nothing to aim at yet. |

## 8. Where I disagree with the roast roadmap

1. **Its verdict is about hygiene; the limit is positioning and authority.** Rows 1 to 4 were correct and worth shipping. None changes whether PostJr is found. The roadmap does not mention that /agents is titled for existing users, has no FAQ schema and two body links, or that the comparison titles target queries nobody types.
2. **Row 6 (Ahrefs gap against buffer.com).** Not worth paying for. A new domain's referring-domain count is known, and the gap to Buffer is not actionable. Spend the time on section 5.
3. **Row 8 says the playbooks are "the only content that can earn links".** I think the opposite. They are about Justin Welsh, Lenny Rachitsky, a TikTok video and Buffer's data. They chase creator head terms held by large sites, they attract people who need Instagram and TikTok, which PostJr cannot serve, and two of the five are built on a competitor's research. Keep them, link them as the roadmap says, and write no more. The linkable content is the Mastodon limits tool, the MCP comparison and the build post.
4. **"What passed: programmatic."** The six coming-soon pages are a fifth of the site and cannot convert as built. Four of them describe the feature in the present tense in the text that search and AI answers quote. That is the same class of error as row 1 and should be in the revenue tier.
5. **Row 9 (an AI-visibility tool).** A monthly manual check of 20 questions is enough until there is something to measure.
6. **The character-counter wording is filed under fluff.** It belongs with the other "supports" errors in 3.6.
7. **Row 7 (review-link credit) is rated right but ranked too low.** It is the only loop that grows with use, alongside the Mastodon app credit in 5.10. Do it in the first 60 days.
8. **Not in the roadmap at all: the trial.** Every roundup has a "free plan" column, and Buffer's free plan includes MCP. A card before any use will cost more signups than any title fix gains. This is a product decision, not an SEO one, but it decides whether the traffic converts. One option that keeps the price: a trial with no card, limited to the 20 posts a day the trial already has.

## Owner checklist

Everything here is outside the site code or needs a decision. None of it was done.

### Decisions
- Facebook: the site now says "PostJr does not publish to Facebook" and no longer lists it as coming soon (no adapter exists in packages/providers). Confirm the wording, or tell me to restore it.
- Trial: unchanged (card required). The site says so.
- Coming-soon pages: Fable asked for a "tell me when it opens" email field. It needs a backend (the site CSP has form-action 'none'). Needs approval as an apps/worker task.
- Competitor cells on /compare/mcp-schedulers and /compare/postiz-vs-post-bridge come from each product's MCP page read on 18 Nov 2026. Anything not on those pages says "Not listed on the page we read". Re-read before a deploy if it is later than a few weeks.
- /cli page not built: public install of the postjr command is not verified. Say how it is installed and I will add it.
- /changelog not built.

### Product changes that need approval (agent tasks)
- Review-page footer credit link (apps/web).
- Register the Mastodon app name and website (apps/worker).
- Playbook copy at playbook-pages.ts still says "publish on time"; left alone.

### Off-site
- Submit to MCP and AI directories (Glama claim, Smithery, PulseMCP, awesome-mcp lists), AlternativeTo, Product Hunt-style listings.
- Outreach emails, Show HN, dev.to post, plugin-repo README.
- Publish the GitHub Action from /guides/announce-github-releases as its own repo.
- Search Console and Bing Webmaster: submit sitemap.xml; IndexNow.
- Public PostJr accounts, then add rel="me" and sameAs.
- Monthly AI-answer check, recorded in docs/seo/ai-answers.md.
- After deploy: confirm /tools/mastodon-server-limits sends its own CSP (the "! Content-Security-Policy" line removes the site-wide one on Cloudflare) and that the lookup works.
