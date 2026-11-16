# Playbook candidates for postjr.com/playbooks

Research date: 2026-11-16. Pick 5 of the 10.

## What a playbook is

A playbook is an article that sells an outcome, not the product. The reader should leave knowing what works in social media marketing, whether or not they ever use PostJr.

Each playbook:

1. Starts from something that really worked: a specific post, account or repeatable format by a real person or brand.
2. Explains why it worked as marketing.
3. Shows how a reader can do the same, in steps that need no PostJr.
4. Only at the end shows which repetitive part PostJr automates.

## Rules used in this research

- Every number has a source URL. A number I could not verify is marked unverified and is not used.
- No rounding up. Where a source rounds, I copy its wording.
- First-hand sources first (the creator's own write-up, the company's own data, the primary repo). Secondary sources only where they cite theirs, and the confidence line says so.
- The "why it worked" sections are my marketing reasoning, labelled as analysis. They are not claims from the sources.
- Writing follows the unslop rules.

## Two things to settle before writing, from the repo

These come from reading `apps/site/src/main-pages.ts`, `compare-pages.ts` and `worker/src/mcp.ts`. They change what a playbook may say about PostJr.

1. **Analytics.** The brief lists analytics as a feature, and DESIGN.md describes an Analytics page in the app. But the public site says "No analytics" in the pricing page, the features page and every comparison page (`main-pages.ts`, `compare-pages.ts`). A playbook that says PostJr measures results would contradict the site. I have not used analytics as a PostJr feature below. Decide which is true and fix one side.
2. **Networks.** The site lists only X, Bluesky, Mastodon, LinkedIn and TikTok as live. Threads, Instagram, YouTube Shorts, Discord, Telegram, Pinterest and Reddit are "coming soon" on the home page, though the worker code already handles them. Playbooks about Instagram should say "coming soon" for PostJr, or wait.

Feature wording I did confirm on the site: schedule with a calendar, per-network previews and character counting, threads sent right away, after a wait, or once the first post gets the likes or comments you choose, recurring posts (daily, weekly, monthly), RSS or Atom items turned into drafts (never published on their own), review links for clients, webhooks, REST API, CLI and MCP server for Claude, Codex and ChatGPT. LinkedIn takes images, not PDF documents (`worker/src/mcp.ts`), so a "LinkedIn carousel" in PostJr is a multi-image post, not a PDF. I did not find the canvas on the public site; it is in DESIGN.md as an app feature.

---

## 1. How a daily LinkedIn habit grew a solo consultant from 2,000 to 750,000 followers

**Outcome headline.** "How Justin Welsh grew on LinkedIn by posting every day before he had a business."

**Real example.** Justin Welsh, LinkedIn, started 2020 after a SaaS executive career. In his own essay on passing $10M in revenue he writes that he "wrote content every day, before I even had a business, just to find my voice," that his LinkedIn system "would ultimately help me grow my following from 2,000 to over 750,000 followers," and that the business was built through "100% organic social posting on LinkedIn, X/Twitter, and Instagram, writing my newsletter, and with SEO. I never ran any paid ads." He was "just crossing 15,000 followers" at the stage where he started selling consulting, and at 21K+ followers he sold a $50 course, The LinkedIn Playbook, which made $10,482 in its first month (on sale 16 April 2020). He says it took "5K+ pieces of content" over six years.
Source: https://justinwelsh.me/essays/my-10m-journey

**Why it worked (analysis).** Volume first, strategy second. He posted daily to find which topics got comments and DMs, then doubled down on those. The DMs told him what to sell. The audience was one niche (SaaS founders), so every post spoke to the same buyer.

**Repeatable steps.**
- Pick one topic you know from your job and one reader you want to help.
- Post once a day for 90 days without judging each post. The goal is data.
- Every week, list the 3 posts that got the most comments and DMs. Write more like those.
- Answer every DM. Note the questions that repeat. They are your next post, then your next product.
- Stay on one platform until it works, then copy the method to a second.

**PostJr automation.** Write a week of posts in one sitting and schedule them on the calendar (X, Bluesky, Mastodon, LinkedIn, TikTok live). A recurring post covers a format you reuse. The calendar shows gaps in the week. An agent through MCP can draft from your notes, and you approve before it publishes.

**Search demand.** "how to grow on LinkedIn from zero"; "Justin Welsh LinkedIn strategy"; "post every day on LinkedIn results".

**Confidence: high** for his numbers (his own essay; they are self-reported revenue and follower figures, not audited). He says himself that he is "an outlier" and that the guide is not meant to be followed to a tee, so the playbook must not promise his result.

---

## 2. How an 18-week launch plan sold $1.6M in six days (and why the audience came first)

**Outcome headline.** "How to plan a product launch: what Justin Welsh did for 18 weeks before the day."

**Real example.** Justin Welsh, The Creator MBA, launched 16 January 2024. His essay says he built "an 18-week, personalized launch plan" with Brennan Dunn and that "it sold $1.6M in six days." The audience behind it: his newsletter The Saturday Solopreneur launched January 2022 and reached 185K subscribers in 40 months, and he had "10,000+ students and Monthly Templates subscribers" as a first email list. His earlier product made $75K in 15 months; the rebuilt version "grossed $186k in 3 months" once his content and product matched.
Source: https://justinwelsh.me/essays/my-10m-journey

**Why it worked (analysis).** A launch is a sequence over weeks, not a post. He launched to people who already trusted him, after months of content on the same topic. The earlier $50 product served as a low-risk way to build trust before the higher-priced one.

**Repeatable steps.**
- Pick the launch date first, then work backwards in weeks.
- Write the content in the weeks before so each post is about the problem your product solves.
- Collect emails from the first post. Your launch list is the people who already asked for more.
- Test with a small, cheap version before the big one.
- Send a "why now" reason: a date, a bonus, a closing time.
- After launch, thank early buyers publicly, then reuse their words.

**PostJr automation.** Put every pre-launch post on the calendar at once, grouped by week, and move them with a drag when the date shifts. A thread can hold the "what changes and why now" post, with the follow-up reply sent after a delay or once it reaches a number of likes or comments. Recurring posts handle reminders. Review links let a partner or client approve the copy before it goes out.

**Search demand.** "how to plan a product launch social media"; "launch sequence for digital product"; "how many weeks before launch should I start posting".

**Confidence: medium.** The numbers are first-hand and clear, but a $1.6M launch to a 175K+ list is not a model for a reader with no audience. The playbook should use the structure (weeks, sequence, small test first) and say plainly that the audience size is the real input.

---

## 3. How a tired, honest video from the owner sent 7 million viewers to a small coffee shop

**Outcome headline.** "A small business owner posted one honest video about closing. Here is what happened, and what you can copy."

**Real example.** Rachel Nieves, co-owner of Buddies Coffee in Williamsburg, Brooklyn, on TikTok (@its.rachel.rose), early 2025. The Daily Dot reports her video about rent hikes and gentrification "received over 7 million views on TikTok" and that customers came in person. Same article: Tiara Council, owner of a Philadelphia juice bar, posted a video of herself overwhelmed by running her business; after a TikTok creator (@bran__flakezz, about one million followers) visited, her GoFundMe passed its $70,000 goal and, as of mid-March 2025, had raised $95,000, and Council said she had over 100 people in the shop on a day she expected 25 or 30. Another owner, Shakeira Turner, said her staff grew from 6 to 18 after the same creator's video, which the article says has almost 11 million views.
Source: https://dailydot.com/tiktok-small-business-success-stories (published 17 March 2025). It links to each TikTok post.

**Why it worked (analysis).** The videos were first-person, unpolished and about a real problem. People can share a story; they will not share an ad. Reach also came from a larger creator pointing at the business, which an owner cannot plan for. The article stresses that a spike does not keep a business alive.

**Repeatable steps.**
- Film the owner, not the product, telling one true thing about the business.
- Say what you need ("come in on Saturday", "share this") in the last sentence.
- Reply to the first 50 comments in the first day, in video if you can.
- Make a follow-up thanking people. The Philadelphia creator did this the next day.
- Post the next week and the week after. Turn the moment into a habit before it fades.
- Keep a short ordering path ready (hours, menu, how to order) so interest becomes sales.

**PostJr automation.** Schedule the follow-up and the weekly videos the same day you film them. A TikTok video and a text post on X or Bluesky can go out from one draft with a version for each. A recurring post covers "this week's hours" without rewriting it.

**Search demand.** "small business TikTok went viral what to do next"; "how a small business can get views on TikTok"; "TikTok for local business".

**Confidence: medium.** Secondary source, but it links each video and quotes the owners by name. View counts I did not check on TikTok itself (the page is not readable by my fetch tool). Largely luck plus an outside creator, so the playbook should frame it as "what to do when it happens, and how to raise your odds", not a guarantee.

---

## 4. How the Duolingo owl went from 50,000 to 16 million TikTok followers

**Outcome headline.** "How Duolingo's TikTok grew to 16M followers, in the words of the person who ran it."

**Real example.** Zaria Parvez, Duolingo's first social hire (started 1 June 2020). In her own Substack (28 July 2025): "In my first three years of my social media career, I single-handedly grew Duolingo's TikTok following from 50,000 to over 8 million," and with her team the presence reached "more than 16 million followers on TikTok, 4 million on Instagram, and 1 million on Twitter." She says the account had no rules to follow and that "joining a well-oiled machine ... often guarantees stasis," so she experimented.
Source: https://zariaparvez.substack.com/p/hi-im-zaria-the-owl-on-tiktok-this

**Why it worked (analysis).** A brand with a character and a point of view, run by one person with permission to try things. The format was entertainment first, with the product second. The source gives few tactics, so the playbook must be built from her own later posts. Do not use the 4.7M followers or 37% download figures from secondary blogs; I could not verify them.

**Repeatable steps.**
- Give the account one voice (a character, a tone) and keep it.
- Make something people would send to a friend, not something that explains your product.
- Test many ideas cheaply. Keep the ones that get shared and stop the rest.
- Give one person authority to post without a long approval chain.
- Review results monthly and keep a list of formats that repeat.

**PostJr automation.** Only the small part: schedule the week's posts, keep per-network versions, and use review links when a brand needs sign-off. It does not help find the idea. Be honest about that in the article.

**Search demand.** "Duolingo TikTok strategy"; "how did Duolingo get so many followers"; "brand voice on TikTok".

**Confidence: medium.** The follower numbers are first-hand. The tactics are not in that source; I would need to read her further posts or a talk before writing the steps.

---

## 5. How a newsletter grew from 0 to 15,000 free subscribers with tweets and guest posts

**Outcome headline.** "How Lenny Rachitsky got his first 15,000 newsletter subscribers."

**Real example.** Lenny Rachitsky, Substack and Twitter, 2019 to 2020. In a Substack-hosted workshop transcript (1 August 2020) he says he was at "about 15,000 free subscribers, 500 paid, and it's making me about $65K a year before fees." A single tweet gave his first 500 subscribers, a guest post on another newsletter another 500, a second guest post brought him to about 3,000, an eight-part marketplace post added about 2,000, and "50% of my growth came from just two posts." When he went paid he got to about 200 paid subscribers in the first days using a 33% launch discount for 48 hours. He says he keeps maybe 60% of the $65K after fees and taxes.
Source: https://on.substack.com/p/how-lenny-rachitsky-earned-65000

**Why it worked (analysis).** He posted the same ideas on Twitter and in the newsletter, borrowed audiences with guest posts, and mixed one big piece with weekly regular ones.

**Repeatable steps.**
- Post small insights on social first, to see which one deserves a longer post.
- Tell followers you have a newsletter, in a post, with one reason to sign up.
- Write a guest post for a newsletter whose readers are your target.
- Publish one big, deep piece every few months and regular posts weekly.
- Reply to everyone who shares it. Ask a few friendly people to share, with a one-line message.

**PostJr automation.** Schedule the tweet or Bluesky post, the LinkedIn version and the reminder a week later. RSS feeds turn your newsletter or blog items into drafts, which you edit and approve before anything is posted. A thread can carry the longer version with a delayed follow-up reply.

**Search demand.** "how to get first 1000 newsletter subscribers"; "Lenny's newsletter growth"; "grow a Substack with Twitter".

**Confidence: high** that the numbers are first-hand, **but** the date is 2020 and one commenter on the page questions his net figure. The playbook should say it is a 2020 case and not repeat the $65K as a promise.

---

## 6. Why LinkedIn carousels got a 21.77% median engagement rate

**Outcome headline.** "Do LinkedIn carousels still work? What Buffer found in millions of posts."

**Real example.** Buffer, "Best Content Format on Social Platforms in 2026: 45M+ Posts Analyzed" (19 March 2026). On LinkedIn, carousels (document posts) had a "median engagement rate of 21.77%, 196% more than video and 585% more than text posts." Video was 7.35% and text 3.18%. Buffer notes that LinkedIn's own staff recommend video for reach, so it suggests carousels for engagement and video for reach.
Source: https://buffer.com/resources/data-best-content-format-social-media/

**Why it worked (analysis).** A carousel gives people several reasons to stay on the post, swipe and save. It is a format, not a person, so a small account can copy it today.

**Repeatable steps.**
- Choose one idea your reader wants to learn. Write a hook slide that promises it.
- One point per slide, large text, 6 to 10 slides.
- End on a slide that asks for one action (comment a word, follow, read the guide).
- Post one a week and compare to your text posts for four weeks.
- Reuse the best slides as single images on other networks.

**PostJr automation.** Schedule the weekly carousel, and post the same idea as text on X and Bluesky from one draft. PostJr's LinkedIn support is images (up to 20), not PDF documents, so say "multi-image post" if you mention it, and do not promise PDF upload.

**Search demand.** "LinkedIn carousel engagement"; "best format on LinkedIn"; "how to make a LinkedIn carousel".

**Confidence: high** for the numbers (the company's own data, with its method described). It is a vendor with a scheduling product, and it measures accounts that use Buffer, so treat the finding as a pattern, not a law.

---

## 7. How posting three to five times a week more than doubled follower growth on Instagram

**Outcome headline.** "How often should you post on Instagram? Buffer's data from 2 million posts."

**Real example.** Buffer's data team analysed 2.1 million posts from 102K Instagram accounts (published 13 August 2025). Posting 3 to 5 times a week can "more than double follower growth rate" compared to 1 to 2 posts; the fixed-effects model shows growth rate +0.12% (1 to 2 posts), +0.26% (3 to 5), +0.44% (6 to 9), +0.66% (10 or more); weeks with no posts sat below the account's own baseline. A separate Buffer analysis of more than 100,000 users (29 January 2025) found the most consistent posters had "5x more engagement per post" than inconsistent ones, with "posting at least weekly" the practical target.
Sources: https://buffer.com/resources/how-often-to-post-on-instagram/ and https://buffer.com/resources/consistent-posting-study/

**Why it worked (analysis).** Each post is another chance to be shown, and a steady account gives the algorithm data. The sources say plainly that quality and burnout matter, and that correlation is not proof, though Buffer compares each account with itself to reduce that problem.

**Repeatable steps.**
- Choose a number you can keep for six months. For most people that is 3 per week.
- Batch: record or write all of the week's posts in one session.
- Put them on a calendar so a gap is visible before it happens.
- Keep a bank of 10 spare posts for busy weeks.
- Skip a week now and then without guilt. The study shows posting about 20 of 26 weeks was enough.

**PostJr automation.** Calendar and agenda for the week, recurring posts for a regular slot, and drafts made from RSS items for a content bank. Instagram is "coming soon" in PostJr per the site, so write the playbook for "any network" and name Instagram only as the data source. The consistency finding holds on X, Bluesky, Mastodon, LinkedIn and TikTok too, as Buffer's study covered all its networks.

**Search demand.** "how often to post on Instagram"; "does posting more increase followers"; "social media posting consistency".

**Confidence: high** for the figures as reported (company data, method explained). Self-selected Buffer users, so not a universal result.

---

## 8. Why replying to your own commenters is worth more than the like on X

**Outcome headline.** "How the X algorithm weighs replies, from X's own code."

**Real example.** X's open-source ranking documentation (twitter/the-algorithm-ml, "Heavy Ranker", commit of 6 April 2023) lists the weights in force on 5 April 2023: like 0.5, retweet 1.0, reply 13.5, a profile click followed by a like or reply 12.0, and "reply engaged by author" 75.0. Negative feedback was -74.0 and report -369.0. The README says weights "can be adjusted at any time."
Source: https://github.com/twitter/the-algorithm-ml/blob/main/projects/home/recap/README.md

**Why it worked (analysis).** If the ranking still weighs conversations this way, a post that starts a conversation, where the author answers back, beats a post that only collects likes. This is old (2023) and X has changed since, so the playbook must say "as published in 2023" and not claim current weights. I did not find a first-hand case study of a small account growing this way. The many "reply guy" guides in search results are vendors and unverified, so I dropped them.

**Repeatable steps.**
- End posts with a question that has a real answer, not "thoughts?".
- Answer every reply in the first hour.
- Reply to larger accounts in your niche with something useful, before posting your own.
- Avoid content that makes people mute or block. The negative weights are the heaviest.
- Check in your own numbers after a month whether replies are rising.

**PostJr automation.** A thread whose follow-up goes out only once the first post gets a number of likes or replies is a direct fit. It also schedules the original, and replies you write by hand stay by hand.

**Search demand.** "how does the Twitter algorithm work"; "do replies help reach on X"; "reply strategy to grow on Twitter".

**Confidence: medium.** The primary source is solid for April 2023, but dated, and no case study backs the strategy. Needs a 2025 or 2026 source before it ships. Check X's current open-source release.

---

## 9. How building in public and one launch sold $63,600 of a $129 template in 60 days

**Outcome headline.** "How Marc Lou used Twitter and Product Hunt to launch ShipFast to $63K."

**Real example.** Marc Louvion (Marc Lou), ShipFast, a Next.js boilerplate, launched 23 August 2023. SpyMetrics, which cites Marc's own posts, reports $36,400 revenue in September 2023 and $63,600 within about two months, at $129 to $149 per pack. It reports $1,000 of sales in the first 7 hours of the Product Hunt launch, "2nd Product of the Day" with 941 upvotes, and more than half of site traffic from Twitter, where his account had "over 40,000 followers" after growing from 1,000 in July 2022 by building in public. His launch tweet got 167,000 impressions. A later Streakr page says ShipFast has taken over $1M and $3,537 in the last 30 days as of August 2026, a reminder that a launch is not a steady income.
Sources: https://spymetrics.beehiiv.com/p/ship-fast (secondary; links Marc's own newsletter and posts) and https://streakr.co/playbook/marc-lou (secondary; I did not read it, only the search summary).

**Why it worked (analysis).** He sold to the people who already followed him (indie developers), and the audience was built by sharing his work for over a year. Product Hunt gave a day of focused traffic.

**Repeatable steps.**
- Share what you build, with real numbers, once a day.
- Make a product for the people already watching.
- Take part on Product Hunt in the weeks before launch, then announce on your own account.
- Reply to every launch comment.
- Post a demo video on Reddit and Hacker News where it is allowed.

**PostJr automation.** Schedule the daily updates, the launch-day thread and the "48 hours later" results post. A thread can send the numbers reply an hour later. Review links let a co-founder approve the launch copy.

**Search demand.** "build in public on Twitter"; "how to launch on Product Hunt"; "indie hacker marketing".

**Confidence: low to medium.** I could not fetch Marc's own posts or the Indie Hackers case study (page not found or blocked). The figures come from SpyMetrics, which cites him. I would need to read his newsletter (marclou.beehiiv.com) before using any number. Pieter Levels was dropped for the same reason.

---

## 10. How one idea becomes a carousel, a reel and a text post, each in the format its network rewards

**Outcome headline.** "Cross-posting that works: which format wins on each network, from 45 million posts."

**Real example.** From Buffer's 45M+ post analysis (19 March 2026): on Instagram carousels had a 6.9% median engagement rate against 3.3% for reels, yet "reels reach 2.25x more people than single-image posts" (from a separate analysis of 4M+ posts); on TikTok video 3.39% against 1.92% for carousels and photos; on X text 3.56%, images 3.40%, video 2.96%; on Threads video 5.55%; on Pinterest video 5.75% against 3.15% for images. Buffer's summary is that video is best for reach and the other formats for deeper engagement with existing followers. Posts with links did worst on Facebook, X and Threads.
Source: https://buffer.com/resources/data-best-content-format-social-media/

**Why it worked (analysis).** The same idea in the same shape does not get the same result. Posting the same file everywhere wastes the one factor you control.

**Repeatable steps.**
- Write the idea once as a plain sentence and a point of view.
- Cut a short video for the networks that reward it (TikTok, Pinterest, Threads, Instagram reels).
- Turn the same idea into text for X and Bluesky, and slides for LinkedIn.
- Put the link in the first reply or in your bio, not the post, where the data shows links lag.
- Compare results by network for a month and drop the format that never works for you.

**PostJr automation.** This is the most direct fit: one draft, a version per network with live character limits, previews for each, and a thread whose first reply holds the link. It runs on the five live networks today. Instagram and Threads are "coming soon".

**Search demand.** "best content format for each social network"; "how to repost the same content on different platforms"; "should I post the same thing on X and LinkedIn".

**Confidence: high** for the numbers, **medium** for causation, for the reasons in candidate 6. Bluesky data in the same study is early and thin, so skip it.

---

## Coverage

| # | Network | Format | Audience size needed |
|---|---|---|---|
| 1 | LinkedIn | daily text, consistency | none at the start |
| 2 | LinkedIn, email | launch sequence | large list |
| 3 | TikTok | owner video | none |
| 4 | TikTok | brand character | brand |
| 5 | X, newsletter | guest posts, tweets | none at the start |
| 6 | LinkedIn | carousel | none |
| 7 | Instagram, all | consistency | none |
| 8 | X | replies | none |
| 9 | X, Product Hunt | build in public, launch | small to medium |
| 10 | all | cross-posting by format | none |

Small business or solo creator without an audience: 3, 5, 6, 7, 8, 10. Not covered, because I found no source I could verify: Bluesky or Mastodon growth, YouTube Shorts, a Reddit-driven launch.

## Dropped, and why

- Pieter Levels (600K followers, Photo AI $132K MRR): only secondary SEO blogs in search results, none read, no first-hand page fetched.
- Duolingo "4.7M followers, 37% jump in downloads": from a third-party blog. Zaria Parvez's own figures are used instead.
- Lenny Rachitsky "1M+ subscribers": from search snippets and a podcast listing, not read.
- Bluesky growth guides (several vendors) and YouTube Shorts "30 in 30 days" posts: vendor blogs, anonymous Medium and Reddit posts, no checkable account.
- Reddit r/smallbusiness TikTok test: the page returned 403, so I read nothing.
- Product Hunt launch of CoderNotes (2020) and the Indie Hackers ShipFast case study: pages not found when fetched.
- "Reply guy" growth guides on X (several vendors): no verifiable case, so candidate 8 rests on X's own code.
- Buffer's "carousels drive 109% more engagement per person reached than reels": stated in a summary but not shown in the part I read, so not used.

## Sources

- Justin Welsh, "My complete $10M journey (all 23 steps)": https://justinwelsh.me/essays/my-10m-journey
- Zaria Parvez, "Hi, I'm Zaria! Let's do this" (28 July 2025): https://zariaparvez.substack.com/p/hi-im-zaria-the-owl-on-tiktok-this
- On Substack, "How Lenny Rachitsky earned $65,000 in his first year of writing" (1 August 2020): https://on.substack.com/p/how-lenny-rachitsky-earned-65000
- Daily Dot, "How TikTok is keeping small businesses alive" (17 March 2025): https://dailydot.com/tiktok-small-business-success-stories
- Buffer, "Best Content Format on Social Platforms in 2026: 45M+ Posts Analyzed" (19 March 2026): https://buffer.com/resources/data-best-content-format-social-media/
- Buffer, "How Often Should You Post on Instagram in 2026?" (13 August 2025): https://buffer.com/resources/how-often-to-post-on-instagram/
- Buffer, "Consistent Posting Means 5x More Likes, Comments, and Shares" (29 January 2025): https://buffer.com/resources/consistent-posting-study/
- X, twitter/the-algorithm-ml, Heavy Ranker README (6 April 2023): https://github.com/twitter/the-algorithm-ml/blob/main/projects/home/recap/README.md
- SpyMetrics, "Shipfa.st made $63K in Revenue in 60 Days" (22 October 2023): https://spymetrics.beehiiv.com/p/ship-fast
- Streakr, "ShipFast Made Marc Lou Over $1M" (13 August 2026, search summary only): https://streakr.co/playbook/marc-lou
- unslop rules: https://github.com/cursor/plugins/blob/main/pstack/skills/unslop/SKILL.md
