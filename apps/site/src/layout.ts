import { APP, cardPath, ORIGIN, SUPPORT, url, type Page } from "./page.ts"
import { NETWORK_PAGES } from "./networks.ts"
import { BEST_PAGES, VS_RIVALS } from "./compare-list.ts"
import logos from "./logos.json" with { type: "json" }
import { YOUTUBE_CHANNEL } from "./videos.ts"

export const esc = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")

const SPRITE = `<svg class="sprite" aria-hidden="true" focusable="false">${Object.entries(logos)
  .map(([name, path]) => `<symbol id="logo-${name}" viewBox="0 0 24 24"><path d="${path}" /></symbol>`)
  .join("")}</svg>`

/** YouTube's own icon (youtube.com/yt/brand), unmodified; its branding rules ask for it at least 20px tall, and the sprite's one-colour glyph is never drawn for YouTube. */
const YOUTUBE_ICON = `<svg class="logo logo-youtube" viewBox="0 0 28.57 20" aria-hidden="true"><path fill="#FF0000" d="M27.9727 3.12324C27.6435 1.89323 26.6768 0.926623 25.4468 0.597366C23.2197 2.24288e-07 14.285 0 14.285 0C14.285 0 5.35042 2.24288e-07 3.12323 0.597366C1.89323 0.926623 0.926623 1.89323 0.597366 3.12324C2.24288e-07 5.35042 0 10 0 10C0 10 2.24288e-07 14.6496 0.597366 16.8768C0.926623 18.1068 1.89323 19.0734 3.12323 19.4026C5.35042 20 14.285 20 14.285 20C14.285 20 23.2197 20 25.4468 19.4026C26.6768 19.0734 27.6435 18.1068 27.9727 16.8768C28.5701 14.6496 28.5701 10 28.5701 10C28.5701 10 28.5677 5.35042 27.9727 3.12324Z" /><path fill="#FFFFFF" d="M11.4253 14.2854L18.8477 10.0004L11.4253 5.71533V14.2854Z" /></svg>`

/** A network's mark, drawn from the sprite (YouTube's is its own icon). */
export const logo = (network: string) => (network === "youtube" ? YOUTUBE_ICON : `<svg class="logo" aria-hidden="true"><use href="#logo-${network}" /></svg>`)

const BRAND = `<svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true"><rect x="15" y="6" width="3.2" height="5" rx=".6" fill="#c7482c" /><rect x="7.5" y="10" width="13" height="5" rx="1" fill="#2b6c9c" /><path d="M4 16h20l-2.6 4.5H6.6z" fill="#1f2a37" /><path d="M1.5 24c2.1 0 2.1-2 4.2-2s2.1 2 4.2 2 2.1-2 4.2-2 2.1 2 4.2 2 2.1-2 4.2-2 2.1 2 4.2 2" fill="none" stroke="#2b6c9c" stroke-width="1.5" stroke-linecap="round" /></svg>`

const NAV: ReadonlyArray<readonly [label: string, path: string]> = [
  ["Features", "/features"],
  ["Pricing", "/pricing"],
  ["AI agents", "/agents"],
  ["Playbooks", "/playbooks"],
]

const header = (page: Page) => `<div class="bar-wrap"><header class="bar">
      <a class="brand" href="/" aria-label="PostJr">${BRAND}
        PostJr
      </a>
      <nav class="bar-nav" aria-label="Main">
        ${NAV.map(([label, path]) => `<a class="nav-link" href="${path}"${page.nav === path ? ' aria-current="page"' : ""}>${label}</a>`).join("\n        ")}
      </nav>
      <div class="bar-auth">
        <a class="nav-link" href="${APP}/">Sign in</a>
        <a class="button button-small" href="${APP}/">Start for $0</a>
      </div>
    </header></div>`

const column = (heading: string, links: ReadonlyArray<readonly [string, string]>) =>
  `<div><h2 class="foot-title">${heading}</h2><ul>${links.map(([label, href]) => `<li><a href="${href}">${label}</a></li>`).join("")}</ul></div>`

const footer = () => `<footer class="foot">
      <a class="brand foot-brand" href="/" aria-label="PostJr home">${BRAND}
        PostJr
      </a>
      <div class="foot-grid">
        ${column("Product", [["Features", "/features"], ["Pricing", "/pricing"], ["AI agents", "/agents"], ["API reference", "/api"], ["Mastodon MCP", "/mcp/mastodon"], ["Bluesky MCP", "/mcp/bluesky"], ["Telegram MCP", "/mcp/telegram"], ["Playbooks", "/playbooks"], ["Guides", "/guides"]])}
        ${column("Free tools", [["Character counter", "/tools/character-counter"], ["X character limit", "/tools/x-character-limit"], ["Bluesky character limit", "/tools/bluesky-character-limit"], ["Threads character limit", "/tools/threads-character-limit"], ["LinkedIn character limit", "/tools/linkedin-character-limit"], ["Mastodon character limit", "/tools/mastodon-character-limit"], ["Mastodon instances list", "/tools/mastodon-instances"], ["Mastodon server limits", "/tools/mastodon-server-limits"]])}
        ${column("Schedule posts", NETWORK_PAGES.map((n) => [n.name, n.path] as const))}
        ${column("Compare", [["Alternatives", "/alternatives"], ...VS_RIVALS.map((r) => [`PostJr vs ${r.name}`, r.path] as const), ["Postiz vs Post Bridge", "/compare/postiz-vs-post-bridge"], ["MCP schedulers compared", "/compare/mcp-schedulers"], ...BEST_PAGES.map((b) => [b.name, b.path] as const)])}
        ${column("Legal and help", [["Privacy", "/privacy"], ["Terms", "/terms"], ["Deleting your data", "/data-deletion"], [SUPPORT, `mailto:${SUPPORT}`]])}
      </div>
    </footer>`

const faqSection = (faq: NonNullable<Page["faq"]>) => `<section class="faq reveal" aria-labelledby="faq-title">
        <h2 id="faq-title">Questions</h2>
        ${faq.map(([q, a]) => `<details name="faq"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("\n        ")}
      </section>`

const crumbs = (page: Page) =>
  page.path === "/"
    ? ""
    : `<nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li>${page.crumbs.map(([name, path]) => `<li><a href="${path}">${esc(name)}</a></li>`).join("")}<li aria-current="page">${esc(page.title.split(/[:|]/)[0]!.trim())}</li></ol></nav>`

const SITE = { "@type": "WebSite", "@id": `${ORIGIN}/#website`, url: `${ORIGIN}/`, name: "PostJr", publisher: { "@id": `${ORIGIN}/#org` } }
const ORG = { "@type": "Organization", "@id": `${ORIGIN}/#org`, name: "PostJr", url: `${ORIGIN}/`, logo: `${ORIGIN}/apple-touch-icon.png`, email: SUPPORT, sameAs: ["https://github.com/jhomra21/postjr", "https://www.linkedin.com/company/postjr/", YOUTUBE_CHANNEL] }

/** The structured data of a page: the site and organization, the page, its breadcrumb and FAQ, and any extra nodes. */
const graph = (page: Page, updated: string) => {
  const here = url(page.path)

  const nodes: Array<object> = [
    ORG,
    SITE,
    { "@type": "WebPage", "@id": `${here}#page`, url: here, name: page.title, description: page.description, isPartOf: { "@id": `${ORIGIN}/#website` }, dateModified: updated, inLanguage: "en" },
  ]

  if (page.path !== "/") {
    const trail = [["Home", "/"] as const, ...page.crumbs, [page.title.split(/[:|]/)[0]!.trim(), page.path] as const]

    nodes.push({ "@type": "BreadcrumbList", itemListElement: trail.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: url(path) })) })
  }

  if (page.faq) {
    nodes.push({ "@type": "FAQPage", mainEntity: page.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) })
  }

  nodes.push(...(page.nodes ?? []))

  return { "@context": "https://schema.org", "@graph": nodes }
}

/** One page as a complete HTML document. `assetVersion` marks the stylesheet and script URLs with the hash of their content, which lets them be cached for good. */
export const render = (page: Page, updated: string, assetVersion: (file: string) => string): string => {
  const here = url(page.path)
  const image = `${ORIGIN}${cardPath(page.path)}`
  const asset = (file: string) => `/${file}?v=${assetVersion(file)}`
  const ogTitle = page.path === "/" ? "PostJr: your social posts, handled. By you or your AI agent." : page.title

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(page.title)}</title>
    <meta name="description" content="${esc(page.description)}" />
    <link rel="canonical" href="${here}" />
    <meta name="robots" content="index, follow, max-image-preview:large" />
    <meta name="theme-color" content="#f4ecdd" />
    <link rel="icon" href="/favicon.ico" sizes="48x48" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <link rel="manifest" href="/site.webmanifest" />
    <link rel="preload" href="/fonts/fraunces-latin.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="preload" href="/fonts/work-sans-latin.woff2" as="font" type="font/woff2" crossorigin />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="PostJr" />
    <meta property="og:locale" content="en_US" />
    <meta property="og:title" content="${esc(ogTitle)}" />
    <meta property="og:description" content="${esc(page.description)}" />
    <meta property="og:url" content="${here}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${esc(page.imageAlt)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${esc(ogTitle)}" />
    <meta name="twitter:description" content="${esc(page.description)}" />
    <meta name="twitter:image" content="${image}" />
    <meta name="twitter:image:alt" content="${esc(page.imageAlt)}" />
    <link rel="stylesheet" href="${asset("site.css")}" />
    ${(page.scripts ?? []).map((src) => (src === "site.js" ? `<script src="${asset(src)}"></script>` : `<script type="module" src="${asset(src)}"></script>`)).join("\n    ")}
    <script type="application/ld+json">${JSON.stringify(graph(page, updated)).replaceAll("<", "\\u003c")}</script>
  </head>
  <body>
    ${page.logos ? SPRITE : ""}
    ${header(page)}

    <main${page.main ? ` class="${page.main}"` : ""}>
      ${crumbs(page)}
      ${page.body}
      ${page.faq ? faqSection(page.faq) : ""}
      ${page.afterFaq ?? ""}
    </main>

    ${footer()}
  </body>
</html>
`
}
