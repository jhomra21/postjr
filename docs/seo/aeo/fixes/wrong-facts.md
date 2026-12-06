# Wrong facts: correction requests and blog edits

Drafts only. Nothing here was sent or edited. Checked 2026-12-06.

## (a) Third-party corrections

### inite.ai

Page: https://inite.ai/en/atlas/postjr.com. The card says it was checked on Dec 1, 2026, and the price was read on Nov 15, 2026.

What is wrong today:

- The price says "From $29/mo" and "Paid plans start at $29/mo". It shows no tiers and no yearly prices.
- "For" says "individuals scheduling their own social posts across up to six accounts". Only Starter stops at 6. Pro takes 30 and Agency takes 100.

Use the card itself to send a fix. https://inite.ai/en/atlas/method says anyone can suggest a fix on any card with the page that shows it, a person checks it, and an owner can claim a card. The card has "Suggest a fix" links on "For" and "Price". I found no email address. Use the form, not email.

Text to paste into "Suggest a fix: Price":

> PostJr has three plans: Starter is $29 a month for up to 6 accounts, Pro $49 for up to 30, and Agency $99 for up to 100. Yearly prices are $279, $470 and $950. The 7-day trial needs a card and is charged on day 7. There is no free plan. Source: https://postjr.com/pricing

Text for "Suggest a fix: For":

> People scheduling their own social posts, with plans for 6, 30 or 100 connected accounts, by hand or through an AI agent. Source: https://postjr.com/pricing

### agentready.co

Page: https://agentready.co/connectors/postjr

No request needed. The page now says 53 tools and lists them: 21 read, 13 change and 19 destructive. The audit saw 48. The count at https://postjr.com/llms.txt is 53. The old figure survives only in the ChatGPT answer from before, so a rerun should show it gone.

I found no contact route. The fetched page has no contact link, and searches returned other companies' sites. If the count regresses, look for a contact link in the page footer in a browser.

One note. This page offers "Add to Cursor" and "Add to VS Code" buttons. Those are its own buttons, not claims on a PostJr page. They may feed the Cursor and VS Code answer.

## (b) The owner's blog post

Page: https://juanrmb.pages.dev/blog/postjr

Done on 2026-12-06. The edits below, minus the unverified claims, are in commit 20cb521 of astro-ramon-blog, with an `updatedDate`. The tables stay as a record of what changed.

What I found. I read the live post today. It does not list webhooks, recurring posts, analytics, a GitHub-release guide or review links as gaps. It does not mention any of them. ChatGPT probably read the silence as a gap. The fix is to add them. If an older version of the post said "gaps", I cannot see it.

### Sentences to change

| # | Now | Problem | Replace with |
|---|---|---|---|
| 1 | "TikTok, Threads, Instagram, and Pinterest are listed as coming soon while each network reviews the app." | The site says built, and that connecting opens once each network approves the app. "Coming soon" says unbuilt | "TikTok, Threads, Instagram and Pinterest are built. Connecting an account opens once each network approves PostJr's app. PostJr does not publish to Facebook." |
| 2 | "**MCP** lives at `/mcp`. Claude, Claude Code, Codex, ChatGPT, and Cursor connect with the URL and a browser sign-in, without an API key." | No PostJr page names Cursor. No full address. No tool count | "**MCP** lives at `https://app.postjr.com/mcp` and has 53 tools. Claude, Claude Code, Codex and ChatGPT connect with that address and a browser sign-in, without an API key." |
| 3 | Stack table row: "MCP: Agent access from Claude, ChatGPT, Codex, and Cursor" | Same Cursor claim | "MCP: Agent access from Claude, Claude Code, Codex and ChatGPT" |
| 4 | "**REST** lives at `/v1`, described by an OpenAPI file." | Scripts need API keys, and a link helps | "**REST** lives at `/v1`, described by an OpenAPI file at https://postjr.com/openapi.json. Scripts use API keys." |
| 5 | "Try PostJr at postjr.com: 7 days free, then plans start at $29 a month." | Hides the tiers and the card | "Try PostJr at postjr.com. Starter is $29 a month for up to 6 accounts, Pro $49 for 30, Agency $99 for 100. Yearly is $279, $470 and $950. The trial lasts 7 days, needs a card and is charged on day 7. There is no free plan." |

### Sentences to add

Add this after the networks list, so no one reads the silence as a gap.

> Every plan includes webhooks, daily, weekly or monthly recurring posts, threads on X, Bluesky, Mastodon, Discord and Slack, and review links, so a client can comment, approve or ask for changes without an account. Analytics cover X, Bluesky and Mastodon. PostJr can turn RSS or Atom feed items into drafts. A guide for announcing GitHub releases is at https://postjr.com/guides/announce-github-releases.

Add this one near the end:

> PostJr has no team seats, no inbox for comments, no AI post writing and no LinkedIn Company Pages. It posts only to personal LinkedIn profiles.

Each sentence above is on https://postjr.com/pricing, /features, /agents or /llms.txt. The GitHub guide I took from the audit's competitors.md and did not reopen. Open it before you publish.

### Claims the live site does or does not back

| Claim in the post | Verdict |
|---|---|
| Cursor | Not backed. No postjr.com page names Cursor. /agents names Claude, Claude Code, Codex, ChatGPT, Perplexity, Mistral Le Chat and Manus |
| VS Code | The post does not say it. No PostJr page says it. The claim ChatGPT made came from elsewhere, likely agentready's button |
| Passkey sign-in | Backed only by https://postjr.com/privacy ("Passkeys are kept as their public keys"). Features and pricing do not say it |
| Google and GitHub sign-in | Backed only by /privacy ("If you sign in with Google or GitHub") |
| Password sign-in | Backed by /privacy, which says the password is kept as a keyed hash of a key your browser derives |
| Webhooks, recurring posts, analytics, review links | All live. The post just does not say so. See "Sentences to add" |
| "Each tool maps to one endpoint" | I did not check this against a PostJr page. Keep it only if it holds in the code |
| "Shows each network's result on the queue page the moment it lands" | Not on any page I read. Keep it only if you have tested it |

After you edit, add an "Updated" date to the post, so a crawler can tell which version is current.
