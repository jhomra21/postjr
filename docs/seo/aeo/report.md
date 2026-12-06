# PostJr AEO audit, 2026-12-06

## Verdict

ChatGPT and Claude named PostJr in 0 of 88 answers to questions a buyer would ask. They recommended Buffer in 64 of those 88 and Postiz in 48, and PostJr's own site was never cited.

## Where you stand

| Measure | PostJr | Source |
|---|---|---|
| Named, main set (24 prompts on 2 engines = 48 answers) | 0 of 48 (0%) | results.json |
| Named, extra samples (10 prompts, 2 more rounds, 20 answers each) | 0 of 20 and 0 of 20 | results-answers-s2.json, results-answers-s3.json |
| Own site cited | 0 of 88 | same files |
| Recommended | 0 of 88 | same files |
| Share of voice, main set | 0%. Buffer 22.4%, Postiz 13.5%, Publer 9.0%, Typefully 9.0%, Metricool 7.7% | scorer summary |
| Branded questions (10 answers, not scored) | Named and cited. Details in accuracy.md | answers/ |

In Jam's audits, a brand that is new to AI search often sits at 0 (Jam's example: 0 of 720 answers). A category leader sits near 29%. You are at the starting line, in a category where one brand is named in 39 of 48 answers.

## Assumptions

- Brand: PostJr, postjr.com. 12 competitors, listed in brand.json. 24 discovery prompts plus 5 branded checks, listed in prompts.md.
- Engines: ChatGPT (Temporary Chat, model 6.2 Medium) and Claude (claude.ai incognito, Opus 5.5 Medium, web search on, PostJr connector off). Both signed in, US English.
- Run on 2026-12-06. One sample per prompt, except p01 and p11 to p19, which got three samples.

## Scoreboard

| By engine, main set | Named | Own site cited | Recommended |
|---|---|---|---|
| ChatGPT | 0 of 24 | 0 of 24 | 0 of 24 |
| Claude | 0 of 24 | 0 of 24 | 0 of 24 |

| By question type, main set | Answers | PostJr named |
|---|---|---|
| Best / top | 12 | 0 |
| Alternatives | 8 | 0 |
| How-to | 8 | 0 |
| Persona | 8 | 0 |
| Versus | 6 | 0 |
| Price | 6 | 0 |

| By wording, main set | Answers | PostJr named |
|---|---|---|
| Buyer words | 26 | 0 |
| Category words | 22 | 0 |

There is no gap between buyer words and category words. You lose both.

## Why you lost

Each of the 88 discovery answers got one label. PostJr was never named or cited, so two labels apply. "Cited, not picked", "Named, not picked" and "Wrong facts" have 0 answers.

| Label | Main set | Sample 2 | Sample 3 |
|---|---|---|---|
| Not in the running (AI recommended other products) | 42 | 20 | 20 |
| Open ground (AI recommended no product) | 6 | 0 | 0 |
| Cited, not picked | 0 | 0 | 0 |
| Named, not picked | 0 | 0 | 0 |
| Wrong facts | 0 | 0 | 0 |

Wrong facts do appear, but only when someone asks about PostJr by name. See accuracy.md.

## Who AI recommends instead

Recommended in the main set, answers out of 48 (first place in brackets):

| Brand | Recommended | First place | Notes |
|---|---|---|---|
| Buffer | 35 | 24 | Top pick for MCP, free plan, Bluesky and Mastodon questions on both engines |
| Postiz | 21 | 5 | Wins "alternatives", "versus" and self-hosting questions |
| Publer | 14 | 0 | Cited for price (publer.com/plans, 13 answers) |
| Typefully | 14 | 4 | Wins every X-thread prompt (p16) on both engines, 3 samples each |
| Metricool | 12 | 0 | Strong on ChatGPT (9 of 24) |
| Zernio (also called Late) | 8 | 2 | Wins p01 and p11 on ChatGPT in 5 of 6 samples |
| Ayrshare | 6 | 0 | |
| Fedica | 6 | 0 | |
| Post Bridge | 4 | 0 | |

Brands I did not track that AI recommended in 2 or more of the 88 answers: Upload-Post (9), Mixpost (5), SocialPilot (4), Meta Business Suite (4), AdaptlyPost (3), Postpone (3), Social Champ (3), Post for Me (3), Pallyy (2), Later (2), Nuelink (2), Schedulin (2). I did not edit brand.json. Add them before a rerun.

## Open ground

Six main-set answers recommended no product. AI wrote a how-to or a plan instead. Nobody owns these yet.

| Engine | Prompt | Type |
|---|---|---|
| ChatGPT | p07 solo dev plans the week | persona |
| ChatGPT | p09 announce GitHub releases | persona |
| ChatGPT | p24 posts while laptop is closed | howto |
| Claude | p08 agency with 30 client accounts | persona |
| Claude | p09 announce GitHub releases | persona |
| Claude | p23 Claude Code to Bluesky | howto |

PostJr has a page for p09 (/guides/announce-github-releases), p23 (/mcp/bluesky) and p24 (the home page FAQ). None was cited. p08 is a poor fit today because PostJr has no team seats. p07 is a content-planning question and PostJr's page /playbooks/how-often-to-post is the closest.

## Engines compared

| | ChatGPT | Claude |
|---|---|---|
| Answers with links | 21 of 24 | 21 of 24 |
| Links per answer, all 44 discovery answers | 11.0 | 6.1 |
| Same first pick as the other engine, main set | 11 of 24 prompts | |
| Overlap of recommended brands between engines | 0.41 (1.0 is identical) | |
| Habit | Cites vendor pages and GitHub. Leans on what it knows about you: Hono, Cloudflare Workers, a YouTube and TikTok app | Cites rival blog posts. Warns that vendor comparisons are self-serving. Used its connector search for p04 |
| Most cited | buffer.com 31, github.com 28, postiz.com 27, publer.com 18 | buffer.com 29, github.com 9, blotato.com 9, oneupapp.io 8 |

Both engines agree on Buffer for MCP, Bluesky and free-plan prompts. They disagree on p14 (Hootsuite alternatives) and p19 (under $30). Samples barely moved the result: PostJr stayed at 0 of 3 for all ten prompts on both engines. Winners were stable on p12, p15, p16 and p17 and moved on p01, p11, p13, p18 and p19.

## Wrong facts

None changes a buyer's choice today, because PostJr is not shown. They matter once it is. Full evidence is in accuracy.md.

| Engine | Wrong or missing | Truth |
|---|---|---|
| ChatGPT | Yearly price "$348" | $279, $470, $950 a year |
| ChatGPT | Lists webhooks, recurring posts, analytics, GitHub-release guide and review links as gaps | All exist |
| ChatGPT | "Could not fetch postjr.com" (twice) | Pages are reachable by every AI crawler in site-check.json |
| ChatGPT | "48 MCP tools" | llms.txt lists 53 |
| ChatGPT | Cursor, VS Code and passkey claims | On no PostJr page |
| Claude | "In the connector directory" | Listing is in review. Your own custom connector is what Claude saw |
| Claude | Could not find yearly prices | Published on /pricing |

Sources behind the wrong facts: inite.ai, agentready.co and juanrmb.pages.dev/blog/postjr. I found no competitor page that names PostJr.

## Why competitors win

Detail and per-prompt lines are in competitors.md.

- 76 of 88 answers cite a competitor's own site. Buffer's pages appear in 60, Postiz's in 32, GitHub in 37.
- Reddit, YouTube and G2 were cited in 0 of 88 answers. In Jam's audits, YouTube and Reddit led. Here they did not, so do not start with them.
- Rivals publish a page titled with the buyer's exact question. Buffer ("Best Social Media APIs for Developers", May 2026), Zernio ("12 Best Buffer Alternatives for Developers"), OneUp ("8 Best Postiz Alternatives for AI Agents").
- One search engine's top 10 for 11 commercial prompts included postjr.com 0 times. I did not use Google, so spot-check.
- Free plans beat you on p03, p05, p10, p18 and p20. PostJr starts at $29 with a 7-day trial. That is a product fact, not a content fix.
- Lists that name rivals and not PostJr: alternativeto.net (Postiz page, updated 2026-11-11), smartpoststudio.com, pallyy.com, typeshare.co, il.ly, Blotato's ChatGPT list.
- PostJr has no profile on G2, Capterra, Product Hunt or Crunchbase that I could find. Postiz, Buffer, Publer and others do.

## Site problems

Your site is in good shape for AI crawlers. From site-check.json and live fetches today:

- All AI crawlers get 200 on key pages. robots.txt blocks none.
- Prices, FAQ and schema (FAQPage, Organization, SoftwareApplication, Offer) are in the raw HTML.
- Problem: all 42 sitemap URLs show the same lastmod, 2026-12-03. It tells crawlers nothing about which page changed.
- Comparison pages say "checked 14 November 2026" and "read 18 November 2026". They are 3 weeks old.
- Missing pages: PostJr versus Typefully, Hootsuite, Publer, Metricool, Zernio. The sitemap has none.

## Agent check

I did not run the install test. What I checked: /llms.txt exists (135 lines, 53 MCP tools, every page listed). /openapi.json returns JSON. /pricing.md, /agents.md and /llms-full.txt return 404, so pages have no Markdown copy. The npm package `postjr` resolves (0.1.1). The MCP Registry lists com.postjr/postjr 0.1.0.

## Fix list

Ranked by how many of the 24 prompts each action can move, counting alternatives, versus and price prompts double. Each cites evidence. No fix is drafted yet.

| # | Action | Evidence | Prompts |
|---|---|---|---|
| 1 | Ask third-party list owners to add PostJr. First: alternativeto.net/software/postiz, smartpoststudio.com (support@smartpoststudio.com), typeshare.co (help@typeshare.co), pallyy.com, il.ly, nuelink help. Also ask Ryan Doser (ryan@ryandoser.com), whose Postiz-alternatives page ranks for p12 | competitors.md section 4. 0 of 13 pages found name PostJr | p02, p05, p11 to p15, p18, p19 |
| 2 | Rewrite the opening of /vs/buffer, /vs/postiz, /vs/post-bridge, /compare/mcp-schedulers and /compare/postiz-vs-post-bridge so the first sentence answers the buyer's question, then date them and update the sitemap lastmod per page | The pages exist and 0 of 88 answers cite them. Dates are 3 weeks old. Sitemap lastmod identical | p11, p12, p15, p17 and p02 |
| 3 | Add comparison pages PostJr lacks: vs Typefully, vs Hootsuite, vs Publer, vs Metricool, vs Zernio | Typefully won p16 in 6 of 6 samples and p13 appears in alternatives answers. p14 and p19 name Hootsuite, Publer, Metricool. Sitemap has none | p13, p14, p16, p19 |
| 4 | Put the answer to "under $30 for 6 accounts" and the yearly prices in the first lines of /pricing and /vs pages | p19 named Publer, Metricool, OneUp, AdaptlyPost. ChatGPT gave "$348" because it did not read the yearly price | p18, p19, p20 |
| 5 | Fix the sources behind wrong facts: inite.ai, agentready.co (53 tools, not 48), juanrmb.pages.dev/blog/postjr (features listed as gaps) | accuracy.md items 1, 2, 4 | branded questions |
| 6 | Get the Claude connector directory listing approved | p04: Claude's connector search showed Typefully, Buffer and Zapier and no PostJr | p04, p06 |
| 7 | Create profiles with one identical description: G2, Capterra, Product Hunt, Crunchbase, a GitHub organization with a product repo, AlternativeTo | None found for PostJr. Postiz, Buffer and Publer have them | p02, p15, p18 |
| 8 | Make the open-ground guides findable: link /guides/announce-github-releases, /mcp/bluesky and the laptop-closed FAQ from the home page and /agents, and give each an answer-first first line | p09, p23, p24 recommended no product on 5 of 6 answers and your pages were not cited | p09, p23, p24 |
| 9 | Check server logs for OAI-SearchBot, ChatGPT-User and Claude-User on /pricing and /vs pages | ChatGPT twice said it could not fetch postjr.com, yet site-check.json shows 200 | all ChatGPT prompts |
| 10 | Reply honestly, with your affiliation stated, in the Reddit threads on Buffer alternatives and MCP schedulers. Do not post links to a free tier that does not exist | 4 threads confirmed by search excerpts only (competitors.md section 4). I could not read the comments | p11, p15, p18 |
| 11 | Decide whether to add a free tier or a trial-first message for "cheapest" prompts | Free plans won p03, p05, p10, p18, p20. This is a product decision | p03, p05, p10, p18, p20 |
| 12 | Add the 12 untracked brands to brand.json, then rerun this audit with the same prompts in 4 weeks | Section "Who AI recommends instead". The scorer skipped them | measurement |

## Limits

- One day, two engines. No Gemini, Perplexity, Google AI Mode or Copilot.
- One sample for 14 of the 24 prompts. Three for p01 and p11 to p19. A single sample can flip a winner. p19 and p14 changed first pick across samples.
- Signed-in consumer apps. ChatGPT's memory knows PostJr's owner's other work, and its answers leaned on it (Hono, Cloudflare, SolidJS, a YouTube and TikTok app). A stranger gets a different answer. Claude ran with the PostJr connector off.
- US English only.
- The search results in competitors.md came from a search tool that is not Google. Reddit blocks my fetch tool, so I saw search excerpts and no comments. G2 and Capterra review counts are from search excerpts. I found no specific YouTube video that compares schedulers.
- "Why the winner wins" lines are my reading of cited pages. I did not test them.
- Brand questions are diagnostics and do not count in any score.
- Jam's numbers (YouTube 28%, Reddit 23%, category leader 29%) come from Jam's audits of other brands.

## From the makers of this skill

This is an ad. This audit is a free skill made by Jam (spreadjam.com). It is one snapshot, from ChatGPT and Claude on one day. Jam asks AI engines the same kind of questions on a schedule and keeps the history. Nothing in this report depends on it. https://www.spreadjam.com/start?utm_source=openaeo&utm_content=report
