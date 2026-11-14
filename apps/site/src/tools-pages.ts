import { rulesFor } from "@postjr/domain/networks"
import { esc, logo } from "./layout.ts"
import { NETWORK_PAGES } from "./networks.ts"
import { APP, type Faq, type Page } from "./page.ts"

const FAQ: Faq = [
  ["How does X count characters?", "A link counts as 23 characters whatever its length, and characters such as Chinese, Japanese and Korean count double. The limit is 280. This counter uses the same rules as PostJr's X posts."],
  ["Why is Bluesky's count different from the length of the text?", "Bluesky counts graphemes, the characters you see, so an emoji or a letter with an accent is one. It also limits a post to 3,000 bytes."],
  ["What is the Mastodon limit?", "500 on a default server, and each server can change it. The counter uses the default. PostJr reads your own server's limit once you connect it."],
  ["Does this tool send my text anywhere?", "No. The counting runs in your browser, and the text is not sent to PostJr or stored."],
]

const row = (id: (typeof NETWORK_PAGES)[number]["id"], name: string, path: string) => {
  const rules = rulesFor(id)

  return `<li class="count-row" data-network="${id}">
            <div class="count-head"><a class="count-name" href="${path}">${logo(id)}${esc(name)}</a><span class="count-status">${rules.maxChars.toLocaleString("en")} left</span></div>
            <progress class="count-bar" max="${rules.maxChars}" value="0" aria-label="${esc(name)} characters used"></progress>
            <p class="count-problem" hidden></p>
          </li>`
}

export const counterPage = (): Page => ({
  path: "/tools/character-counter",
  title: "Social Media Character Counter for Every Network | PostJr",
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
      <p class="lede">Paste or type a post. See how long it is on every network PostJr supports, counted the way each network counts: links, emoji, mentions and all.</p>
      <noscript><p class="note">The counter needs JavaScript. The limits are listed beside each network.</p></noscript>

      <label class="count-label" for="draft">Your post</label>
      <textarea id="draft" class="count-input" rows="7" placeholder="Write or paste your post here" spellcheck="true"></textarea>
      <p class="count-total" id="total" aria-live="polite">0 characters, 0 words</p>

      <ul class="count-list">
          ${NETWORK_PAGES.map((n) => row(n.id, n.name, n.path)).join("\n          ")}
      </ul>
      <p class="price">Mastodon uses its default limit here. Instagram and TikTok also need an image or a video, which this tool does not check. PostJr checks that when you save the post.</p>
      <p class="doc-cta"><a class="button" href="${APP}/">Schedule it with PostJr</a></p>
      <p class="price">$0 today. 7 days free, card required, then $29 a month for up to 6 accounts.</p>`,
})
