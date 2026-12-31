import { esc } from "./layout.ts"
import { APP, type Faq, type Page } from "./page.ts"
import { PRICE, PRICE_TEXT } from "./plans.ts"

const code = (text: string) => `<pre><code>${esc(text)}</code></pre>`

const FAQ: Faq = [
  ["What do I need to run the PostJr CLI?", "Node 20 or newer and a PostJr account. Install it with npm install -g postjr, or run it with npx postjr."],
  ["Does the CLI cost extra?", `No. It is in every plan, from ${PRICE.starter} a month.`],
  ["Where does the CLI keep my API key?", "In a config file only you can read (~/.config/j-post/config.json, or %APPDATA%\\j-post\\config.json on Windows). The key is read from a prompt or from stdin, never from a flag, because process lists show flags. For CI, set POSTJR_API_KEY instead and nothing is saved."],
  ["Can a script or an AI agent use it?", "Yes. Every command prints JSON on stdout. A failure prints a JSON problem on stderr and exits with code 1, so a script can branch on it."],
  ["Is the CLI the same as the API?", "It calls the same REST API as the web app and the MCP server, so it sends what they send and is held to the same limits."],
]

/** The /cli page: how to install and sign in to the npm package `postjr` (apps/cli/npm), with commands taken from apps/cli/src/main.ts. */
export const cliPage = (): Page => ({
  path: "/cli",
  title: "PostJr CLI: Schedule Social Posts From the Command Line",
  description: "Install the PostJr command line with npm, sign in with an API key, and draft, schedule and follow social posts from a terminal, a script or CI. JSON output.",
  main: "doc",
  crumbs: [],
  card: ["PostJr command line", "Draft, schedule and follow posts from a terminal."],
  faq: FAQ,
  imageAlt: "PostJr's command line",
  nodes: [
    {
      "@type": "SoftwareApplication",
      name: "PostJr CLI",
      url: "https://postjr.com/cli",
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Windows, macOS, Linux (Node 20 or newer)",
      installUrl: "https://www.npmjs.com/package/postjr",
      description: "Command-line client for PostJr's REST API: draft, schedule and follow social posts, with JSON output.",
      publisher: { "@id": "https://postjr.com/#org" },
    },
  ],
  body: `<h1>PostJr on the command line</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">The <code>postjr</code> command drafts, schedules and follows social posts from a terminal, a shell script or a CI job. It calls the same <a href="/api">REST API</a> as the web app, and prints JSON.</p>

      <section aria-labelledby="install">
        <h2 id="install">Install</h2>
        <p>You need Node 20 or newer.</p>
        ${code("npm install -g postjr")}
        <p>Or run it without installing:</p>
        ${code("npx postjr --help")}
      </section>

      <section aria-labelledby="login">
        <h2 id="login">Sign in</h2>
        <p>Make an API key in PostJr under Settings, then Developer access. Then run:</p>
        ${code("postjr login")}
        <p>It asks for the key (nothing is echoed), checks it against PostJr and saves it. In CI, skip the login and set <code>POSTJR_API_KEY</code> in the environment. To use another PostJr instance, add <code>--url</code> to <code>postjr login</code>, or set <code>POSTJR_URL</code>.</p>
      </section>

      <section aria-labelledby="examples">
        <h2 id="examples">Examples</h2>
        <p>List your connected accounts and copy the ids of the ones you want:</p>
        ${code("postjr channels list")}
        <p>Save a draft. With no account named, nothing is scheduled:</p>
        ${code('postjr posts create "Launch notes"')}
        <p>Schedule a post on two accounts. <code>--at</code> is ISO 8601 with an offset or Z; leave it out to publish at once:</p>
        ${code('postjr posts create "Shipped dark mode" --channel <id> --channel <id> --at 2026-12-01T09:00:00Z')}
        <p>Upload an image, then attach it by the id the upload prints:</p>
        ${code('postjr media upload ./screenshot.png\npostjr posts create "New look" --media <asset id> --channel <id>')}
        <p>Wait for a post to finish publishing, or list what failed:</p>
        ${code("postjr publications wait <publication id>\npostjr publications list --state failed")}
        <p>The publication id stays the same when you edit or reschedule a waiting post, so a script can keep it. If a copy was already tried or failed, you get a new one with a new id.</p>
        <p>Every command has <code>--help</code>. Other commands cover posts that repeat, client review links, analytics, webhooks and RSS feeds.</p>
      </section>

      <section aria-labelledby="scripts">
        <h2 id="scripts">In scripts and CI</h2>
        <p>Output is one JSON line on stdout, so it pipes to <code>jq</code>. A failure, a mistyped command included, prints a JSON problem on stderr and exits with code 1. A post create can carry an <code>--id</code> (an uppercase ULID), so a retry never makes a second post.</p>
        <p>For an agent that talks MCP, see <a href="/agents">AI agents</a>. For plain HTTP, the <a href="/api">API reference</a> lists every endpoint. The <a href="/features">features</a> page covers what else PostJr does.</p>
      </section>

      <p class="doc-cta"><a class="button" href="${APP}/">Start for $0</a></p>
      <p class="price">${PRICE_TEXT}</p>`,
})
