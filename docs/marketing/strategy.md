# Marketing strategy

A working plan for getting PostJr its first users. Revisit it every two weeks: update the numbers, strike what failed, and keep the claims ledger honest. Evidence behind every competitor fact is in [evidence-2026-11-12.md](evidence-2026-11-12.md).

Last updated: 2026-11-12.

## Decisions so far

- **Name: PostJr (postjr.com), pending checks.** "Post" says what it does, which is all Buffer, Postiz and Post Bridge need from their names too. The .com, .app and .io are unregistered (registry lookups, 2026-11-12). Before buying: search "PostJr" and "Post Jr" at USPTO and EUIPO (classes 9, 35, 42), and claim the X, Reddit, GitHub and npm handles while logged in. Risk: "junior" can read as "lesser". The answer is the story on the About page: JR are the maker's initials, and "junior" is the assistant that does the posting for you.
- **The founder stays optional.** The owner has an X account from about 2013 and an older Reddit account. Neither is required. The plan below works through the product's own accounts and listings first, and uses the owner's accounts only for credibility moments the owner chooses.
- **We say only what we can prove.** Every claim on the site, in a post or in a directory listing comes from the claims ledger below, with its evidence.

## Who we sell to first

Developers, indie founders and small teams who already use an AI agent (Claude, Cursor, ChatGPT, Codex) and want it to post for them across X, Bluesky, Threads, Instagram, Mastodon and TikTok. They judge a tool by its API and its agent tools before they ever open the app.

Not first: agencies needing approval chains at scale, social inboxes, analytics buyers. Those are Buffer's and Hootsuite's customers today.

## What we offer that the others do not (claims ledger)

Checked against Postiz source and docs, Buffer's developer docs and Post Bridge's API reference on 2026-11-12.

| Claim | Status | Evidence |
| --- | --- | --- |
| An agent can retry a create safely: the same request with the same client id never posts twice | Proven for PostJr. None found for the others: Postiz marks its create tool `idempotentHint: false`, Buffer's MCP guide says `create_post` has no idempotency key, Post Bridge's reference shows none | `e2e/specs/parity.spec.ts` replays a create on REST, MCP and the CLI; evidence file |
| A dry run: `check_post` returns each network's final text, length and problems without saving | Proven for PostJr. Postiz validates only while scheduling; Buffer and Post Bridge offer drafts, not a check | `e2e/specs/check-post.spec.ts` |
| One call waits until posts finish and returns their links or errors | Proven for PostJr (`wait_for_publications`, up to 25 s). Postiz and Buffer need polling; Post Bridge has a results endpoint but no wait | `e2e/specs/wait.spec.ts` |
| The API, MCP server and CLI give the same answers | Proven for PostJr by a test that runs one flow through all three | `e2e/specs/parity.spec.ts` |
| A publish whose result is lost is marked unconfirmed and can be resolved, never silently retried | Proven for PostJr | `e2e/specs/failures.spec.ts`, `restart.spec.ts` |
| Cheap for agents: 32 tools described in about 7,900 tokens; five common jobs in 10 calls and about 3,100 tokens | Measured for PostJr only (commit 22f49cf). **Not yet measured for anyone else, so no "cheaper than X" claim** | `e2e/results/agent-bench.json`, `agent-bench.spec.ts` |

What we must not claim:
- More tools than Postiz (Postiz has 23 in source, Buffer 17, Post Bridge 16; we have 32, but count is not quality).
- That competitors lack delete, upload from a URL, drafts or recovery. They have them.
- More networks. Postiz lists about 27; we have 6.
- Analytics or AI image and video. Buffer, Post Bridge and Postiz have analytics tools; we have none.

### Closing the benchmark gap

To say "uses fewer tokens than Buffer/Postiz/Post Bridge", run the same five jobs against each one with the official MCP client and count bytes the same way (`agent-bench.spec.ts`). Buffer and Post Bridge need an account each (Buffer's free plan includes the API); Postiz can run self-hosted. Publish the script and the raw results with the page, so anyone can rerun it. Until then the benchmark page shows only our own numbers and the method.

## Channels, in order

Ranked by how much they need the owner personally, least first.

### 1. Agent directories (no founder needed)

People looking for an agent tool search these, and Postiz's largest non-founder traffic came from GitHub and listings.
1. Official MCP registry (`mcp-publisher publish`, remote server entry). Still marked preview.
2. Glama: copies the official registry; add `glama.json` to claim the listing and get a score badge.
3. awesome-mcp-servers on GitHub (97.7k stars): pull request, needs the Glama badge first. Remote-only servers go in awesome-remote-mcp-servers.
4. cursor.directory, and Claude's and ChatGPT's connector directories when we qualify.
5. Skip PulseMCP (not taking new servers). MCP Market only on its free queue.

Each listing uses the same three-line description drawn from the claims ledger.

### 2. Pages that answer searches (no founder needed)

- Comparison pages: "Buffer MCP vs PostJr", "Postiz alternative", "Post Bridge alternative". Factual tables, sourced, dated, and fair about what they do better. Post Bridge already ranks its own page for "best social media scheduling API".
- Agent recipes: "Schedule a week of posts from Claude Code", "Post to X, Bluesky and Threads from Cursor". Each is a copy-paste setup that ends in a working post.
- The benchmark page, once competitors are measured.
- Free tools that rank and lead to sign-up: per-network character counter and preview (we already compute this for `check_post`), thread splitter.

### 3. Open source on GitHub

Postiz got about 10% of its referrals from GitHub. A public repository, if the licence decision (docs/product-and-business.md) lands on AGPL-3.0, makes PostJr listable on openalternative.co and self-hosting lists, and lets people check our claims in the code. Decide before launch; it changes every channel above.

### 4. Reddit (owner's existing account, or a disclosed product account)

Rules checked only through secondary sources; read each sidebar before posting.
- Go: r/SideProject (launch posts welcome), r/ClaudeAI ("showcase your project in a way that helps educate"), r/indiehackers (one post per product, Self Promotion flair), r/selfhosted (New Project megathread, and only if the repo is public).
- No: r/SaaS (may ban scheduling tools outright), r/marketing, r/Entrepreneur.
- Unchecked: r/mcp, r/socialmedia.

The posts that work are useful on their own: "How I let Claude post for me without double-posting" teaches the retry problem and mentions the tool once, with disclosure. Answer scheduler questions in comments without links unless asked. An aged personal account is trusted more than a new brand account; the owner decides which to use.

### 5. Launch days

Product Hunt (Postiz: 1,212 upvotes) and Show HN, together, once channels 1–3 exist so visitors have somewhere to go. Show HN needs a person; the owner can post without becoming the face of the product afterwards.

### 6. The owner's X account (optional)

Postiz and Post Bridge grew mostly through their founders posting near-daily. We are betting we can grow without that. If growth stalls after the listings and pages are live, the cheapest extra step is a product account on X that posts its own scheduled updates through PostJr, with the owner's account only quoting the launch.

## Pricing to test

From docs/product-and-business.md and docs/product/launch-decisions.md (2026-11-13): one plan, $29/month for six accounts with the API, and a 7-day trial. Team at $49 is not offered at launch. Competitors (re-check before publishing): Postiz $29–$99, Post Bridge $39 for 15 accounts with API and MCP, Buffer free plan then about $5 per channel, Publer's MCP only on Business. Agent access on every plan is table stakes, so it is not a pricing lever.

## What we measure

Each two-week review records:
- Visitors and sign-ups by channel (directory, search page, GitHub, Reddit post).
- Sign-up to first published post, and the share that connects an agent (first MCP or API call).
- Directory listings live, and their rank for "social media" searches inside each directory.
- Reddit posts: kept or removed by moderators, votes, comments, sign-ups.
- Paying workspaces. Billing is built (`docs/billing.md`) and turns on when the Stripe keys are set.

## Next steps

1. Owner: trademark searches, buy postjr.com if clear, claim handles.
2. Decide the licence (AGPL-3.0 is the current default hypothesis).
3. Publish to the official MCP registry and Glama; write the three-line listing text.
4. Run the competitor benchmark (needs a Buffer and a Post Bridge account) and publish it with its script.
5. Write two comparison pages and two agent recipes.
6. First Reddit post in r/SideProject or r/ClaudeAI after steps 3–5 exist.

## Review log

- 2026-11-12: first version. Name PostJr pending checks; directories first; Reddit second; founder optional.
