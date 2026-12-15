import { CHATGPT_PLUGIN } from "./facts.ts"
import { esc } from "./layout.ts"
import { limitsTableFor, networkDisplayName } from "./network-pages.ts"
import { NETWORK_PAGES } from "./networks.ts"
import { APP, type Faq, type Page } from "./page.ts"
import { requireTools } from "./mcp-tools.ts"
import { PRICE_TEXT } from "./plans.ts"

type Id = "mastodon" | "bluesky" | "telegram"

interface Copy {
  readonly path: string
  readonly title: string
  readonly description: string
  readonly headline: string
  readonly lede: string
  /** How the account connects: the part that differs from every other network. Done by you in PostJr, never by the agent. */
  readonly connect: ReadonlyArray<string>
  readonly prompts: ReadonlyArray<string>
  /** What an agent gets that is particular to this network. */
  readonly tools: ReadonlyArray<string>
  readonly extraLinks: string
  readonly faq: Faq
}

const COPY: Record<Id, Copy> = {
  mastodon: {
    path: "/mcp/mastodon",
    title: "Mastodon MCP Server: Schedule Posts From Claude | PostJr",
    description: "Let Claude, ChatGPT or Codex schedule Mastodon posts and threads through PostJr's MCP server. It checks each post against your own server's limits first.",
    headline: "Schedule Mastodon posts from Claude, ChatGPT or Codex",
    lede: "PostJr's MCP server lets your agent write, check and schedule posts to your Mastodon account. Mastodon servers set their own limits, so the check reads yours.",
    connect: [
      "You connect Mastodon yourself in PostJr: enter your server's address and sign in on it. An agent has no tool to connect an account.",
      "Once connected, PostJr reads your server's own post length, image count and file size limits, and the agent's check uses those, not Mastodon's defaults. To see what your server reports, use the server limits lookup below.",
      "Mastodon connects the account signed in on that server in your browser. For another account, sign out there first.",
    ],
    prompts: [
      "Post this to my Mastodon account tomorrow at 9:00 and tell me if it is over my server's limit.",
      "Turn these notes into a three-part thread for Mastodon and leave it as a draft.",
      "Which of my Mastodon posts failed this week, and why?",
    ],
    tools: [
      "check_post answers for each account the final text, its length, your server's limit and a list of problems, without saving anything.",
      "A thread goes out as replies, each part right away or after a wait. A part can also wait until the first post has a number of likes or replies.",
      "delete_publication deletes a published post from your server, and delete_from_networks does it for many.",
    ],
    extraLinks: `<p>Not sure what your server allows? <a href="/tools/mastodon-server-limits">Look up a server's limits</a>. For the calendar side, see <a href="/schedule-mastodon-posts">scheduling Mastodon posts</a>.</p>`,
    faq: [
      ["Can Claude schedule posts to Mastodon?", "Yes. Add PostJr's MCP address to Claude, sign in once, and ask. Claude can check the post against your server's limits, schedule it and wait for it to publish."],
      ["Does it use my server's character limit?", "Yes. When you connect the account, PostJr reads your server's own limits and checks each post against them."],
      ["Does it work with Pleroma, Akkoma or GoToSocial?", "PostJr is built for Mastodon's own API and does not promise support for Mastodon-compatible software."],
    ],
  },
  bluesky: {
    path: "/mcp/bluesky",
    title: "Bluesky MCP Server: Schedule Posts From Claude Code | PostJr",
    description: "Let Claude Code, Claude, ChatGPT or Codex schedule Bluesky posts and threads through PostJr's MCP server. It checks the 300-character and 3,000-byte limits first.",
    headline: "Schedule Bluesky posts from Claude Code, Claude, ChatGPT or Codex",
    lede: "To let Claude Code publish to Bluesky, add PostJr's MCP server with one command, sign in once, and connect your Bluesky account in PostJr with an app password. Claude Code can then write, check and schedule posts and threads, and PostJr publishes each one at its time from its own servers, even with your laptop closed.",
    connect: [
      "You connect Bluesky yourself in PostJr, with a handle and an app password that you can revoke in Bluesky at any time. PostJr never sees your main password. An agent has no tool to connect an account.",
    ],
    prompts: [
      "Schedule these three posts to Bluesky, one a day at 10:00 next week.",
      "Post this thread to Bluesky at 9:00 tomorrow and reply with the link once it is out.",
      "After my Bluesky post gets 20 likes, add a reply with the link to the repository.",
    ],
    tools: [
      "check_post counts graphemes and bytes the way Bluesky does and says which of the two limits a post breaks.",
      "A thread goes out as a chain of replies, and a part can wait for likes or replies on the first post.",
      "wait_for_publications waits for the posts to finish and returns their links or errors.",
      "delete_publication deletes a published post from Bluesky.",
    ],
    extraLinks: `<p>For the calendar side, see <a href="/schedule-bluesky-posts">scheduling Bluesky posts and threads</a>.</p>`,
    faq: [
      ["How do I let Claude Code publish posts to Bluesky?", "Run claude mcp add --transport http postjr https://app.postjr.com/mcp in your terminal, start claude, type /mcp, choose postjr and sign in. Connect Bluesky in PostJr with an app password, then ask Claude Code to schedule a post. A script of your own with Bluesky's @atproto/api package also works, but you write the limit checks yourself, and a scheduled post needs your computer on at its time."],
      ["Can Claude schedule Bluesky posts?", "Yes. Add PostJr's MCP address to Claude, sign in once, and ask. Claude can check the post against Bluesky's limits, schedule it and wait for it to publish."],
      ["Does the agent get my Bluesky password?", "No. PostJr connects Bluesky with an app password that you make in Bluesky and can delete there, and the agent has no tool to connect or read an account's credentials."],
      ["What does the check enforce?", "300 characters, counted as graphemes, and 3,000 bytes, plus the image and video limits in the table above."],
    ],
  },
  telegram: {
    path: "/mcp/telegram",
    title: "Telegram Channel MCP Server for Claude and ChatGPT | PostJr",
    description: "Let Claude, ChatGPT or Codex schedule posts to your Telegram channel or group through PostJr's MCP server, with Telegram's text and caption limits checked first.",
    headline: "Post to a Telegram channel from Claude, ChatGPT or Codex",
    lede: "PostJr's MCP server lets your agent write, check and schedule posts to a Telegram channel or group, through PostJr's bot.",
    connect: [
      "You connect Telegram yourself in PostJr, one channel or group at a time: PostJr shows a code, you add PostJr's bot to the chat as an administrator who can post, and send /connect and the code there. An agent has no tool to connect a chat.",
    ],
    prompts: [
      "Post this announcement to my Telegram channel tomorrow at 9:00 with the photo I uploaded.",
      "Check that this post fits Telegram's caption limit with a photo, and shorten it if it does not.",
      "Delete yesterday's post from the channel.",
    ],
    tools: [
      "check_post knows Telegram's two limits: 4,096 characters of text, or 1,024 when the post carries a photo or video.",
      "A post can be text, one photo, an album of up to 10 photos, or one video.",
      "Deleting works for a post less than 48 hours old, with delete_publication.",
      "Telegram offers no way to read a message back, so after a lost answer PostJr may not know whether a post went out. It says so, and does not send the post twice.",
      "PostJr sends the first part of a thread only.",
    ],
    extraLinks: `<p>For the calendar side, see <a href="/schedule-telegram-posts">scheduling Telegram channel posts</a>.</p>`,
    faq: [
      ["Can Claude post to a Telegram channel?", "Yes, once you have added PostJr's bot to the channel and connected it in PostJr. Add PostJr's MCP address to Claude, sign in once, and ask."],
      ["Can an agent delete a Telegram post?", "Yes, when the post is less than 48 hours old."],
      ["Can PostJr confirm a Telegram post went out?", "Usually, from Telegram's reply. Telegram offers no way to read a message back, so after a lost answer PostJr may not know, and it says so."],
    ],
  },
}

const NAMES: Record<Id, string> = { mastodon: "Mastodon", bluesky: "Bluesky", telegram: "Telegram" }

export const mcpPage = (id: Id): Page => {
  requireTools("check_post", "create_post", "schedule_post", "wait_for_publications", "delete_publication", "delete_from_networks", "list_channels")

  const copy = COPY[id]
  const name = NAMES[id]
  const network = NETWORK_PAGES.find((n) => n.id === id)!

  return {
    path: copy.path,
    title: copy.title,
    description: copy.description,
    main: "doc",
    crumbs: [["AI agents", "/agents"]],
    card: [`${name} MCP server`, "Claude, ChatGPT and Codex."],
    faq: copy.faq,
    logos: true,
    imageAlt: `${name} MCP server for PostJr`,
    body: `<h1>${esc(copy.headline)}</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">${esc(copy.lede)}</p>
      <p>Setup for Claude, ChatGPT and Codex is on the <a href="/agents">AI agents page</a>; in ChatGPT you can also <a href="${CHATGPT_PLUGIN}">install the PostJr plugin</a>. This page holds what is particular to ${name}.</p>

      <section aria-labelledby="connect">
        <h2 id="connect">Connect ${name}</h2>
        ${copy.connect.map((line) => `<p>${esc(line)}</p>`).join("\n        ")}
      </section>

      <section aria-labelledby="limits">
        <h2 id="limits">What the check enforces</h2>
        <p>An agent's <code>check_post</code> and every save use the same rules as the ${esc(networkDisplayName(id))} page. These are the limits${id === "mastodon" ? " on a default server; yours may differ" : ""}.</p>
        ${limitsTableFor(id)}
        <p>A check answers, for each account, the text that would be sent, its length, the limit and a list of problems. A post over a limit comes back with a problem naming it, and nothing is saved.</p>
      </section>

      <section aria-labelledby="prompts">
        <h2 id="prompts">Things to ask</h2>
        <ul class="prompts">${copy.prompts.map((p) => `<li>“${esc(p)}”</li>`).join("")}</ul>
      </section>

      <section aria-labelledby="tools-for">
        <h2 id="tools-for">What your agent gets for ${name}</h2>
        <ul>${copy.tools.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>
        ${copy.extraLinks}
        <p>See every tool on the <a href="/agents#tools">AI agents page</a>, or compare with <a href="/compare/mcp-schedulers">other schedulers' MCP servers</a>. Network page: <a href="${network.path}">${name}</a>.</p>
      </section>

      <p class="doc-cta"><a class="button" href="${APP}/">Start for $0</a></p>
      <p class="price">${PRICE_TEXT}</p>`,
  }
}

export const MCP_PAGE_IDS: ReadonlyArray<Id> = ["mastodon", "bluesky", "telegram"]
