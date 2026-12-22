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
- **AI answers, every run** (the method is the openaeo audit in `aeo/report.md`, 2026-12-06 baseline: PostJr named in 0 of 88 answers). Ask 4 questions from `aeo/prompts.md`, in order, taking up where the last run stopped (the last line of `aeo/daily.csv` names the last id; after p24 start again at p01), so the 24 come round every 6 runs. Ask each on two engines, in the preview browser's default profile:
  - Open each question in a new address (add `&r=<id>`), because navigating to the same address does not start a new chat. Not `&q=`: both sites put its value into the composer.
  - Type with the composer cleared, and check it holds only the question before pressing Enter.
  - ChatGPT: first turn memory off (Settings > Personalization > Enable memory), since memory and the connected PostJr app otherwise answer the owner instead of a buyer, and turn it back on after the last question. `https://chatgpt.com/?temporary-chat=true`, model 6.2 Medium. Type into `.ProseMirror`, press Enter, wait until the stop button is gone and the answer stops growing. The answer is the text of `main` after "ChatGPT said:"; its links are the `a[href]` in `main` (answers no longer carry `data-message-author-role`).
  - Claude: `https://claude.ai/new?incognito`, Opus 5.6 Medium (this file said Opus 5.5 until 2026-12-21, and the baseline in `aeo/report.md` was measured on it); it searches the web on its own. The owner's account has the PostJr connector on, and Claude then says "You already have PostJr connected": that is not a mention. Count PostJr only when the answer names it as an option it found. Open each question in a new tab: navigating an open chat to another `/new` address keeps the old chat on screen. Type into `.ProseMirror`; the answer is the last `[data-testid="assistant-message"]`, done when its `data-is-streaming` is `false`.
  - For each answer add one row to `aeo/daily.csv`: `date,engine,id,named,cited,recommended,first_pick`, where named means "PostJr" is in the answer, cited means a postjr.com link is in it, and recommended means it tells the reader to use PostJr. Keep the answer and its links in `aeo/daily/<date>-<engine>.json`.
  - Any answer that names or cites PostJr: read it for wrong facts against `aeo/accuracy.md` and the live site. A wrong fact is change 4 below. A first pick that is a brand not in `aeo/brand.json` goes in `backlog.md` for the next full audit.
  - Every 4 weeks, and after a change meant to move AI answers (a new comparison page, a directory listing going live), run the full audit again with the openaeo skill on the same prompts and `brand.json`, and write the new numbers under the old ones in `aeo/report.md`.

Record the numbers in `log.md` with the date, even on a day nothing ships.

## 2. Query filters (from the owner's bookmarks)

Run these in Performance > Add filter > Query > Custom (regex) once the 28-day report has 200 or more impressions; below that, Google hides most queries and the filters return nothing.

- Comparisons and alternatives (Jake Ward): `\b(vs|versus|compare|compared|comparing|comparisons?|alternatives?|competitors?|instead of|replacements?|better than|difference between|switch from|switching from)\b`. Positions 4 to 20 with impressions: improve the page that ranks, or give the comparison its own page.
- Long questions (Edward Sturm): `^(?:\S+\s+){7,}\S+$`. Each one is a question to answer on the page Google already shows for it.
- Questions: `^(who|what|why|when|where|how|which|can|does|do|is|are|should)\b`.

### Until the 28-day report reaches 200 impressions: Google autocomplete and Brave

Search Console shows too few queries for the filters above (13 queries in 3 months on 2026-12-14), so take buyer searches from Google itself. Keep the list in `docs/seo/keywords.md`.

- Once a week, fetch Google's suggestions for each seed in `keywords.md`: `https://suggestqueries.google.com/complete/search?client=firefox&hl=en&gl=us&q=<seed>`. Add each new suggestion that a PostJr page could answer, with the date first seen.
- For each search in the list without a checked date, search it on Brave (`https://search.brave.com/search?q=<query>&source=web`) and note the top domains. A search where small sites, Reddit or YouTube hold the top spots is winnable; one owned by the network itself, Buffer or Hootsuite is not, for now.
- Rule 7 below uses this list.

## 3. Pick the change

In this order, taking the first that the data supports:

1. A page in the sitemap that is not on Google, with a cause you can see (thin, duplicate, no links into it, blocked, wrong canonical). Fix the cause.
2. A query in positions 4 to 20 with impressions: the page that ranks answers it in its first two sentences, and its title says it.
3. A page with impressions and no clicks over 28 days, at position 10 or better: rewrite its title and description.
4. What Google or an AI answer says about PostJr that is wrong: state the fact plainly on the page that owns it.
5. A buyer question from `aeo/prompts.md` that PostJr lost, including when the engine recommended another product. Losing is the normal case, not a reason to skip. Open the pages the answer cited and sort each one:
   - **Own:** a page on postjr.com should answer the question and does not, or answers it worse than the cited page. That includes a "best X" or "X alternatives" list, the kind of page engines cite most (buffer.com, zernio.com, oneupapp.io). Write the missing page or fix the weak one.
   - **Claim:** a directory or profile PostJr can list itself on (AlternativeTo, G2, Product Hunt). Draft the listing in `backlog.md`.
   - **Earn:** a third-party list, review or Reddit thread that skips PostJr. Draft the request or the reply in `backlog.md`, naming the page and its contact.
   - **Contest:** a page that says something wrong about PostJr. Draft the correction in `backlog.md`.
   Ship the Own fix if there is one; otherwise the drafts are the day's change. A loss with no cited pages counts toward 6 below.
6. Once a week, search Brave for `site:postjr.com` (Claude searches with Brave). Every sitemap URL Brave lacks goes in `backlog.md` for the owner to submit at `https://search.brave.com/submit-url`.
7. A winnable search from `keywords.md` that no PostJr page answers, or that a page answers only below its first two sentences: give it a page whose title holds the search's words, or answer it first on the page that owns it.

Never change a page because a change "usually helps". Write the number that led to it in the commit message and in `log.md`.

## 4. Ship

`bun run check`, `bun run e2e` (all of it before a deploy), deploy, `bun run --cwd apps/site indexnow` after a site deploy, fetch the changed page live, commit. Drafts for outside sites (directories, X articles, outreach) go in `backlog.md` for the owner; the run never posts or submits anything itself.
