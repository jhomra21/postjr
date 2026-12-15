# PostJr SEO and growth review (2026-12-15)

Reviewer: Fable, as strategist. A plan, no code changed. Sources: docs/seo (log, backlog, keywords, my 2026-11-18 review), docs/directories, and live fetches today. Search Console numbers are from log.md, not pulled again by me.

## Two corrections to the brief

- **PostJr is in ChatGPT's plugin directory.** Approved Nov 30, public since Dec 1 (docs/directories/chatgpt.md). I fetched the listing today and it answers with "Install plugin".
- **PostJr was submitted to Claude's directory on Nov 15** and was still "In review" on Dec 1. That is 30 days, against 18 for the submitter you quote. Today mcptop finds no "postjr" among 20,833 Claude connectors (checked). The status email to mcp-review@anthropic.com was drafted Dec 1; whether it was sent is unverified.

So the directory channel is not untried. One listing has been live for two weeks and nobody has measured it.

## 1. Verdict

**Is there improvement?** In search, a little, and none that matters. Impressions went from 21 (28 days to Nov 25) to 126 (to Dec 13). The "Nov baseline of 114" is the Dec 12 figure, not November's. But about 28 of the 126 are app.postjr.com, a page we want out of Google, and several queries are misspellings of other brands ("postgrain", "posjt", "bridge post"). One non-brand query has real demand: "mastodon instance limits", 8 impressions at position 34. Clicks: 0. Average position got worse only because more pages now show deep in results. In AI answers there is no improvement: 0 of 88 on Dec 6, 0 of 8 today.

**Should we expect more yet?** No. The site is about five weeks old in Google, has 4 linking domains (one gives 35 of 40 links), and a third of the sitemap is under five days old. A domain like that does not rank for anything contested in 30 days. Zero clicks is the expected result, not a sign the pages are bad.

**Bets that look wrong in hindsight:**

1. **Pages instead of links.** The sitemap grew from 42 to 59 URLs while linking domains stayed at 4. My November review said "no authority" was limit number two, then I gave the off-site list to the owner and the on-site list to the agent. The agent's list shipped the same day. The owner's list mostly slipped three weeks (first outreach Dec 10; no Show HN, no dev.to post, no Product Hunt). That split was my mistake: the work that mattered had no one doing it daily.
2. **The daily "one change per AI answer" loop.** Twenty runs edited pages to match prompts PostJr lost. No engine cited any of them. Brave, which Claude searches with, held 8 of 50 pages on Dec 13. Rewording a page that is not in the index and has no links cannot change an answer.
3. **Pages I advised against were built anyway:** five per-network character counters (27 to 28% shared text) and another playbook on Dec 14. They may still earn impressions, but they are unproven and add to the same problem.
4. **G2, Capterra, GetApp with 0 reviews.** Harmless, and no use until a customer writes one.
5. **I underrated AI app directories.** I filed them as item 4 of "off-site links". They are a distribution channel, not a link source.
6. **The card-required trial is still unchanged.** I flagged it on Nov 18. It now sits between every directory install and a first post.

What worked from the November review: /tools/mastodon-server-limits is the only page with a real query (41 impressions). The /agents and /vs retitles are live and indexed but show 1 to 2 impressions each, so no verdict yet.

## 2. Next 30 days, ranked

**1. Measure the ChatGPT listing.**
Why: live 14 days, the only directory data we own. Action: from D1, count OAuth clients by name (ChatGPT, Claude, other), accounts created through them, accounts that connected a network, trials started, paid. Exclude the owner and the reviewer. Who: agent. Cost: $0. Number: non-owner accounts with an agent grant since Dec 1. If it is 0, a listing alone does nothing and item 3 moves to the top.

**2. Unblock the Claude review.**
Why: 30 days in review; Postiz credits Claude with the most installs (a vendor's claim). Action: owner opens claude.ai/directory/manage, reads the status and any reviewer note, sends the drafted email. Agent checks the reviewer workspace still signs in and all 53 tools list. Who: owner (his Claude account), agent prepares. Cost: $0. Number: listed, and found on mcptop, by Jan 5.

**3. Decide the trial for people arriving from an agent.**
Why: "remove every step between finding and installing" (Postiz); Buffer's free plan includes MCP; today the path is install, sign up, enter a card, connect a network, then post. Action: owner picks one: no card for 7 days with the existing 20 posts a day cap and X excluded (X costs us per post), or keep the card. Agent builds it. Who: owner decides, agent builds. Cost: some abuse risk, bounded by the cap. Number: share of new accounts that schedule a first post (baseline from item 1).

**4. Fix Glama, then open the awesome-remote-mcp-servers pull request.**
Why: Glama shows PostJr as "Unhealthy, last two health checks failed" (checked today) and unclaimed; the list requires a healthy Glama connector, and PostJr is not in its README (checked today). /agents already links Glama. Action: claim the listing, add a test profile, open the prepared PR from a GitHub account that starred the repo. Who: owner signs in, agent prepares. Cost: $0. Number: Glama healthy; PR merged; one new linking domain.

**5. Submit the next directories in one sitting.**
Why: fields are already written in docs/directories/more-directories.md; new directories rank early entrants. Action: Grok Bot and Cursor form, Gemini Connected Apps interest form, a Gemini CLI extension repo, Composio partnership form, Anthropic's Claude Code plugin form, Meta Muse. All reuse the reviewer workspace from item 2. Who: owner submits (identity), agent fills and builds the repo. Cost: $0. Number: 4 of 6 accepted or in review by Jan 14.

**6. Get into the pages the assistants cite.**
Why: 20 days of saved answers in docs/seo/aeo/daily hold every cited URL; five emails went out Dec 10 with no reply known. Action: agent builds a sheet of cited pages by count, drafts one follow-up to the five and ten new requests to the most cited pages that list rivals. Owner sends, and messages il.ly on X. Who: agent drafts, owner sends. Cost: $0; paying for a place is the owner's call. Number: 2 inclusions; PostJr named in 2 of 48 answers in the next full rotation.

**7. Pay AlternativeTo's $25 priority review.**
Why: it ranked first for "Post Bridge alternative" in November; the free queue holds thousands; the PostJr page returns 404 today (checked). Who: owner pays. Cost: $25. Number: page live in a week; one linking domain; referral visits.

**8. One launch in the week of Jan 5.**
Why: 4 linking domains is the binding limit and nothing else here adds more than a few. Action: Show HN with the build story (check before save, safe retries, per-agent revoke), then Product Hunt the week after. Do it after item 3 is decided, since the card will be the first comment. Who: owner posts under his name, agent drafts. Cost: $0. Number: linking domains from 4 to 15; sign-ups in launch week.

**9. Answer cited Reddit threads as the maker.**
Why: Reddit holds top spots for most searches in keywords.md, and docs/seo/aeo/fixes/reddit.md already lists threads. Action: five answers that solve the question and say "I make PostJr". Who: owner. Cost: $0. Number: referral visits from reddit.com; mentions in AI answers.

**10. Cut the daily run to weekly, and fix its measurement.**
Why: daily numbers do not move at this size, and the Claude check runs with PostJr's connector on, which contaminated several answers. Action: weekly Search Console read including the new AI impressions report; the 24 prompts every two weeks from an account with no connector. Who: agent. Cost: $0. Number: agent days moved to items 1 to 6.

## 3. Stop

- **New pages.** Freeze at 59 until there are 15 linking domains or 500 impressions in 28 days. Exception: one page for a query already showing impressions between positions 8 and 30.
- **Daily page edits aimed at one AI prompt.**
- **Daily "Request indexing".** Google will crawl the new pages. Check weekly.
- **Bulk directory submissions.** 283 submissions for 42 mostly low-value links is poor pay. Keep to directories that users install from, or that assistants cite.
- **Paid placements with no evidence:** mcp.so ($69), mcptop sponsorship ($199 a month), G2 paid plans.
- **More playbooks and more YouTube videos.** Three silent videos have 0 views. Make another only when a buyer question has no demo.

## 4. AI app directories as a channel

**Assessment:** the best bet available, and weaker for PostJr than for Postiz. A listing is a row among 21,518 Claude connectors (1,117 joined today, per mcptop). Postiz, with 28 networks, an open-source following and $6M ARR, sits at #584. Claude's order is by popularity, so PostJr starts at the bottom and climbs only through installs that come from somewhere else: lists, launches, Reddit. Treat directories as the place demand converts, not the place it starts. Postiz's figures are a vendor's claims.

**Change first:**

1. **Sign-up friction** (item 3). This matters more than any listing.
2. **Attribution.** Record which client registered each grant, so each directory has an install count. Whether the data already allows this is unverified.
3. **The empty first run.** A new account has no network connected. Check that tools answer with a link to connect one, not a bare error (unverified).
4. **The listing line.** ChatGPT's reads "Schedule social posts", the same as every rival. Say what differs: checks each post against the network's limits, Bluesky and Mastodon included.
5. **Shorten `create_post`'s 5,000-character description,** an open risk in docs/directories/claude.md.
6. **Keep the scans healthy.** OpenAI's daily scan broke once on Dec 2 and Glama's is failing now. Add both to the weekly check.

**Risks:** weeks of review with no reply; a rejection that needs tool changes; mainstream users who want Instagram, TikTok or Facebook and leave; free trials abused for spam posting.

**Order:** measure ChatGPT, unblock Claude, fix sign-up, then Grok and Cursor, the Gemini interest form and CLI extension, Composio, Muse. Perplexity, Mistral and Manus have no public form; the custom-connector steps on /agents are enough for now.

## Not verified

Sign-up, trial and customer counts; today's Claude review status; today's Search Console figures (taken from log.md); Postiz's numbers; whether PostJr shows in ChatGPT's in-app directory search.
