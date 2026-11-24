# SEO roast roadmap: postjr.com (2026-11-18)

Verdict: Crawlers can reach every page and read every price. What was left was copy that claimed things that are not live, plan numbers typed in more than one place, and comparison pages that sit two links deep.

Sources: live `curl.exe` checks on 2026-11-18, the generator in apps/site, and the built output. No Search Console, Ahrefs or DataForSEO data was available, so nothing below states a traffic, ranking or backlink number.

| # | Tier | Issue | Revenue impact | Fix | Owner | Status |
|---|---|---|---|---|---|---|
| 1 | REVENUE | Features page said you can write a thread on Threads and first comments on Instagram, and the Buffer comparison row said the same. Both networks are coming soon. | A visitor who picks PostJr for Threads or Instagram finds it does not work, and the trial is lost on a broken promise. | Both now list the networks that send threads today: X, Bluesky, Mastodon, Discord and Slack (the domain's `THREADS` set). | agent | fixed in this change |
| 2 | REVENUE | Plan prices and account counts typed in the pricing title, description, share-card text, h1, home page, llms.txt, three comparison tables, the alternatives table, comparison FAQs and the agents page. `PLANS` was the only copy that was supposed to exist. | A price change would leave a different price in llms.txt and in Google's snippet than on the pricing page; AI answers quote whichever they read first. | All of those now read `PLANS` and `TRIAL_DAYS`, through `PRICE` and `PLAN_PRICES` in apps/site/src/plans.ts. The agents page takes the price line from `PRICE_TEXT` through a placeholder. Output text is unchanged today. | agent | fixed in this change |
| 3 | REVENUE | /vs/buffer, /vs/postiz and /vs/post-bridge had 2 contextual links in each (the skill's bar is 3). The pricing page named only /alternatives. | Comparison pages are the pages that catch "X alternative" searches, and they were the least linked. | The pricing page's "What no plan includes" section now links to all three. Each now has 3. | agent | fixed in this change |
| 4 | REVENUE | The price line under every call to action (`PRICE_TEXT`) named "Three plans" with no link. | A reader at the Start button who wants the plan list had to find the header link. | "Three plans" now links to /pricing from every network, comparison, counter and agents page. | agent | fixed in this change |
| 5 | REVENUE | No Search Console, so no page is confirmed indexed and no query is known. | The 31 pages could be unindexed or ranking page 3 and nobody would know. | Verify the domain in Search Console and Bing Webmaster Tools, submit https://postjr.com/sitemap.xml, run URL Inspection on /, /pricing, /vs/buffer, /alternatives and /schedule-x-posts, and read the Performance report after 28 days. | owner | done 2026-11-18 (sitemap); baseline in search-console-2026-11-24.md; read Performance again after 2026-12-22 |
| 6 | COMPOUNDING | No backlink data. The skill's check needs DR, referring domains and competitor clean domains. | Unknown. This is the likely limit for "Buffer alternative" and "schedule X posts". | With Ahrefs: pull referring domains for postjr.com, buffer.com and postiz.com, count dofollow in-content domains with referring page traffic, and put the gap in this table. Without it: list the sites already linked from playbooks and ask those authors for a mention (the owner contacts, not an agent). | owner | next |
| 7 | COMPOUNDING | No product backlink loop. Review links (app.postjr.com/review/...) are noindex and carry no PostJr attribution; no badge, no embed. | Every client who approves a post through a review link sees PostJr and nothing sends them to postjr.com. | Add a "Scheduled with PostJr" brand link to the review page footer. It stays noindex; the value is the visitor, not the link equity. Needs a product change in apps/web, so not done here. | owner | next |
| 8 | COMPOUNDING | Playbooks have 1 or 2 contextual links in each and none points to a network or pricing page. | The playbooks are the only content that can earn links; they do not pass anything to /pricing or the network pages. | Add one link per playbook to the network page it discusses and one to /pricing where it mentions cost. Needs a read of each playbook, which the e2e word count (900 to 1,400) also constrains. | agent | done 2026-11-24: each playbook links a network page; pricing links were left out where the text does not talk about cost |
| 9 | COMPOUNDING | Search Console and AI-search tracking absent: no way to see whether ChatGPT, Perplexity or Claude cite /pricing. | Cannot tell whether the llms.txt and plain-text pricing work. | With DataForSEO or an AI-visibility tool: query 20 prompts such as "social media scheduler with MCP" and record which domains are cited. | owner | next |
| 10 | COMPOUNDING | Compare pages state competitor prices dated 2026-11-14. They go stale. | A wrong competitor price on a page that is meant to be trusted costs the click and the link. | Re-read the sources on the schedule in the page ("Checked ..."), then change `CHECKED` in apps/site/src/page.ts. Some sentences compare a competitor's fixed number with PostJr's (Postiz FAQ "Both charge $49 for 30"), and those stay typed. | agent | next |

## What passed

| Check | Result |
|---|---|
| 1a robots.txt | `User-agent: *`, `Allow: /`, sitemap line. Nothing blocked. app.postjr.com blocks everything except link-preview bots on /review/, and serves `x-robots-tag: noindex, nofollow`. |
| 1b locales | One locale, no hreflang. Pass. |
| 1c SafeSearch | No user media on the site. Pass. |
| 1d soft 404 | `/no-such-page-xyz` returns 404 with `noindex` and no canonical. |
| 2 programmatic | 31 pages are hand-listed, not templated rows. No thin result pages, no ID slugs, no search URLs. Counts in H1, FAQ and llms.txt come from one constant after fix 2. |
| 3 layout | Pages are server-rendered text with a start button in the header and the first section. Not measured at 1366x768 in this run; the e2e screenshots cover 1440 and 390. The free character counter works without an account. |
| 5 AI crawlers | `curl.exe -A GPTBot https://postjr.com/pricing` returns the prices as text ($29, $49, $99, $279, $470, $950). The pricing page has `SoftwareApplication` with six `Offer`s from `PLANS`. No 403. |
| 6 money pages | All in the sitemap. Canonical is the page's own address. http and www redirect once (301). `/pricing/` redirects (307) to `/pricing`. |

## Fluff (ignore until the rows above ship)

- The character-counter lede says "every network PostJr supports" while the list includes coming-soon networks. It is a limits counter, but "supports" can be read as "publishes to".
- All sitemap `lastmod` values are the same git date; they are right, only uninformative.
- `dateModified` in WebPage JSON-LD is the site-wide date, not the page's.

## Verification commands

```powershell
curl.exe -s https://postjr.com/robots.txt
curl.exe -s https://postjr.com/sitemap.xml
curl.exe -s -o NUL -w "%{http_code}" https://postjr.com/no-such-page-xyz        # 404
curl.exe -s https://postjr.com/llms.txt                                           # plan line matches /pricing
curl.exe -sI http://postjr.com/pricing                                            # 301 to https
curl.exe -sI https://www.postjr.com/pricing                                       # 301 to postjr.com
curl.exe -s -A GPTBot https://postjr.com/pricing | Select-String '\$29'         # price in the HTML
curl.exe -s https://postjr.com/features | Select-String 'Discord and Slack'       # after deploy: no Threads claim
curl.exe -s https://postjr.com/vs/buffer | Select-String 'Mastodon, Discord'      # after deploy
bun run --cwd apps/site build
bun run check
bun run e2e specs/site.spec.ts specs/seo.spec.ts
```

Rows 1 to 4 are in the repo and reach postjr.com on the next site deploy.
