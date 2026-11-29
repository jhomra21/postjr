# Daily SEO run for postjr.com

One change a day, and only one that a number below backs. If no number points at a change, the run records the numbers and ships nothing. Read `log.md` and `backlog.md` first; add one line to `log.md` at the end.

## 1. Read the data

All of it from the preview browser's default profile, which is signed in to Search Console as jhonra121@gmail.com (property `sc-domain:postjr.com`, which covers app.postjr.com too).

- **Performance**, last 28 days and last 3 months: clicks, impressions, average position; the Queries and Pages tabs.
  `https://search.google.com/search-console/performance/search-analytics?resource_id=sc-domain%3Apostjr.com&num_of_days=28`
- **Page indexing** (`/search-console/index`): the count and reason rows. The report lags by days; trust URL Inspection over it.
- **URL Inspection** for every sitemap URL not yet on Google. The `inspect?id=` address answers 404; type the URL into the "Inspect any URL" box on the overview and press Enter. "Request indexing" allows about 10 a day.
- **Links** (`/search-console/links`): external and internal totals.
- **The site's own numbers**: `bun run --cwd apps/site crawl` (words in main, links into each page, nearest duplicate).
- **Bing Webmaster Tools** (same Google sign-in) once a week.
- Once a week, `https://www.google.com/search?q=postjr` signed out of nothing in particular: which pages show, and what the AI Overview says PostJr is.
- Once a week, Bing Webmaster Tools > AI Performance: citations and grounding queries, which show when Copilot and Bing's AI answers cite a page.
- Once a week, ask ChatGPT (chatgpt.com, signed in) the buyer questions below and record who it cites: "best social media scheduler with an API", "Buffer alternative with MCP", "schedule posts from Claude", "schedule Bluesky and Mastodon posts", "Mastodon instance limits".

Record the numbers in `log.md` with the date, even on a day nothing ships.

## 2. Query filters (from the owner's bookmarks)

Run these in Performance > Add filter > Query > Custom (regex) once the 28-day report has 200 or more impressions; below that, Google hides most queries and the filters return nothing.

- Comparisons and alternatives (Jake Ward): `\b(vs|versus|compare|compared|comparing|comparisons?|alternatives?|competitors?|instead of|replacements?|better than|difference between|switch from|switching from)\b`. Positions 4 to 20 with impressions: improve the page that ranks, or give the comparison its own page.
- Long questions (Edward Sturm): `^(?:\S+\s+){7,}\S+$`. Each one is a question to answer on the page Google already shows for it.
- Questions: `^(who|what|why|when|where|how|which|can|does|do|is|are|should)\b`.

## 3. Pick the change

In this order, taking the first that the data supports:

1. A page in the sitemap that is not on Google, with a cause you can see (thin, duplicate, no links into it, blocked, wrong canonical). Fix the cause.
2. A query in positions 4 to 20 with impressions: the page that ranks answers it in its first two sentences, and its title says it.
3. A page with impressions and no clicks over 28 days, at position 10 or better: rewrite its title and description.
4. What Google or an AI answer says about PostJr that is wrong: state the fact plainly on the page that owns it.

Never change a page because a change "usually helps". Write the number that led to it in the commit message and in `log.md`.

## 4. Ship

`bun run check`, `bun run e2e` (all of it before a deploy), deploy, `bun run --cwd apps/site indexnow` after a site deploy, fetch the changed page live, commit. Drafts for outside sites (directories, X articles, outreach) go in `backlog.md` for the owner; the run never posts or submits anything itself.
