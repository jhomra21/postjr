import { MASTODON_DEFAULTS, rulesFor } from "@postjr/domain/networks"
import { esc, logo } from "./layout.ts"
import { limitPageOf, NETWORK_PAGES } from "./networks.ts"
import { APP, type Faq, type Page } from "./page.ts"
import { PRICE_TEXT } from "./plans.ts"

const FAQ: Faq = [
  ["How does X count characters?", "A link counts as 23 characters whatever its length, and characters such as Chinese, Japanese and Korean count double. The limit is 280. This counter uses the same rules as PostJr's X posts."],
  ["Why is Bluesky's count different from the length of the text?", "Bluesky counts graphemes, the characters you see, so an emoji or a letter with an accent is one. It also limits a post to 3,000 bytes."],
  ["What is the Mastodon limit?", "500 on a default server, and each server can change it. The counter uses the default. PostJr reads your own server's limit once you connect it."],
  ["Does this tool send my text anywhere?", "No. The counting runs in your browser, and the text is not sent to PostJr or stored."],
]

export const countRow = (id: (typeof NETWORK_PAGES)[number]["id"], name: string, path: string) => {
  const rules = rulesFor(id)

  return `<li class="count-row" data-network="${id}">
            <div class="count-head"><a class="count-name" href="${path}">${logo(id)}${esc(name)}</a><span class="count-status">${rules.maxChars.toLocaleString("en")} left</span></div>
            <progress class="count-bar" max="${rules.maxChars}" value="0" aria-label="${esc(name)} characters used"></progress>
            <p class="count-problem" hidden></p>
          </li>`
}

export const counterPage = (): Page => ({
  path: "/tools/character-counter",
  title: `Social Media Character Counter for ${NETWORK_PAGES.length} Networks | PostJr`,
  description: "Paste a post and see its length on X, Bluesky, Mastodon, Threads, Instagram, LinkedIn and TikTok at once, counted the way each network counts. Free, in your browser.",
  main: "doc",
  crumbs: [],
  card: ["Social media character counter", "Every network at once, counted the way each one counts."],
  scripts: ["tools/character-counter.js"],
  logos: true,
  faq: FAQ,
  imageAlt: "PostJr's social media character counter",
  nodes: [
    {
      "@type": "WebApplication",
      name: "PostJr social media character counter",
      url: "https://postjr.com/tools/character-counter",
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Any",
      browserRequirements: "Requires JavaScript",
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      publisher: { "@id": "https://postjr.com/#org" },
    },
  ],
  body: `<h1>Social media character counter</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Paste or type a post. See how long it is on all ${NETWORK_PAGES.length} networks listed here, counted the way each network counts: links, emoji, mentions and all.</p>
      <noscript><p class="note">The counter needs JavaScript. The limits are listed beside each network.</p></noscript>

      <label class="count-label" for="draft">Your post</label>
      <textarea id="draft" class="count-input" rows="7" placeholder="Write or paste your post here" spellcheck="true"></textarea>
      <p class="count-total" id="total" aria-live="polite">0 characters, 0 words</p>

      <ul class="count-list">
          ${NETWORK_PAGES.map((n) => countRow(n.id, n.name, n.path)).join("\n          ")}
      </ul>
      <p class="price">For one network's rules in full, open its checker: ${NETWORK_PAGES.flatMap((n) => (limitPageOf(n.id) ? [`<a href="${limitPageOf(n.id)}">${esc(n.name)} character limit</a>`] : [])).join(", ")}.</p>
      <p class="price">Mastodon uses its default limit here; <a href="/tools/mastodon-server-limits">look up your own server's limit</a>. Instagram and TikTok also need an image or a video, which this tool does not check. PostJr checks that when you save the post.</p>
      <p class="doc-cta"><a class="button" href="${APP}/">Schedule it with PostJr</a></p>
      <p class="price">${PRICE_TEXT}</p>`,
})

const mb = (bytes: number) => `${bytes / 1024 / 1024} MB`

/** Mastodon's defaults in one sentence, from the same numbers PostJr checks posts against. */
const MASTODON_DEFAULT_LIMITS = `${MASTODON_DEFAULTS.maxChars} characters a post, ${MASTODON_DEFAULTS.maxImages} images or videos, links counted as ${MASTODON_DEFAULTS.urlLength} characters, images up to ${mb(MASTODON_DEFAULTS.imageBytes)} and videos up to ${mb(MASTODON_DEFAULTS.videoBytes)}`

const LIMITS_FAQ: Faq = [
  ["What are Mastodon's default instance limits?", `${MASTODON_DEFAULT_LIMITS}. A server, also called an instance, can change any of them, so look up your own.`],
  ["How does the tool find a server's limits?", "Your browser asks the server you type for its public instance document, at /api/v2/instance and, if that fails, /api/v1/instance, and shows the limits in it. The request goes from your browser to that server, and nothing goes through PostJr."],
  ["Why is a server's limit not 500?", "500 characters is Mastodon's default. A server's admin can change it, and some servers raise it. The lookup shows what the server reports, and marks a value that is Mastodon's default."],
  ["Why does the tool say it could not read a server?", "The server has to let other websites read its public data (CORS). Mastodon allows this by default, but a server can turn it off, be down, or run software that does not offer the endpoint. The server's own About page lists the same limits."],
  ["Does it work for Pleroma, Akkoma or GoToSocial?", "It reads Mastodon's instance document and shows what a server reports, so a server that offers the same document may answer. PostJr does not promise to post to Mastodon-compatible software."],
  ["Does PostJr use these limits?", "Yes. When you connect a Mastodon account, PostJr reads the same document and checks each post against that server's limits before it is saved."],
  ["Does the server see my address?", "Yes. The request goes from your browser to the server you typed, as any visit would. PostJr receives nothing."],
]

export const mastodonLimitsPage = (): Page => ({
  path: "/tools/mastodon-server-limits",
  title: "Mastodon Instance Limits Lookup: Characters and Media | PostJr",
  description: `Mastodon's default instance limits are ${MASTODON_DEFAULTS.maxChars} characters and ${MASTODON_DEFAULTS.maxImages} images or videos a post. Type a server to see its own post length and file sizes. Free, in your browser.`,
  main: "doc",
  crumbs: [],
  card: ["Mastodon instance limits", "Type a server. See its real post length."],
  scripts: ["tools/mastodon-limits.js"],
  faq: LIMITS_FAQ,
  imageAlt: "PostJr's Mastodon instance limits lookup",
  nodes: [
    {
      "@type": "WebApplication",
      name: "PostJr Mastodon instance limits lookup",
      url: "https://postjr.com/tools/mastodon-server-limits",
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Any",
      browserRequirements: "Requires JavaScript",
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      publisher: { "@id": "https://postjr.com/#org" },
    },
  ],
  body: `<h1>Mastodon instance limits lookup</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">Mastodon's default instance limits are ${MASTODON_DEFAULT_LIMITS}. Each server, or instance, can change them. Type yours to see the limits it reports.</p>
      <noscript><p class="note">The lookup needs JavaScript. A server's About page lists its limits too.</p></noscript>

      <form id="lookup" novalidate>
        <label class="count-label" for="server">Mastodon server</label>
        <input id="server" class="count-input" type="text" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="example.social" />
        <p><button class="button" type="submit">Look up limits</button></p>
      </form>
      <p class="price" id="status" role="status"></p>

      <div id="result" class="table-wrap" hidden>
        <table>
          <caption class="sr-only">Limits the server reports</caption>
          <thead><tr><th scope="col">What</th><th scope="col">Limit</th></tr></thead>
          <tbody></tbody>
        </table>
      </div>

      <p>PostJr reads the same document when you connect a Mastodon account, and checks every post against it. See <a href="/schedule-mastodon-posts">scheduling Mastodon posts</a>, <a href="/mcp/mastodon">the Mastodon MCP page</a> for agents, or count a draft on every network with the <a href="/tools/character-counter">character counter</a>.</p>
      <p class="doc-cta"><a class="button" href="${APP}/">Schedule it with PostJr</a></p>
      <p class="price">${PRICE_TEXT}</p>`,
})
