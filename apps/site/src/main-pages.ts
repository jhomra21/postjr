import { PLANS, TRIAL_DAYS, TRIAL_POSTS_PER_DAY } from "@postjr/domain/billing"
import { NOT_YET, PRODUCT_DESCRIPTION } from "./facts.ts"
import { logo } from "./layout.ts"
import { isComingSoon, liveNetworkCount, liveNetworkNames, NO_FACEBOOK, soonNetworkNames } from "./network-pages.ts"
import { NETWORK_PAGES } from "./networks.ts"
import { APP, CHECKED, ORIGIN, type Faq, type Page } from "./page.ts"
import { playbookLinks } from "./playbook-pages.ts"

import { monthlyWords, offers, PLAN_PRICES, planCards, PLANS_SENTENCE, PRICE, PRICE_TEXT } from "./plans.ts"

const PRICE_LINE = `<p class="price">${PRICE_TEXT}</p>`

const START = `<p class="doc-cta"><a class="button" href="${APP}/">Start for $0</a></p>
      ${PRICE_LINE}`

const SOFTWARE = {
  "@type": "SoftwareApplication",
  "@id": `${ORIGIN}/#app`,
  name: "PostJr",
  url: `${ORIGIN}/`,
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
  description: `${PRODUCT_DESCRIPTION}. Schedule posts to ${liveNetworkNames()} from one calendar, by hand or through an AI agent.`,
  offers,
}

const networkChips = () => `<ul class="chips">${NETWORK_PAGES.map((n) => `<li><a href="${n.path}">${logo(n.id)}${n.name}</a></li>`).join("")}</ul>`

const HOME_FAQ: Faq = [
  ["What is PostJr?", `PostJr is ${PRODUCT_DESCRIPTION.toLowerCase()}. You write once, pick the accounts, choose a time, and it publishes at that time.`],
  ["How much does PostJr cost?", `${PLANS_SENTENCE} You start with ${TRIAL_DAYS} days free on any plan. A card is required, and it is charged on day ${TRIAL_DAYS}.`],
  ["Which networks does PostJr publish to?", `${liveNetworkNames({ linkedin: "LinkedIn (personal profiles)" })}. ${soonNetworkNames()} are coming soon, once each network approves PostJr. ${NO_FACEBOOK}`],
  ["Can an AI agent schedule posts for me?", "Yes. Add PostJr's MCP address to Claude, Claude Code, Codex or ChatGPT, sign in once, and ask. The agent can check a post against each network's limits, schedule it, wait for it to publish and delete it from the network. The same API is open to scripts through API keys."],
  ["Does PostJr post when my computer is off?", "Yes. Publishing runs on Cloudflare, so no tab or laptop has to be open at the time."],
]

/** The home page body is the page the site always had; its network lists and links to the new pages are the changes. */
const homeBody = () => {
  const live = NETWORK_PAGES.filter((n) => !isComingSoon(n.id))
  const soon = NETWORK_PAGES.filter((n) => isComingSoon(n.id))

  return `<section class="hero">
        <h1>Schedule your social posts yourself, or let your AI agent do it</h1>
        <div class="wave" aria-hidden="true"></div>
        <p class="lede">Write a post, pick your accounts and a time, and PostJr publishes it then. Or ask Claude, ChatGPT or Codex to. Every post is checked against each network's limits first.</p>
        <div class="actions">
          <a class="button" href="${APP}/">Start for $0</a>
        </div>
        <p class="price">${TRIAL_DAYS} days free, then from ${PRICE.starter} a month.</p>
      </section>

      <section class="see" aria-labelledby="see-title">
        <h2 id="see-title" class="sr-only">See PostJr at work</h2>
        <div class="tabs" role="tablist" aria-label="How you use PostJr">
          <button type="button" role="tab" id="tab-agentic" aria-controls="panel-agentic" aria-selected="true">Agentic</button>
          <button type="button" role="tab" id="tab-classic" aria-controls="panel-classic" aria-selected="false" tabindex="-1">Classic</button>
        </div>

        <div id="panel-agentic" role="tabpanel" aria-labelledby="tab-agentic" class="panel" tabindex="0">
          <h3 class="panel-title">Agentic</h3>
          <p class="panel-lede">Tell your agent what to post and when. It uses the same calendar.</p>
          <p class="panel-lede panel-detail">Asked: ChatGPT or Claude Code for four posts. PostJr: puts them on the calendar and checks each network's version. Result: one post is moved to a new time, then publishes at that time.</p>
          <!-- Rendered by e2e/render-demo-video.ts. site.js plays it without controls while this tab is open (a click pauses it), unless the visitor prefers reduced motion; a phone gets the 1280 file. -->
          <figure class="demo">
            <video id="agentic-video" controls muted loop playsinline preload="none" poster="/demos/postjr-agentic-poster.png" width="1920" height="1080" data-small="/demos/postjr-agentic-1280.mp4" aria-label="PostJr with an AI agent: ask ChatGPT or Claude Code for four posts, see them on the calendar, move one, check each network's version, and watch it publish at its time.">
              <source src="/demos/postjr-agentic.mp4" type="video/mp4" />
            </video>
          </figure>
        </div>

        <div id="panel-classic" role="tabpanel" aria-labelledby="tab-classic" class="panel">
          <h3 class="panel-title">Classic</h3>
          <p class="panel-lede">Write a post, pick your accounts, choose a time. It goes out at that time.</p>
          <p class="panel-lede panel-detail">Done by hand: a new post, accounts chosen, words and a photo added. PostJr: checks each network's version and puts the post on the calendar. Result: a drag moves it, and it publishes at its time.</p>
          <!-- Rendered by e2e/render-demo-video.ts classic; site.js plays it like the Agentic one. -->
          <figure class="demo">
            <video id="classic-video" controls muted loop playsinline preload="none" poster="/demos/postjr-classic-poster.png" width="1920" height="1080" data-small="/demos/postjr-classic-1280.mp4" aria-label="PostJr used by hand: open a new post, choose accounts, type the words, add a photo, check each network's version, pick a time, then see it on the calendar, move it with a drag and watch it publish at its time.">
              <source src="/demos/postjr-classic.mp4" type="video/mp4" />
            </video>
          </figure>
        </div>
      </section>

      <section class="reach reveal" aria-label="Networks and agents">
        <div class="networks">
          <ul class="network-list" aria-label="Publishes to">
            ${live.map((n) => `<li><a href="${n.path}">${logo(n.id)}${n.name}</a></li>`).join("\n            ")}
          </ul>
          <ul class="network-list soon" aria-label="Coming soon">
            ${soon.map((n) => `<li><a href="${n.path}">${logo(n.id)}${n.name}</a></li>`).join("\n            ")}
            <li class="soon-tag">Coming soon</li>
          </ul>
        </div>

        <a class="door" href="/agents">
          <span class="door-text"><strong>Using Claude, ChatGPT or Codex?</strong> Connect it in a minute.</span>
          <span class="door-go" aria-hidden="true">Set up your agent →</span>
        </a>
      </section>

      <section class="about reveal" aria-labelledby="about-title">
        <h2 id="about-title" class="sr-only">What you get</h2>
        <ul>
          <li>
            <h3>Schedule once. It goes out at that time.</h3>
            <p>Write the post, pick your accounts, choose a time. PostJr publishes it at that time.</p>
          </li>
          <li>
            <h3>See each network's version.</h3>
            <p>Every network gets its own preview and its own edits, so you catch a cut-off line or a wrong image before it goes live. <a href="/features">All features</a>.</p>
          </li>
          <li>
            <h3>Your agent uses the same API you do.</h3>
            <p>It can check a post against each network's limits, schedule it, wait for it to publish, and delete it from the network. You can cut an agent's access in Settings at any time. <a href="/agents">How to connect an agent</a>.</p>
          </li>
        </ul>
        <p class="pricing">Start for $0 today: ${TRIAL_DAYS} days free, card required. After that plans start at ${monthlyWords("starter")}. <a href="/pricing">See the three plans</a>.</p>
        <p class="pricing">See how PostJr compares with <a href="/vs/buffer">Buffer</a>, <a href="/vs/postiz">Postiz</a> and <a href="/vs/post-bridge">Post Bridge</a>.</p>
        <p class="signin-note">Signing in with Google or GitHub is only used to create and sign in to your PostJr account. PostJr sees your name and email, and has no access to your Gmail, Drive or contacts.</p>
      </section>`
}

const homePlaybooks = () => `
      <section class="about playbook-picks reveal" aria-labelledby="playbooks-title">
        <h2 id="playbooks-title" class="about-title">Playbooks</h2>
        <ul>
          ${playbookLinks()
            .map((p) => `<li><h3><a href="${p.path}">${p.headline}</a></h3><p>${p.outcome}</p></li>`)
            .join("\n          ")}
        </ul>
        <p class="pricing"><a href="/playbooks">All playbooks</a></p>
      </section>`

export const homePage = (): Page => ({
  path: "/",
  title: "PostJr: Social Media Scheduler for You and Your AI Agent",
  description: `Schedule posts to ${liveNetworkNames()}, by hand or through your AI agent. ${TRIAL_DAYS} days free, from ${PRICE.starter} a month.`,
  body: homeBody(),
  main: "",
  crumbs: [],
  card: ["Your social posts, handled.", "By you or your AI agent."],
  faq: HOME_FAQ,
  afterFaq: homePlaybooks(),
  nodes: [SOFTWARE],
  scripts: ["site.js"],
  logos: true,
  imageAlt: "PostJr's week calendar with scheduled posts for several accounts",
})

const PRICING_FAQ: Faq = [
  ["How does the free trial work?", `You start for $0 today. A card is required. PostJr charges the card on day ${TRIAL_DAYS} unless you cancel first. A workspace gets one trial, and so does a card. During the trial you can connect up to your plan's number of different accounts, up to ${TRIAL_POSTS_PER_DAY} posts go out a day, and X numbers (post metrics and followers) start when your plan starts. You can start your plan early from Settings, Billing.`],
  ["What counts as a connected account?", "Each connected social account counts as one: an X profile, a Bluesky account, a Mastodon account, a LinkedIn profile. A disconnected account does not count. At your plan's limit, a new account is refused until you disconnect one or move to a bigger plan. One post can go to as many accounts as your plan allows."],
  ["Is there a limit on posts?", `No. A plan limits connected accounts and how often post numbers refresh, not how many posts you schedule. During the ${TRIAL_DAYS}-day free trial, up to ${TRIAL_POSTS_PER_DAY} posts go out a day.`],
  ["Can I change plan?", "Yes. In Settings, then Billing, you can move to another plan or switch between monthly and yearly. A downgrade disconnects nothing, but a post can then go to only as many accounts as the smaller plan allows."],
  ["Can I cancel at any time?", "Yes. You cancel yourself in the Stripe billing portal, with no message to us."],
  ["What happens if a payment fails?", "You have 7 days from the first failed payment to fix it. After that PostJr stops you from connecting accounts or scheduling new posts. Posts already scheduled keep publishing, and drafts and published posts are never touched."],
  ["Are the API, the command line and the MCP server extra?", "No. They are in every plan."],
]

export const pricingPage = (): Page => ({
  path: "/pricing",
  title: `PostJr Pricing: Three Plans, From ${PRICE.starter} a Month`,
  description: `${PLAN_PRICES}. Every feature, API and MCP in all. ${TRIAL_DAYS} days free, card required.`,
  main: "doc doc-wide",
  crumbs: [],
  card: [`Three plans. From ${PRICE.starter} a month.`, `${PLANS.starter.accounts}, ${PLANS.pro.accounts} or ${PLANS.agency.accounts} accounts. ${TRIAL_DAYS} days free.`],
  faq: PRICING_FAQ,
  nodes: [SOFTWARE],
  nav: "/pricing",
  imageAlt: `PostJr pricing: ${PLAN_PRICES}`,
  body: `<h1>Three plans, from ${PRICE.starter} a month</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">The plans differ in how many accounts you connect and how often post numbers refresh. Every feature is in every plan. You start with ${TRIAL_DAYS} days free.</p>

      ${planCards(`${APP}/`, liveNetworkCount())}
      <p class="price">During the trial: up to ${TRIAL_POSTS_PER_DAY} posts a day, and X post numbers start when your plan does.</p>
      <p class="price">$0 today. Card required, charged on day ${TRIAL_DAYS}. Pay monthly or yearly. No limit on posts once your plan starts, and you cancel any time in the billing portal. Sales tax is added at checkout where it applies.</p>

      <section aria-labelledby="every">
        <h2 id="every">In every plan</h2>
        <p>All ${liveNetworkCount()} live networks, and each new one when it opens, plus the calendar, drafts, recurring posts, threads and review links, and the REST API, command line, MCP server and webhooks. An account counts while it is connected, on any network. A plan also limits how many accounts one post can go to, to the same number.</p>
      </section>

      <section aria-labelledby="not">
        <h2 id="not">What no plan includes</h2>
        <p>PostJr is a scheduler. It reads post numbers only where a network reports them (X, Bluesky and Mastodon today), and it has no inbox for comments, no AI post writing or image generation, and no team seats: one person owns a workspace. ${NO_FACEBOOK}</p>
        <p>If you need those, <a href="/alternatives">compare the alternatives</a>, or read PostJr against <a href="/vs/buffer">Buffer</a>, <a href="/vs/postiz">Postiz</a> and <a href="/vs/post-bridge">Post Bridge</a>. We list what each one costs, as of ${CHECKED}.</p>
      </section>

      <section aria-labelledby="where">
        <h2 id="where">Where your money goes</h2>
        <p>Payment runs through Stripe. PostJr keeps no card data.</p>
      </section>`,
})

export const featuresPage = (): Page => ({
  path: "/features",
  title: "PostJr Features: Scheduling, Previews, Threads, API and MCP",
  description: "What PostJr does: one calendar, a preview and checks for each network, threads, recurring posts, review links, and one API for the app, the CLI and AI agents.",
  main: "doc",
  crumbs: [],
  card: ["What PostJr does", "Calendar, previews, threads, review links, one API."],
  nav: "/features",
  logos: true,
  imageAlt: "PostJr features",
  body: `<h1>What PostJr does</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">PostJr is ${PRODUCT_DESCRIPTION.toLowerCase()}. These are the parts it has, and the parts it does not have.</p>
      ${networkChips()}
      <p>${soonNetworkNames()} are coming soon, once each network approves PostJr. ${NO_FACEBOOK} Each network above has a page with its exact limits.</p>

      <section aria-labelledby="schedule">
        <h2 id="schedule">Schedule once, published at that time</h2>
        <p>Write a post, pick the accounts, choose a time. PostJr publishes it at that time. The calendar shows scheduled, publishing, published and failed posts for every account. You can drag a post to a new time, duplicate it, or keep it as a draft.</p>
        <p>PostJr never fills in a time for you. Schedule stays disabled until you choose one.</p>
      </section>

      <section aria-labelledby="versions">
        <h2 id="versions">See each network's version</h2>
        <p>Every network gets its own preview and its own edits. PostJr counts characters the way each network does, flags a post that breaks a limit before you schedule it, and says why a failed post failed. Try it with the <a href="/tools/character-counter">character counter</a>.</p>
      </section>

      <section aria-labelledby="threads">
        <h2 id="threads">Threads and recurring posts</h2>
        <p>On X, Bluesky, Mastodon, Discord and Slack you can write a thread. The rest goes out at once, after a wait, or once the first post gets the likes or comments you choose. A post can repeat daily, weekly or monthly in a time zone you choose, and end on a date or after a number of posts.</p>
      </section>

      <section aria-labelledby="media">
        <h2 id="media">Images and video</h2>
        <p>PostJr crops, trims and compresses images and video in your browser, so the file fits each network's limits. It removes location data from images and video, and suggests alt text with AI, which you can edit.</p>
      </section>

      <section aria-labelledby="review">
        <h2 id="review">Review links and groups</h2>
        <p>Send a client a link to one post. They can read it, leave comments, approve it or ask for changes, without a PostJr account. Group accounts by client or brand to select them together.</p>
        <p>PostJr can also turn the items of an RSS or Atom feed into drafts. It never publishes them on its own.</p>
      </section>

      <section aria-labelledby="numbers">
        <h2 id="numbers">Post numbers</h2>
        <p>PostJr reads likes, replies and reposts for published posts on X, Bluesky and Mastodon, and views on X, a few times in the first 30 days. It also keeps follower counts. LinkedIn reports no numbers to PostJr yet.</p>
      </section>

      <section aria-labelledby="api">
        <h2 id="api">One API for the app, the command line and your agent</h2>
        <p>The web app, the command line and the MCP server all call the same REST API, so an agent can do what you do. It can check a post against each network's limits before saving it, retry a create safely, wait for a post to publish, and delete a published post from the network where the network allows it. Webhooks tell your tools when a post changes state. <a href="/agents">Connect Claude, Codex or ChatGPT</a>, use the <a href="/cli">command line</a>, or read the <a href="/api">API reference</a>.</p>
      </section>

      <section aria-labelledby="not">
        <h2 id="not">What PostJr does not do yet</h2>
        <ul>${NOT_YET.map((line) => `<li>${line}</li>`).join("")}</ul>
        <p>See how that compares with <a href="/vs/buffer">Buffer</a>, <a href="/vs/postiz">Postiz</a> and <a href="/vs/post-bridge">Post Bridge</a>.</p>
      </section>
      ${START}`,
})
