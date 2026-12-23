import { esc } from "./layout.ts"
import { cardPath, ORIGIN, url, type Page } from "./page.ts"

/** Playbooks are dated by hand: the day each was published, and the day its sources were last opened. */
const PUBLISHED = "2026-11-16"
const SOURCES_CHECKED = "2026-11-16"
const DATE_LONG = "16 November 2026"

type Source = readonly [label: string, href: string]

interface Playbook {
  readonly slug: string
  /** The page title; the part before the first colon is the breadcrumb name. */
  readonly title: string
  readonly description: string
  readonly headline: string
  /** The one-line outcome on the index card. */
  readonly outcome: string
  readonly card: readonly [headline: string, line: string]
  readonly imageAlt: string
  readonly sources: ReadonlyArray<Source>
  /** The sections after the byline and before Sources. */
  readonly body: string
}

const WELSH = "https://justinwelsh.me/essays/my-10m-journey"
const DAILY_DOT = "https://dailydot.com/tiktok-small-business-success-stories"
const LENNY = "https://on.substack.com/p/how-lenny-rachitsky-earned-65000"
const BUFFER_FREQUENCY = "https://buffer.com/resources/how-often-to-post-on-instagram/"
const BUFFER_CONSISTENCY = "https://buffer.com/resources/consistent-posting-study/"
const BUFFER_FORMAT = "https://buffer.com/resources/data-best-content-format-social-media/"

const a = (href: string, text: string) => `<a href="${href}" rel="noopener">${text}</a>`

const local = (href: string, text: string) => `<a href="${href}">${text}</a>`

/** A row of key numbers, each linked to the page it comes from. */
const numbers = (items: ReadonlyArray<readonly [value: string, label: string, href: string]>) =>
  `<dl class="numbers">${items.map(([value, label, href]) => `<div><dt>${a(href, value)}</dt><dd>${label}</dd></div>`).join("")}</dl>`

const pull = (quote: string, by: string) => `<blockquote class="pull"><p>${quote}</p><footer>${by}</footer></blockquote>`

const PLAYBOOKS: ReadonlyArray<Playbook> = [
  {
    slug: "daily-linkedin-habit",
    title: "A Daily LinkedIn Habit: How Justin Welsh Found His Audience",
    description: "Justin Welsh wrote on LinkedIn every day before he had a business and grew from 2,000 to over 750,000 followers. What he did, and how to try it.",
    headline: "Post every day to find your voice: Justin Welsh's LinkedIn habit",
    outcome: "Justin Welsh grew from 2,000 to over 750,000 LinkedIn followers. It began with writing every day before he had anything to sell.",
    card: ["Post daily to find your voice", "Justin Welsh's LinkedIn habit, and how to try it."],
    imageAlt: "Playbook: Justin Welsh's daily LinkedIn habit",
    sources: [
      ["Justin Welsh, My complete $10M journey (all 23 steps)", WELSH],
    ],
    body: `<p class="lede">Justin Welsh says the LinkedIn system he ran each day took his following ${a(WELSH, "from 2,000 to over 750,000 followers")}. He also says his business has ${a(WELSH, "passed $10M in total revenue")}, with ${a(WELSH, "no paid ads")}. It began with writing every day before he had a business.</p>
      <p class="note">Welsh calls himself ${a(WELSH, "an outlier")} and says his guide is not meant to be followed to a tee. Read his numbers as one person's result, not a forecast. The habit is the part you can copy.</p>

      <section aria-labelledby="example">
        <h2 id="example">What he did</h2>
        <p>In his essay on passing $10M, Welsh says he ${a(WELSH, "&quot;wrote content every day, before I even had a business, just to find my voice.&quot;")} He started on LinkedIn, writing about what he knew from SaaS. His own summary: &quot;No strategy or plan, just consistent posting about what I knew and learned.&quot;</p>
        ${pull("The key here isn't perfection. It's volume. You need to create enough content to find your voice and see what resonates.", `Justin Welsh, ${a(WELSH, "Step 1 of his essay")}`)}
        <p>Then he looked at the results. &quot;Sometimes I bombed, and sometimes I struck a chord,&quot; he writes, and he &quot;doubled down on that stuff.&quot; Founders sent him direct messages with questions, and he &quot;responded to every single one.&quot; Once he had prospects, he started offering consulting.</p>
        <p>The messages also told him what to sell. When he reread them, he found questions about LinkedIn itself. He made a short course about how he used it and put it on sale for $50.</p>
        ${numbers([
          ["750,000+", "LinkedIn followers, up from 2,000", WELSH],
          ["15,000", "followers when he built his LinkedIn system", WELSH],
          ["21K+", "followers when he made the $50 course", WELSH],
          ["$10,482", "from that course in its first month, on sale 16 April 2020", WELSH],
          ["5K+", "pieces of content over six years", WELSH],
        ])}
        <p>The timeline matters. Welsh writes that it ${a(WELSH, "took six years, 5K+ pieces of content")}, and many worried days and sleepless nights. The essay does not say when he reached each follower count. Do not read this as a story about a fast start.</p>
      </section>

      <section aria-labelledby="why">
        <h2 id="why">Why it worked (our reading)</h2>
        <p>This section is our reading, not Welsh's claim.</p>
        <ul>
          <li><strong>Volume gave him data.</strong> You cannot know which topic works until you have published enough posts to compare. A daily habit produces that sample fast.</li>
          <li><strong>One field, one reader.</strong> He kept writing about SaaS, so the people who followed him were the people who might hire him.</li>
          <li><strong>Messages were free market research.</strong> Readers who write to you tell you what they would pay to have solved. His first product came from that.</li>
          <li><strong>Each step was small and cheap.</strong> A $50 course tested the idea before he built anything large.</li>
        </ul>
      </section>

      <section aria-labelledby="how">
        <h2 id="how">How to do it yourself</h2>
        <p>None of this needs PostJr. You need a LinkedIn profile, a notes app and a spreadsheet.</p>
        <ol>
          <li><strong>Pick one topic and one reader.</strong> Choose a subject you know from your work, and one kind of person you want to help. Write that down in one sentence.</li>
          <li><strong>Post every day for 90 days.</strong> The 90 is our number, not Welsh's. It is long enough to see patterns. Do not judge single posts. The goal is data.</li>
          <li><strong>Keep a log.</strong> One row per post: date, topic, comments, shares, messages. Welsh says to watch engagement metrics, not vanity ones: what makes people comment, share and reach out.</li>
          <li><strong>Review once a week.</strong> Pick the three posts that drew the most comments and messages. Write three more on the same topics.</li>
          <li><strong>Answer every message.</strong> Keep a list of questions that repeat. A repeated question is a post, and later maybe a product.</li>
          <li><strong>Stay on one network until it works.</strong> Welsh moved to X only after LinkedIn was working, and says the skills carried over.</li>
          <li><strong>Plan for 30 to 60 minutes a day.</strong> That is our estimate. Write several posts in one sitting so a bad day does not break the habit.</li>
        </ol>
        <h3>A sample week</h3>
        <p>This is our example, not Welsh's routine. On Sunday, spend an hour writing seven short posts from your notes. Each one makes one point from your work: a mistake you saw, a number you learned, a question clients ask. Each weekday, read the day's post once more and fix anything that is unclear. Answer comments and messages for 15 minutes. On Friday, update the log and mark the three best posts. On the weekend, write next week's posts, starting with new versions of the three that worked.</p>
        <h3>What to expect</h3>
        <p>Expect the first weeks to be quiet. Welsh says some of his posts bombed. That is the cost of finding what works. Expect to feel tempted to switch topics every week. Do not, until you have a month of posts on one topic to compare. And expect that LinkedIn has changed since 2020, when he started. Use his method of testing and listening, and let your own numbers decide.</p>
      </section>

      <section aria-labelledby="postjr">
        <h2 id="postjr">Where PostJr helps</h2>
        <p>The repetitive part is getting a post out at the right time every day. In PostJr you write a week of posts in one sitting, pick the accounts, and choose a time for each. They publish on time even if your laptop is off. A recurring post covers a format you reuse, daily, weekly or monthly. You can also tell an agent such as Claude, Codex or ChatGPT what to post and when, through ${local("/agents", "the MCP connection")}. It uses the same calendar.</p>
        <p>PostJr publishes to ${local("/schedule-linkedin-posts", "personal LinkedIn profiles")} with text, images or video. It cannot post to Company Pages yet, and LinkedIn ends the connection after 60 days, so you reconnect. PostJr reads no LinkedIn numbers yet, so keep the spreadsheet. See the ${local("/features", "feature list")}.</p>
      </section>`,
  },
  {
    slug: "small-business-tiktok-video",
    title: "TikTok for Small Business: What to Do When a Video Takes Off",
    description: "A Brooklyn coffee shop's video got over 7 million views. What the owners say happened next, how to raise your odds, and how to be ready if it works.",
    headline: "What to do when a video about your small business takes off",
    outcome: "A Brooklyn coffee shop owner's video got over 7 million views and people came in. What to do if it happens, and how to raise the odds.",
    card: ["When your small business video takes off", "What three owners did, and what to prepare."],
    imageAlt: "Playbook: what to do when a small business video takes off on TikTok",
    sources: [
      ["The Daily Dot, How TikTok is keeping small businesses alive, one viral video at a time (17 March 2025)", DAILY_DOT],
    ],
    body: `<p class="lede">Rachel Nieves, co-owner of Buddies Coffee in Williamsburg, Brooklyn, posted an emotional video about rent hikes and gentrification. It ${a(DAILY_DOT, "received over 7 million views on TikTok")}, and ${a(DAILY_DOT, "viewers showed up to support in person")}, according to the Daily Dot.</p>
      <p class="note">This is a story about luck as much as skill. No tactic guarantees a video will spread. This playbook covers how to raise your odds and what to do if it happens.</p>

      <section aria-labelledby="example">
        <h2 id="example">What happened</h2>
        <p>Nieves ${a(DAILY_DOT, "told an ABC affiliate")} what the day looked like:</p>
        ${pull("They were waiting in line, and they brought music and they brought the whole party inside.", `Rachel Nieves, quoted by ${a(DAILY_DOT, "the Daily Dot")}`)}
        <p>The same article tells two stories from Philadelphia. Tiara Council runs a juice bar. She posted a video of herself ${a(DAILY_DOT, "breaking down from the mental exhaustion of running her business")}. Her fundraiser had raised ${a(DAILY_DOT, "only about $875")}. A TikTok creator, Brandon Edelman, who has about one million followers, then posted a video about her shop. On the day of a 24-hour economic blackout, his post ${a(DAILY_DOT, "helped the business reach its $70,000 goal")}. By mid-March it had ${a(DAILY_DOT, "raised $95,000")}.</p>
        <p>Council expected 25 or 30 customers that day, her normal foot traffic. ${a(DAILY_DOT, "Over 100 of them")} crowded into the shop. A nearby restaurant owner, Shakeira Turner, says her staff ${a(DAILY_DOT, "grew from six people to 18")} after Edelman's video about her restaurant, which has ${a(DAILY_DOT, "almost 11 million views")}.</p>
        ${numbers([
          ["7 million+", "views on Nieves's video about rent and gentrification", DAILY_DOT],
          ["$875 to $95,000", "Council's fundraiser, before and by mid-March 2025", DAILY_DOT],
          ["25 or 30 to 100+", "customers on a normal day against the blackout day", DAILY_DOT],
          ["6 to 18", "staff at Turner's restaurant after the video", DAILY_DOT],
        ])}
        <p>Note who started the spike. Two of the three owners got it from a larger creator, which no owner can plan. The article also says a spike does not fix everything. Turner's dispute with her neighbors ${a(DAILY_DOT, "turned &quot;extremely legal&quot;")}, and Buddies Coffee ${a(DAILY_DOT, "plans to move locations")}. Council says businesses need more than a moment: &quot;This has to be an ongoing, supportive thing.&quot;</p>
      </section>

      <section aria-labelledby="why">
        <h2 id="why">Why it worked (our reading)</h2>
        <p>This section is our reading, not the article's claim.</p>
        <ul>
          <li><strong>The owner was on screen, saying one true thing.</strong> People share a story about a person. They rarely share an ad.</li>
          <li><strong>There was an obvious thing to do.</strong> Come in, buy a coffee, donate. A viewer could act the same day.</li>
          <li><strong>The audience was nearby.</strong> A shop in a neighborhood can turn views into visits. A far-away viewer can only like.</li>
          <li><strong>An outside amplifier helped.</strong> Reach came from creators and a celebrity. You can invite that. You cannot count on it.</li>
        </ul>
      </section>

      <section aria-labelledby="how">
        <h2 id="how">How to do it yourself</h2>
        <p>The steps have two parts: raise your odds, and be ready. None needs PostJr.</p>
        <h3>Raise your odds</h3>
        <ol>
          <li><strong>Film the owner, not the product.</strong> One person, talking to the camera, about one real thing: a hard month, a reason you opened, what you are proud of.</li>
          <li><strong>End with what would help.</strong> &quot;Come in on Saturday&quot; or &quot;share this with a neighbor.&quot; Say it in the last sentence.</li>
          <li><strong>Make yourself easy to find.</strong> Put the shop name, the neighborhood and the address in your profile before you post.</li>
          <li><strong>Post often enough to be known.</strong> One video is a lottery ticket. A weekly habit gives you more tickets and people who recognize you.</li>
        </ol>
        <h3>Be ready if it works</h3>
        <ol>
          <li><strong>Set up the basics first.</strong> Hours, menu, how to order, how to donate. Pin them or put them in your profile.</li>
          <li><strong>Plan for staff and stock.</strong> Turner says she even thought about closing for a couple of days to train people. Know who you can call in.</li>
          <li><strong>Reply to comments on day one.</strong> Answer in text or in a video reply. Pin one comment that says what to do next.</li>
          <li><strong>Post a thank-you.</strong> The day after his Chubby Chicks video went viral, Edelman posted a follow-up thanking people and asking for patience while the staff caught up. Do the same for your own spike.</li>
          <li><strong>Post again that week.</strong> Turn the moment into a habit while people are looking.</li>
          <li><strong>Treat the spike as a start.</strong> Ask regulars to come back, and give them a reason: a loyalty card, a new item, a date.</li>
        </ol>
        <h3>Mistakes to avoid</h3>
        <ul>
          <li><strong>Do not stage it.</strong> The stories in the article worked because the problem was real. A made-up crisis is easy to spot and hard to recover from.</li>
          <li><strong>Do not ask for money you do not need.</strong> Council's fundraiser had a clear number, $70,000, and a clear reason, an eviction hearing. Be as specific if you ask.</li>
          <li><strong>Do not go quiet.</strong> A spike followed by silence wastes the attention. Tell people what happens next.</li>
          <li><strong>Do not take on more than you can serve.</strong> Turner says she turned many people away and sent them to nearby shops. Sending people elsewhere kindly is better than a bad first visit.</li>
        </ul>
        <h3>What this story does not prove</h3>
        <p>The numbers here come from the Daily Dot's reporting and the owners' own words. We did not check the view counts on TikTok. Three businesses is not a sample, and these three had a larger creator or a celebrity behind them. Use the playbook to prepare, not to forecast.</p>
      </section>

      <section aria-labelledby="postjr">
        <h2 id="postjr">Where PostJr helps</h2>
        <p>The repetitive part is keeping up the weekly posts so one video is not a one-off. In PostJr you can schedule the follow-up and the weekly videos the day you film them. A recurring post can carry "this week's hours" without retyping it. One draft can also go to X, Bluesky and Mastodon with a version for each.</p>
        <p>One limit matters here. PostJr sends a TikTok video to your TikTok inbox as a draft at the time you choose, and you finish it in the TikTok app. Posting straight to a public profile opens once TikTok audits PostJr. Details are on the ${local("/schedule-tiktok-posts", "TikTok page")}.</p>
      </section>`,
  },
  {
    slug: "newsletter-first-15000-subscribers",
    title: "Newsletter Growth: How Lenny Rachitsky Got to 15,000 Readers",
    description: "In 2020 Lenny Rachitsky had about 15,000 free newsletter subscribers. Where they came from: tweets, guest posts and two big posts. How to try it yourself.",
    headline: "How Lenny Rachitsky got his first 15,000 newsletter subscribers",
    outcome: "In 2020 Lenny Rachitsky had about 15,000 free subscribers, found through tweets, guest posts and two big posts.",
    card: ["His first 15,000 newsletter readers", "Lenny Rachitsky's tweets, guest posts and big posts."],
    imageAlt: "Playbook: how Lenny Rachitsky got his first 15,000 newsletter subscribers",
    sources: [
      ["On Substack, How Lenny Rachitsky earned $65,000 in his first year of writing (1 August 2020)", LENNY],
    ],
    body: `<p class="lede">In a 2020 workshop, Lenny Rachitsky said he was ${a(LENNY, "at about 15,000 free subscribers, 500 paid")}, making about $65K a year before fees, about a year after launching his newsletter. Most of the free audience came from a few repeatable moves.</p>
      <p class="note">These numbers are from 2020, from one person's talk. Social networks have changed since. A reader comment on the same page questions his net figure. He says he keeps ${a(LENNY, "maybe 60% of the $65K")} after fees and taxes. Use the method, not the money as a promise.</p>

      <section aria-labelledby="example">
        <h2 id="example">What he did</h2>
        <p>Rachitsky spent seven years at Airbnb as a product manager. After he left, he wrote down what he had learned. A Medium post did better than he expected, so he kept writing, and in June he moved his writing to Substack. At the same time he was ${a(LENNY, "tweeting the same things")} he wrote about: small insights on performance reviews and career ladders.</p>
        <p>The first subscribers came from social posts and other people's newsletters:</p>
        <ul>
          <li>He tweeted that he had a Substack. That ${a(LENNY, "led to his first 500 subscribers")}.</li>
          <li>A guest post on another newsletter whose readers were his target audience added ${a(LENNY, "another 500")}, for 1,000 in total.</li>
          <li>He tweeted that he would try a weekly advice column. People shared it, and that added ${a(LENNY, "another 500")}.</li>
          <li>After three months of weekly posts, a second guest post brought him to ${a(LENNY, "about 3,000")}.</li>
          <li>An eight-part post on building a marketplace business took hundreds of hours. It ${a(LENNY, "led to about 2,000 subscribers")}.</li>
        </ul>
        ${pull("if you look at my entire growth trajectory, 50% of my growth came from just two posts.", `Lenny Rachitsky, ${a(LENNY, "On Substack workshop transcript")}`)}
        ${numbers([
          ["500", "subscribers from his first tweet about the Substack", LENNY],
          ["about 3,000", "after two guest posts and three months of weekly posts", LENNY],
          ["50%", "of growth from two posts, by his count", LENNY],
          ["about 200", "paid subscribers in the first days of going paid, with a 33% discount for 48 hours", LENNY],
        ])}
        <p>He is clear that the other half was ordinary work: &quot;the everyday, every week regular posts.&quot; He answered three questions a week. His rules: make every post actionable and concrete, write only about what he knows, and add something new to the conversation. He waited ten months before charging.</p>
      </section>

      <section aria-labelledby="why">
        <h2 id="why">Why it worked (our reading)</h2>
        <p>This section is our reading, not Rachitsky's claim.</p>
        <ul>
          <li><strong>He borrowed audiences.</strong> A tweet reached followers of people who shared it, and a guest post reached readers who already liked the topic. Both cost less than building an audience from nothing.</li>
          <li><strong>He tested before committing.</strong> He tweeted that he would try a weekly advice column and saw how people reacted. Their response told him to go on.</li>
          <li><strong>One big piece, many small ones.</strong> The deep post gave people something to share. The weekly posts gave them a reason to stay.</li>
          <li><strong>A narrow reader.</strong> His target reader was product and growth people, and his guest posts ran in newsletters with that audience.</li>
        </ul>
      </section>

      <section aria-labelledby="how">
        <h2 id="how">How to do it yourself</h2>
        <p>You need a place to publish, a social account and a few friendly people. None of it needs PostJr.</p>
        <ol>
          <li><strong>Post small ideas on social first.</strong> Share one useful point at a time. Notice which ones people save, reply to and share.</li>
          <li><strong>Tell people the newsletter exists.</strong> Post about it with one clear reason to sign up. Rachitsky's first 500 came from a single tweet.</li>
          <li><strong>Write a guest post.</strong> Find a newsletter or blog whose readers are your target reader. Offer a piece that helps them and ends with a link to yours.</li>
          <li><strong>Publish weekly.</strong> Pick a format you can keep up, such as three questions answered. Do it for months before you judge it.</li>
          <li><strong>Work on one big piece in the background.</strong> Take a topic you know well and go deep. Release it when it is ready.</li>
          <li><strong>Ask a few people to share it.</strong> A short, honest message: &quot;I'm launching this, if you're inclined, maybe share it.&quot; Thank everyone who does.</li>
          <li><strong>Keep your numbers.</strong> Note which post or tweet each batch of subscribers followed, so you know what to repeat.</li>
        </ol>
        <h3>A first 90 days</h3>
        <p>This is our suggestion, not Rachitsky's schedule. In the first month, post one small idea a week on social and keep a list of the ones that get replies. In the second month, announce the newsletter and publish your first issue. Write to two or three newsletters whose readers match yours, and pitch each a guest post. In the third month, keep the weekly issue going, publish the first guest post, and start the one big piece. At the end, count where each new subscriber came from, and plan the next quarter around the best source.</p>
        <h3>What this does not show</h3>
        <p>The source is one workshop transcript, so we cannot check the figures. He also had seven years at Airbnb behind him and a Medium post that did well before he started. A lot has changed on social networks and in newsletters since 2020. Treat his sequence as a set of things to try.</p>
      </section>

      <section aria-labelledby="postjr">
        <h2 id="postjr">Where PostJr helps</h2>
        <p>The repetitive part is announcing each issue in several places. In PostJr you write the announcement once, edit it for each network, and schedule it with a reminder a week later. PostJr can also turn the items of your newsletter or blog feed (RSS or Atom) into drafts. It never publishes them on its own, so you edit and approve each one. On X, Bluesky and Mastodon you can write a thread, and a later part can go out after a wait or once the first post gets the likes or comments you choose. See the ${local("/features", "feature list")}.</p>
        <p>PostJr does not write or send newsletters. It publishes your posts about them. For the networks it supports today, see ${local("/schedule-x-posts", "X")}, ${local("/schedule-bluesky-posts", "Bluesky")} and ${local("/schedule-mastodon-posts", "Mastodon")}.</p>
      </section>`,
  },
  {
    slug: "how-often-to-post",
    title: "How Often to Post: What Buffer's Data on 2 Million Posts Says",
    description: "Buffer's data on 2.1 million Instagram posts found 3 to 5 posts a week can more than double follower growth. What it shows, its limits, and a schedule to keep.",
    headline: "How often to post: what Buffer's data on 2 million posts says",
    outcome: "Buffer found that 3 to 5 posts a week can more than double follower growth on Instagram. A plan you can keep.",
    card: ["How often should you post?", "What Buffer's data on 2 million posts says."],
    imageAlt: "Playbook: how often to post, from Buffer's data",
    sources: [
      ["Buffer, How Often Should You Post on Instagram in 2026? (13 August 2025)", BUFFER_FREQUENCY],
      ["Buffer, Consistent Posting Means 5x More Likes, Comments, and Shares (29 January 2025)", BUFFER_CONSISTENCY],
    ],
    body: `<p class="lede">Buffer's data team studied ${a(BUFFER_FREQUENCY, "2.1 million posts from 102K Instagram accounts")}. Posting 3 to 5 times a week can ${a(BUFFER_FREQUENCY, "&quot;more than double follower growth rate&quot;")} compared with posting one or two times a week.</p>
      <p class="note">Both studies below use Buffer's own data, so they describe accounts that use Buffer, not every account on a network. Buffer says a simple comparison between accounts cannot show that posting causes growth, which is why it compared each account with itself. It also says quality matters.</p>

      <section aria-labelledby="example">
        <h2 id="example">What the data shows</h2>
        <p>Buffer sorted each week of each account into five groups by the number of posts: none, 1 to 2, 3 to 5, 6 to 9, and 10 or more. It looked at Instagram feed posts (photos, reels and carousels), not Stories. A simple comparison between accounts would mislead, because big accounts that grow fast may post more. So Buffer compared each account with itself.</p>
        <p>Against weeks with no posts, this is the follower growth rate by weekly posts:</p>
        ${numbers([
          ["+0.12%", "1 to 2 posts a week", BUFFER_FREQUENCY],
          ["+0.26%", "3 to 5 posts a week", BUFFER_FREQUENCY],
          ["+0.44%", "6 to 9 posts a week", BUFFER_FREQUENCY],
          ["+0.66%", "10 or more posts a week", BUFFER_FREQUENCY],
        ])}
        <p>Weeks with no posts did worse than the account's own usual growth. Reach per post rose too: about ${a(BUFFER_FREQUENCY, "12% more at 3 to 5 posts a week")} than at 1 to 2. Returns shrink at the top end. Buffer's advice is that 3 to 5 posts a week is likely the sweet spot, and that 1 to 2 is the minimum to stay active.</p>
        <p>A second Buffer study looked at ${a(BUFFER_CONSISTENCY, "more than 100,000 users")} across all the networks Buffer supports, over 26 weeks. It counted weeks with at least one post, not posts. The most consistent group posted in 20 or more of the 26 weeks. They got ${a(BUFFER_CONSISTENCY, "5x more engagement per post")} than users who posted in 4 weeks or fewer.</p>
        ${pull("posting at least weekly is ideal, but you can give yourself a week’s grace here and there while you’re on holiday or going through a busy time.", `Buffer, ${a(BUFFER_CONSISTENCY, "consistent posting study")}`)}
        <p>Buffer's data scientist adds a caution: &quot;the most important factor probably remains content quality.&quot; Buffer also names the risk of posting too much: you may drop quality, or burn out and quit.</p>
      </section>

      <section aria-labelledby="why">
        <h2 id="why">Why it worked (our reading)</h2>
        <p>This section is our reading, not Buffer's claim.</p>
        <ul>
          <li><strong>More posts, more chances.</strong> Each post is one more chance to be shown to someone new.</li>
          <li><strong>A steady account is easier to follow.</strong> People who see you every few days remember you. A gap makes you forgettable.</li>
          <li><strong>A habit beats a burst.</strong> Weekly posting over months is something most people can keep. A burst of daily posts followed by silence is not.</li>
          <li><strong>Treat it as a pattern, not a law.</strong> Accounts that were doing well may have posted more because things were going well. Buffer's within-account comparison reduces that problem. It does not remove it.</li>
        </ul>
      </section>

      <section aria-labelledby="how">
        <h2 id="how">How to do it yourself</h2>
        <p>None of this needs PostJr. The frequency data is for Instagram. For other networks, the consistency study is the nearest evidence. Buffer's studies do not give a number for every network, so test your own.</p>
        <ol>
          <li><strong>Pick a number you can keep for six months.</strong> For most people that is 3 a week. If you cannot manage that, post once a week, every week.</li>
          <li><strong>Batch the work.</strong> Write or film the whole week in one session. One session a week is easier to keep than a daily scramble.</li>
          <li><strong>Put every post on a calendar.</strong> A paper calendar works. A gap you can see is a gap you can fix before it happens.</li>
          <li><strong>Keep a bank of ten spare posts.</strong> Evergreen ones that do not date. Use them in busy weeks.</li>
          <li><strong>Allow yourself a few weeks off.</strong> Buffer's most consistent group posted in 20 or more of 26 weeks, not all of them.</li>
          <li><strong>Review after eight weeks.</strong> Compare your weeks with and without posts. Keep the cadence that you can hold and that still gets replies.</li>
        </ol>
        <h3>What three posts a week can look like</h3>
        <p>This is our example. Post on Monday, Wednesday and Friday. Monday is the post that teaches one thing. Wednesday is a behind-the-scenes post or a short story. Friday is a question for your audience, or a repost of your best older post with a new first line. Write all three on one day. If you run out of ideas, look at your last ten posts and write the follow-up to the one that got the most replies.</p>
        <h3>What this does not show</h3>
        <p>The frequency numbers are for Instagram feed posts, not Stories, and for accounts that use Buffer. They say nothing about the quality of the posts. They also say nothing about X, LinkedIn or other networks, where the right number may differ. Start low, hold it, then raise it only if your numbers and your energy allow.</p>
      </section>

      <section aria-labelledby="postjr">
        <h2 id="postjr">Where PostJr helps</h2>
        <p>The repetitive part is keeping a steady rhythm. In PostJr every scheduled, published and failed post shows on one calendar, so a thin week is easy to see. You can drag a post to a new time, keep ideas as drafts for your bank, and set a recurring post for a regular slot. RSS or Atom feed items become drafts for you to edit, never published on their own.</p>
        <p>PostJr reads likes and replies for posts on X, Bluesky, Mastodon and YouTube, reposts on the first three, and views on X and YouTube, so you can compare weeks. It reads nothing from LinkedIn yet. Instagram connects once Meta approves PostJr's app; Buffer's Instagram data is the source here, not a PostJr feature. See the ${local("/features", "features")} and the ${local("/schedule-instagram-posts", "Instagram page")}.</p>
      </section>`,
  },
  {
    slug: "cross-posting-by-format",
    title: "Cross-Posting by Format: What Buffer's 45M Posts Show",
    description: "Buffer analyzed 45M+ posts. The best format differs by network: carousels on LinkedIn, text on X, video on TikTok. How to turn one idea into each.",
    headline: "Cross-posting that works: one idea, the format each network rewards",
    outcome: "Buffer's data on 45M+ posts shows no format wins everywhere. How to turn one idea into the right format for each network.",
    card: ["Cross-post by format", "What Buffer's 45M posts say works on each network."],
    imageAlt: "Playbook: cross-posting by format, from Buffer's data on 45 million posts",
    sources: [
      ["Buffer, Best Content Format on Social Platforms in 2026: 45M+ Posts Analyzed (19 March 2026)", BUFFER_FORMAT],
    ],
    body: `<p class="lede">Buffer analyzed 45M+ posts and found the best format changes by network. On LinkedIn, carousels earned a ${a(BUFFER_FORMAT, "median engagement rate of 21.77%")}. On X, text led at ${a(BUFFER_FORMAT, "3.56%")}. On TikTok, video led at ${a(BUFFER_FORMAT, "3.39%")}.</p>
      <p class="note">This is Buffer's own data, so it reflects accounts that use Buffer. Buffer's own advice: the best content for you depends on your audience, so treat these numbers as a starting point.</p>

      <section aria-labelledby="example">
        <h2 id="example">What the data shows</h2>
        <p>Buffer measured the median engagement rate of each format, network by network. Here are the networks PostJr covers, plus Pinterest, from ${a(BUFFER_FORMAT, "Buffer's table")}:</p>
        <div class="table-wrap"><table><caption class="sr-only">Best format by network, with median engagement rate, from Buffer</caption><thead><tr><th scope="col">Network</th><th scope="col">Best format</th><th scope="col">Next best</th></tr></thead><tbody>
          <tr><th scope="row">LinkedIn</th><td>Carousels (document posts), 21.77%</td><td>Video, 7.35%</td></tr>
          <tr><th scope="row">Instagram</th><td>Carousels, 6.9% of reach</td><td>Single images, 4.4%</td></tr>
          <tr><th scope="row">TikTok</th><td>Video, 3.39%</td><td>Carousels and photos, 1.92%</td></tr>
          <tr><th scope="row">X</th><td>Text, 3.56%</td><td>Images, 3.40%</td></tr>
          <tr><th scope="row">Threads</th><td>Video, 5.55%</td><td>Images, 4.55%</td></tr>
          <tr><th scope="row">Pinterest</th><td>Video, 5.75%</td><td>Images, 3.15%</td></tr>
        </tbody></table></div>
        <p>Read the table with care. Buffer measured Instagram engagement as a share of reach, so that row is not comparable with the others. Each row compares formats on one network, not one network against another. On LinkedIn, Buffer notes that Callie Schweitzer, LinkedIn's Head of Premium Content and Community Strategy, told it that creators should lean into video. Buffer's suggestion for anyone with the time is carousels for engagement and video for reach.</p>
        <p>Engagement and reach point in different directions. On Instagram, reels got the lowest engagement rate of the formats, ${a(BUFFER_FORMAT, "3.3%")}. A separate Buffer analysis of 4M+ posts found that ${a(BUFFER_FORMAT, "reels reach 2.25x more people")} than single-image posts. Buffer's summary: video is best for reach, and other formats (carousels, images, text) can be better for deepening engagement with existing followers.</p>
        ${pull("video is fantastic for reach and discoverability, helping you attract new followers and audiences. Other formats (carousels, images, text) can be better for engagement, deepening connections with your existing audience.", `Buffer, ${a(BUFFER_FORMAT, "summary of the 45M-post analysis")}`)}
        <p>Posts with links did worst on Facebook, X and Threads. Facebook was the most even network: images, video and text posts all fell within one percentage point of each other. Buffer's Bluesky data is early and measured in interactions, not a rate, so we left it out.</p>
      </section>

      <section aria-labelledby="why">
        <h2 id="why">Why it worked (our reading)</h2>
        <p>This section is our reading, not Buffer's claim.</p>
        <ul>
          <li><strong>Each network shows content its own way.</strong> A carousel gives LinkedIn readers several reasons to stay on a post. TikTok is built around video. X began as text.</li>
          <li><strong>One file everywhere wastes the part you control.</strong> The idea is yours to reuse. The format is the part that should change for each place.</li>
          <li><strong>Links get fewer reactions.</strong> People tend to stay on the network. A post that sends them away may be shown less. We do not know the cause. Buffer reports the result.</li>
          <li><strong>Reach and engagement are different goals.</strong> Choose the one you want from each post. A launch needs reach, so lead with video. A loyal list needs engagement, so lead with slides or text. Most weeks you will want some of both.</li>
        </ul>
      </section>

      <section aria-labelledby="how">
        <h2 id="how">How to do it yourself</h2>
        <p>None of this needs PostJr.</p>
        <ol>
          <li><strong>Write the idea once, as one plain sentence.</strong> &quot;Most people post at the wrong time of week&quot; is an idea. A caption is not.</li>
          <li><strong>Cut a short video where video leads.</strong> That means TikTok, Threads and Pinterest in Buffer's data, and reels on Instagram when you want reach.</li>
          <li><strong>Turn it into slides for LinkedIn and Instagram.</strong> One point per slide, large text, and a last slide that asks for one thing.</li>
          <li><strong>Write it as text for X.</strong> Short, and with your view in the first line.</li>
          <li><strong>Put the link in a reply or your bio.</strong> This is our reading of the link data, not Buffer's advice. Test it against your own numbers.</li>
          <li><strong>Compare by network for a month.</strong> Note which format got the most replies on each network. Drop the format that never works for you.</li>
          <li><strong>Prefer the format you can make every week.</strong> Buffer says the best format is the one you can produce consistently.</li>
        </ol>
        <h3>One idea, four versions</h3>
        <p>Take the idea "write the whole week's posts in one sitting". This is our example. For X, write one line: the idea, plus the one trick that made it work for you. For LinkedIn, make five slides: the idea, two steps, a mistake to avoid, and a last slide that asks readers how they plan their week. For TikTok, film yourself saying the idea in 20 seconds, then showing your notes on screen. For Instagram, post the slides as a carousel, and cut the TikTok as a reel. The idea is the same in all four. The shape follows what each network rewards in Buffer's data.</p>
      </section>

      <section aria-labelledby="postjr">
        <h2 id="postjr">Where PostJr helps</h2>
        <p>The repetitive part is making and sending a version for each network. In PostJr you write one post, pick the accounts, and edit each network's version in its own preview, with the character count each network uses. On ${local("/schedule-x-posts", "X")}, Bluesky and Mastodon you can ${local("/guides/schedule-x-thread", "write a thread")}, so the first post carries the idea and a later part holds the link. LinkedIn takes only the first part of a thread, so add a link there by hand.</p>
        <p>${local("/schedule-linkedin-posts", "LinkedIn")} takes text, images or video, so upload a PDF carousel on LinkedIn itself. TikTok videos go to your TikTok inbox as drafts. Threads and Instagram are built, and connecting opens once each network approves PostJr's app. Try the ${local("/tools/character-counter", "character counter")} to see one idea measured for each network.</p>
      </section>`,
  },
]

const sourcesList = (list: ReadonlyArray<Source>) =>
  `<ul class="sources">${list.map(([label, href]) => `<li>${esc(label)}. ${a(href, esc(href))}. Checked ${DATE_LONG}.</li>`).join("")}</ul>`

/** The words a reader reads: the body without tags, at about 220 words a minute. */
const minutes = (html: string) => Math.max(1, Math.round(html.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length / 220))

const playbookPage = (p: Playbook): Page => {
  const path = `/playbooks/${p.slug}`
  const here = url(path)

  return {
    path,
    title: p.title,
    description: p.description,
    main: "doc",
    crumbs: [["Playbooks", "/playbooks"]],
    card: p.card,
    imageAlt: p.imageAlt,
    nodes: [
      {
        "@type": "BlogPosting",
        "@id": `${here}#article`,
        headline: p.headline,
        description: p.description,
        datePublished: PUBLISHED,
        dateModified: PUBLISHED,
        author: { "@id": `${ORIGIN}/#org` },
        publisher: { "@id": `${ORIGIN}/#org` },
        image: `${ORIGIN}${cardPath(path)}`,
        mainEntityOfPage: { "@id": `${here}#page` },
        inLanguage: "en",
      },
    ],
    body: `<article class="playbook">
      <h1>${esc(p.headline)}</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="byline">By PostJr. Published <time datetime="${PUBLISHED}">${DATE_LONG}</time>. Sources checked <time datetime="${SOURCES_CHECKED}">${DATE_LONG}</time>. ${minutes(p.body)} minute read.</p>
      ${p.body}
      <section aria-labelledby="sources">
        <h2 id="sources">Sources</h2>
        ${sourcesList(p.sources)}
      </section>
    </article>`,
  }
}

export const playbookPages = (): ReadonlyArray<Page> => PLAYBOOKS.map(playbookPage)

/** The two the home page shows, the closest to what PostJr does; the rest are one link away. */
const HOME_PLAYBOOKS = new Set(["how-often-to-post", "cross-posting-by-format"])

/** The home page's short block: the chosen playbooks' headlines and outcomes. */
export const playbookLinks = () => PLAYBOOKS.flatMap((p) => (HOME_PLAYBOOKS.has(p.slug) ? [{ path: `/playbooks/${p.slug}`, headline: p.headline, outcome: p.outcome }] : []))

export const playbooksPage = (): Page => ({
  path: "/playbooks",
  title: "Playbooks: What Worked on Social Media, and How to Copy It",
  description: "Social media playbooks: what worked for someone real, why it worked, and how to do it yourself, with every number linked to its source.",
  main: "doc",
  crumbs: [],
  card: ["Playbooks", "What worked for someone real, and how to do it yourself."],
  nav: "/playbooks",
  imageAlt: "PostJr playbooks: what worked, why, and how to do it yourself",
  body: `<h1>Playbooks</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">A playbook shows what worked for someone real, why it worked, and how to do it yourself. You do not need PostJr to follow one.</p>
      <ul class="cards">${PLAYBOOKS.map(
        (p) => `<li><h2><a href="/playbooks/${p.slug}">${esc(p.headline)}</a></h2><p>${esc(p.outcome)}</p><p class="meta">${minutes(p.body)} minute read</p></li>`,
      ).join("")}</ul>`,
})
