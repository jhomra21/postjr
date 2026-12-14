import { readFileSync } from "node:fs"
import { ABUSE } from "@postjr/domain/abuse"
import { TRIAL_DAYS } from "@postjr/domain/billing"
import { esc } from "./layout.ts"
import { AGENT_CANNOT } from "./facts.ts"
import { effectWords, mcpTools, requireTools } from "./mcp-tools.ts"
import { approvalSentence, awaitsApproval, liveNetworkNames } from "./network-pages.ts"
import { NETWORK_PAGES } from "./networks.ts"
import { CHECKED_LONG, type Faq, type Page } from "./page.ts"
import { PRICE, PRICE_TEXT } from "./plans.ts"
import { videoNote } from "./videos.ts"

const tableOfTools = () => {
  const rows = mcpTools()
    .map((t) => `<tr><th scope="row"><code>${t.name}</code></th><td>${esc(t.title)}</td><td>${effectWords(t.effect)}</td></tr>`)
    .join("")

  return `<section aria-labelledby="tools">
  <h2 id="tools">Every tool your agent gets</h2>
  <p>This table is read from PostJr's MCP server when this page is built, so it lists the tools the server has today.</p>
  <div class="table-wrap"><table><caption class="sr-only">The tools of PostJr's MCP server</caption><thead><tr><th scope="col">Tool</th><th scope="col">What it does</th><th scope="col">Changes anything?</th></tr></thead><tbody>${rows}</tbody></table></div>
</section>`
}

const safety = () => {
  requireTools("check_post", "set_review_requirement", "delete_from_networks", "wait_for_publications", "create_posts")

  return `<section aria-labelledby="safe">
  <h2 id="safe">How it stays safe</h2>
  <ul>
    <li>You approve each agent app in your browser. Settings lists every connected app with the date you approved it and the date it last ran, and revoking one cuts its access at once.</li>
    <li><code>check_post</code> checks a post against each network's limits without saving it, and says which limit a post breaks before anything is scheduled.</li>
    <li>A create can carry an <code>id</code>, so a retry of the same call never makes a second post.</li>
    <li><code>set_review_requirement</code> holds a post until a reviewer approves it.</li>
    <li>Tools that change or delete data are marked destructive, and tools that only read are marked read-only, so a client can ask you first.</li>
    <li>A workspace is limited to ${ABUSE.requestsPerMinute} requests a minute and ${ABUSE.postsPerDay} new posts a day. Over the limit, the server tells the agent how many seconds to wait.</li>
  </ul>
  <h2 id="cannot">What your agent cannot do</h2>
  <ul>${AGENT_CANNOT.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>
</section>`
}

const links = () => `<section aria-labelledby="more-agent">
  <h2 id="more-agent">Where it posts</h2>
  <p>PostJr's MCP server posts to ${esc(liveNetworkNames())}. Each network has a page with its limits: ${NETWORK_PAGES.filter((n) => !awaitsApproval(n.id))
    .map((n) => `<a href="${n.path}">${esc(n.name)}</a>`)
    .join(", ")}. ${esc(approvalSentence())}</p>
  <p>Network pages for agents: <a href="/mcp/mastodon">Mastodon</a>, <a href="/mcp/bluesky">Bluesky</a> and <a href="/mcp/telegram">Telegram</a>. See <a href="/features">all features</a>, <a href="/pricing">pricing</a>, the <a href="/api">API reference</a>, the <a href="/cli">command line</a>, <a href="/compare/mcp-schedulers">how MCP schedulers compare</a>, the <a href="/best/social-media-scheduler-api">best schedulers with an API</a>, and <a href="/vs/buffer">PostJr vs Buffer</a>, <a href="/vs/postiz">Postiz</a> and <a href="/vs/post-bridge">Post Bridge</a>.</p>
</section>`

const FAQ: Faq = [
  ["Can Claude schedule posts to Bluesky and Mastodon?", "Yes. Add PostJr's MCP address to Claude, sign in once, and ask. Claude can check a post against Bluesky's and your Mastodon server's limits, schedule it, and wait for it to publish."],
  ["Can an agent publish without asking me?", "Yes, once you have signed in and approved the app: a tool can publish a post at once. Tools that change data are marked destructive so a client can ask first, and you can hold a post until a reviewer approves it."],
  ["Which networks can the MCP server post to?", `PostJr posts to ${liveNetworkNames()}. ${approvalSentence()}`],
  ["Does the MCP server cost extra?", `No. It is in every plan, from ${PRICE.starter} a month. You start with ${TRIAL_DAYS} days free, and a card is required.`],
  ["How do I stop an agent?", "Open Settings in PostJr. Connected agent apps are listed beside your API keys, with the dates they were approved and last used. Revoking one cuts its access at once."],
]

/** The agents page: setup steps from content/agents.html around sections built from the code, so the tool list and the limits cannot drift. */
export const agentsPage = (): Page => {
  const source = readFileSync(new URL("../content/agents.html", import.meta.url), "utf8")

  return {
    path: "/agents",
    title: "Social Media MCP Server for Claude, ChatGPT and Codex | PostJr",
    description: `Let Claude, ChatGPT or Codex schedule posts to ${liveNetworkNames()}. Add app.postjr.com/mcp and ask.`,
    main: "doc",
    crumbs: [],
    card: ["Social media MCP server", "Claude, ChatGPT and Codex. One address."],
    faq: FAQ,
    nav: "/agents",
    imageAlt: "PostJr's MCP server for Claude, ChatGPT and Codex",
    body: source
      .replace("{{LIVE}}", esc(liveNetworkNames()))
      .replace("{{SAFETY}}", safety())
      .replace("{{TOOLS}}", tableOfTools())
      .replace("{{LINKS}}", links())
      .replace("{{CHECKED_LONG}}", CHECKED_LONG)
      .replace("{{PRICE_TEXT}}", PRICE_TEXT)
      .replace("{{VIDEO}}", videoNote("claude")),
  }
}
