# SEO research and plan

Written 2026-11-14. Competitor facts come from their public pages, fetched on that date. Prices and features change, so the `/vs/*` and `/alternatives` pages carry the same date.

## What the three competitors do

### Postiz (https://postiz.com)

- Sitemap: an index (https://postiz.com/sitemap.xml) pointing at `sitemap-0.xml` and `sitemap-posts.xml`. Most entries carry a `lastmod`.
- Page types, from the sitemap:
  - one page per network (`/channels/<network>`, about 30);
  - one page per rival (`/alternatives/<tool>`, about 40);
  - a pairwise matrix (`/compare/<a>/<b>`, thousands of URLs);
  - programmatic free tools per network (`/tools/<network>-character-counter`, font, bio, name, hashtag, photo resizer and more, about 19 networks times 10 tools);
  - agent pages (`/<agent>/<network>` for Claude Code, Codex and others), `/mcp`, `/agent`, `/pricing`, `/blog`, `/news`.
- Titles: home "Postiz: The Agentic Social Media Scheduling Platform"; pricing "Postiz Pricing: Plans from $29/month with AI Agents, MCP and API"; channel "Schedule BlueSky Posts & Publish Faster | Postiz"; compare "Postiz vs. Buffer (2026): Features, Pricing and Channels | Postiz"; tool "X (Twitter) Character Counter – Live 280 / 4,000 Limit Checker".
- JSON-LD: Organization, WebSite, WebPage, SoftwareApplication with AggregateOffer (home), FAQPage (home, pricing, mcp), BreadcrumbList (pricing, compare, alternatives), WebApplication with Offer (tools).
- robots.txt: allows everything except `/redirect`, names the AI crawlers (GPTBot, ClaudeBot, PerplexityBot and others) in their own groups, and points to `/llms.txt` and `/llms-full.txt`.
- No hreflang. Pages are heavy: home 317 KB of HTML, pricing 276 KB, compare 261 KB, alternatives 335 KB, with a first byte at 0.2 to 0.4 s.
- Pricing on its own page: Standard $29 (5 channels), Team $39, Pro $49, Ultimate $99; 7-day trial; open source, self-hostable.

### Post Bridge (https://www.post-bridge.com)

- Sitemap lists about 110 URLs plus `pseo-sitemap.xml`: per-network pages, `/<rival>-alternative` pages and `/best-*` lists, agent pages (`/claude-code`, `/mcp`, `/agents`), free tools (carousel splitter, handle checkers, caption generator), growth guides and about 50 blog posts.
- Every sitemap entry says `changefreq daily`, the same `lastmod` and `priority 0.7`. That tells a crawler nothing.
- robots.txt allows all, blocks `/admin /api /blocked`, sets `Content-Signal: search=yes, ai-input=yes, ai-train=yes`, lists three sitemaps and publishes `llms.txt`.
- Titles: "Bluesky Post Scheduler - Schedule Bluesky Posts | PostBridge"; "Buffer Alternative — Post Bridge vs Buffer (2026)".
- JSON-LD on every page: Organization, SoftwareApplication, Offer, Person; FAQPage on alternative and tool pages; BlogPosting and BreadcrumbList on the blog.
- HTML 108 to 292 KB, first byte 0.27 to 0.54 s. No hreflang. The site shows user counts and testimonials, which PostJr will not copy.

### Buffer (https://buffer.com)

- Eight sitemaps (root plus es, fr, de, it, nl, pt, resources). The root has about 300 URLs, all `monthly` and `priority 1.0` with one `lastmod`.
- Page types: one page per network, `/pricing`, `/transparent-pricing`, a `/compare` hub linking to `/resources/buffer-vs-<x>/`, about 100 free tools, a social media glossary of about 100 terms (including a character counter), integrations (Claude, ChatGPT, Zapier), `/mcp`, `/api`, templates, benchmarks and a large blog.
- Localized sitemaps exist, but the home page has no `hreflang` links in the HTML.
- Titles: "Buffer: Social media management for everyone"; "Schedule Your X Posts with Buffer | Expand Your Reach"; "Buffer MCP Server: The Social Media MCP for AI Agents".
- JSON-LD is thin: Organization and Person on most pages, FAQPage on network pages, tools and `/mcp`. No SoftwareApplication on the home page.
- Publishes a machine-readable `/pricing.md`. HTML 112 to 200 KB (blog 788 KB), first byte 0.17 to 0.32 s.

### What they share

1. One landing page per network, a page per rival, a pricing page and free tools. Programmatic tools are the cheapest way each of them earns long-tail traffic.
2. An AI and agent angle: MCP pages, `llms.txt`, agent-named pages.
3. Heavy HTML (100 to 335 KB) and uniform sitemap metadata.
4. Rich snippets are patchy. Only Postiz has a real SoftwareApplication with offers on the home page.
5. None use hreflang correctly, and all are English-led, so hreflang is not a gap we need to close.

I did not run Lighthouse against their pages, so there is no measured speed comparison. The HTML sizes and first-byte times above are what I measured with plain fetches.

## Where PostJr can beat them

- **Speed.** Static HTML of a few KB per page, one CSS file, no framework. Every page scores 100 on performance in the table below.
- **Honest pricing.** One plan, $29, shown the same on every page and in the Offer markup. The comparison pages cite each rival's own page and say what PostJr lacks.
- **Agent and API angle.** One API serves the browser, CLI and agents (MCP at `/mcp`, OpenAPI). `/agents` documents setup for Claude, ChatGPT and Codex, and `llms.txt` lists the pages.
- **Free tool from real code.** The character counter imports `rulesFor` from `packages/domain`, the same limits the app enforces, so the counter cannot drift from the product.
- **Clean sitemap.** Only canonical 200 pages, a real `lastmod`, no invented `changefreq` or `priority`.
- **Complete markup.** Organization, WebSite, WebPage, SoftwareApplication with Offer, FAQPage only where the FAQ is visible, BreadcrumbList on subpages.

## What was built

| Area | Change |
| --- | --- |
| Build | Pages are TypeScript in `apps/site/src`; `apps/site/build.ts` renders `apps/site/dist` with shared header, footer and head, content-hashed CSS and JS URLs, `sitemap.xml`, `robots.txt`, `llms.txt`, `404.html`. |
| Pages | Home, features, pricing, agents, seven network pages, character counter, alternatives, vs Buffer, vs Postiz, vs Post Bridge. |
| Head | Unique title and description, canonical, robots, Open Graph and Twitter cards, per-page 1200x630 card, favicon, apple-touch-icon, manifest. |
| Headers | Immutable cache for fonts, hashed CSS and JS; week cache for images; strict CSP with `connect-src 'self'` (without it Lighthouse could not fetch robots.txt). |
| App host | `apps/web/index.html` has noindex, canonical to `https://postjr.com/` and a generic card; `X-Robots-Tag: noindex, nofollow` in `_headers`; `robots.txt` lets link-preview bots read `/review/`. |
| Checks | `e2e/specs/seo.spec.ts` and `apps/site/lighthouse.ts`. |

## Lighthouse (mobile, simulated slow 4G, local static server, 2026-11-14)

Run with `bun run --cwd apps/site build` then `bun run --cwd apps/site lighthouse`. The raw reports are in `e2e/results/seo/`. These are local numbers; production, with Cloudflare in front, was not measured.

| Page | Performance | Accessibility | Best practices | SEO | LCP | CLS | TBT |
| --- | --- | --- | --- | --- | --- | --- | --- |
| / | 100 | 100 | 100 | 100 | 1.1 s | 0 | 0 ms |
| /features | 100 | 100 | 100 | 100 | 0.9 s | 0 | 0 ms |
| /pricing | 100 | 100 | 100 | 100 | 0.8 s | 0 | 0 ms |
| /agents | 100 | 100 | 100 | 100 | 0.8 s | 0 | 30 ms |
| /schedule-x-posts | 100 | 100 | 100 | 100 | 1.0 s | 0 | 0 ms |
| /schedule-bluesky-posts | 100 | 100 | 100 | 100 | 0.9 s | 0 | 0 ms |
| /schedule-mastodon-posts | 100 | 100 | 100 | 100 | 0.9 s | 0 | 0 ms |
| /schedule-linkedin-posts | 100 | 100 | 100 | 100 | 0.9 s | 0 | 0 ms |
| /schedule-tiktok-posts | 100 | 100 | 100 | 100 | 0.9 s | 0 | 0 ms |
| /schedule-threads-posts | 100 | 100 | 100 | 100 | 0.9 s | 0 | 0 ms |
| /schedule-instagram-posts | 100 | 100 | 100 | 100 | 0.9 s | 0 | 0 ms |
| /tools/character-counter | 100 | 100 | 100 | 100 | 0.9 s | 0.001 | 0 ms |
| /alternatives | 100 | 100 | 100 | 100 | 0.8 s | 0 | 0 ms |
| /vs/buffer | 100 | 100 | 100 | 100 | 0.8 s | 0 | 0 ms |
| /vs/postiz | 100 | 100 | 100 | 100 | 0.8 s | 0 | 0 ms |
| /vs/post-bridge | 100 | 100 | 100 | 100 | 0.8 s | 0 | 0 ms |

## Prioritized plan

Done in this change: everything in "What was built".

Next, in order:

1. **Submit `https://postjr.com/sitemap.xml`** in Google Search Console and Bing Webmaster Tools after the first deploy. Verify the domain by DNS.
2. **Re-run the comparison pages every quarter.** Their facts are dated; stale numbers are the main risk of honest comparison pages.
3. **Post preview tool** (`/tools/post-preview`), reusing the app's preview components. Not built.
4. **More free tools** from the same domain rules, one per network where a limit differs (image size checker, thread splitter). Postiz and Buffer win long-tail traffic this way.
5. **Changelog and a few how-to articles** written from real product behavior (scheduling threads, recurring posts, client review links). Not built; no blog yet.
6. **Per-review-link Open Graph tags.** Needs a Worker route for `/review/:token`; today a pasted review link shows a generic card, which is also the safe choice for private content.
7. **Facebook, YouTube and Pinterest pages** only once adapters exist. Do not publish a page for a network PostJr cannot post to.
8. hreflang and translations: skip until there is a second language.

## Things I could not verify

- Production behavior (Cloudflare caching, `_headers` on the deployed Worker, Lighthouse against the live site).
- Whether LinkedIn is switched on in production. The repo has the adapter and the pages list it as live; the earlier home page and `launch-decisions.md` did not.
- Threads and Instagram pages say "coming soon" because the code waits on Meta app review (`META_APPS_LIVE`).
- Competitor facts are from public pages on 2026-11-14. Post Bridge's page says Postiz's $29 plan has 5 channels and 400 posts; Postiz's own page says unlimited posts. PostJr's pages use Postiz's own page.
- Google's treatment of the structured data (rich results) needs the Rich Results Test on the deployed URLs.
