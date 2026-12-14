import { MASTODON_DEFAULTS, metaApprovalMessage, rulesFor } from "@postjr/domain/networks"
import { esc } from "./layout.ts"
import servers from "./mastodon-servers.json" with { type: "json" }
import { awaitsApproval } from "./network-pages.ts"
import { LIMIT_PAGES, limitPageOf, NETWORK_PAGES, type LimitId } from "./networks.ts"
import { APP, type Faq, type Page } from "./page.ts"
import { PRICE_TEXT } from "./plans.ts"
import { READ, sourcesSection, type Source } from "./sources.ts"
import { countRow } from "./tools-pages.ts"

interface Copy {
  readonly title: string
  readonly description: string
  readonly headline: string
  readonly lede: string
  /** How the network counts, one fact to a line. */
  readonly counts: ReadonlyArray<string>
  readonly faq: Faq
  readonly sources: ReadonlyArray<Source>
}

const n = (value: number) => value.toLocaleString("en")

const SERVERS = servers.servers
const DEFAULT_SERVERS = SERVERS.filter((s) => s.maxChars === MASTODON_DEFAULTS.maxChars).length
const LONGER = SERVERS.filter((s) => (s.maxChars ?? 0) > MASTODON_DEFAULTS.maxChars)
const LONGEST = LONGER.reduce((a, b) => ((b.maxChars ?? 0) > (a.maxChars ?? 0) ? b : a))
const MASTODON_SOCIAL = SERVERS.find((s) => s.domain === "mastodon.social")

const X_LIMIT = rulesFor("x").maxChars
const BSKY_LIMIT = rulesFor("bluesky").maxChars
const THREADS_LIMIT = rulesFor("threads").maxChars
const LINKEDIN_LIMIT = rulesFor("linkedin").maxChars
const MASTODON_LIMIT = MASTODON_DEFAULTS.maxChars

const COPY: Record<LimitId, Copy> = {
  x: {
    title: `X Character Limit Checker (2026): ${X_LIMIT}, Links Count 23`,
    description: `X allows ${X_LIMIT} characters. Paste a post to see its count the way X counts it: links as 23, emoji as 2, spaces included. Free, in your browser.`,
    headline: "X character limit checker",
    lede: `A post on X can hold ${X_LIMIT} characters, and the checker below counts them the way X does. Most characters count as 1, emoji and Chinese, Japanese and Korean characters count as 2, and every link counts as 23 whatever its length.`,
    counts: [
      `The limit is ${X_LIMIT} characters.`,
      "Latin letters, digits, punctuation and common symbols count 1. This checker counts a space or a line break as 1 too, as PostJr does.",
      "Every emoji counts 2, including skin-tone and family sequences, so 140 emoji fill a post. Chinese, Japanese and Korean characters count 2 as well.",
      "Any link counts 23 characters, however long it is, because X wraps it in a t.co link.",
      "Media attached in X's own apps counts 0. In a reply, the @mentions X fills in at the start do not count, but mentions you type do. Hashtags count like other text.",
      "X counts the text after normalizing it to Unicode form NFC, so a letter with an accent counts once however it was typed.",
    ],
    faq: [
      ["Does X count spaces in the 280-character limit?", `Yes. X's counting page lists no exception for spaces, and Latin characters and punctuation weigh 1 each, so every space uses one of the ${X_LIMIT}. PostJr's X counter, which follows X's rules, counts a space or line break as 1, and so does this checker.`],
      ["How many characters does a link use on X?", `A link uses 23 characters, however long it is, because X wraps every link in a t.co link. A link of 100 characters and one of 20 both cost 23. The text around the link counts as usual, so a post with one link has ${X_LIMIT - 23} characters left for words.`],
      ["Do emoji count as 2 characters on X?", "Yes. X weighs every emoji as 2, including ones built from several parts, such as a face with a skin tone or a family. A post of nothing but emoji therefore holds 140. Chinese, Japanese and Korean characters weigh 2 each as well, so a post in them holds 140 characters."],
      ["Do media, mentions and hashtags count toward the X limit?", "Images and video attached in X's own apps count 0. In a reply, the @mentions X adds at the start do not count, but any you type yourself do. Hashtags count like other text: the # sign and the tag itself."],
    ],
    sources: [["X Developer docs: Counting characters", "https://docs.x.com/fundamentals/counting-characters"]],
  },
  bluesky: {
    title: `Bluesky Character Limit Checker (2026): ${BSKY_LIMIT}, Counted Right`,
    description: `Bluesky allows ${BSKY_LIMIT} characters, counted as graphemes, plus a 3,000-byte cap. Paste a post to see its count and what is left. Free, in your browser.`,
    headline: "Bluesky character limit checker",
    lede: `A Bluesky post can hold ${BSKY_LIMIT} characters, counted as graphemes: the characters you see on screen, so an emoji is 1. The text is also capped at 3,000 bytes, which a post of long emoji sequences can reach first.`,
    counts: [
      `A post's text is limited to ${BSKY_LIMIT} graphemes. An emoji or a letter with an accent is one grapheme, even when it is stored as several code points.`,
      "A space and a line break are graphemes too, so they count.",
      "The text is also limited to 3,000 bytes in UTF-8. A family emoji takes 25 bytes, so a post made of them reaches 3,000 bytes before it reaches 300 graphemes. This checker says so when it happens.",
      "Bluesky's post record is one text string with these two limits and no separate rule for links. This checker counts a link's full text, which is how PostJr sends it.",
    ],
    faq: [
      ["Does Bluesky's 300-character limit include spaces?", `Yes. Bluesky limits a post's text to ${BSKY_LIMIT} graphemes, and a space is a grapheme, so each space and each line break uses one. Emoji and accented letters count once each, which makes Bluesky's count closer to what you see than X's weighted count.`],
      ["Do links count toward the Bluesky character limit?", `Yes. A post's text is a single string with a ${BSKY_LIMIT}-grapheme limit, and Bluesky's post record sets no fixed length for a link the way X sets 23. A link therefore uses the length of its text. The checker counts a link in full, which is how PostJr checks it.`],
      ["Is the Bluesky limit different from X?", `Yes. Bluesky allows ${BSKY_LIMIT} and X allows ${X_LIMIT}, and they count differently. Bluesky counts graphemes, so an emoji is 1. X counts every emoji as 2 and every link as 23. A post that fits one network can break the other, so check both.`],
      ["What is Bluesky's 3,000-byte limit?", "Along with 300 graphemes, Bluesky limits a post's text to 3,000 bytes in UTF-8. Plain English takes 1 byte per character, so you reach 300 graphemes first. Emoji take 4 bytes or more, and a family emoji takes 25, so a post of long emoji can reach the byte limit first."],
    ],
    sources: [
      ["Bluesky app.bsky.feed.post lexicon (atproto repository)", "https://github.com/bluesky-social/atproto/blob/main/packages/api/lexicons/app/bsky/feed/post.json"],
      ["AT Protocol Lexicon specification: string lengths", "https://atproto.com/specs/lexicon"],
    ],
  },
  threads: {
    title: `Threads Character Limit Checker (2026): ${THREADS_LIMIT} Per Post`,
    description: `A Threads post holds ${THREADS_LIMIT} characters. Paste a post to see its count and what is left, with Threads' 5-link limit checked. Free, in your browser.`,
    headline: "Threads character limit checker",
    lede: `A text post on Threads can hold ${THREADS_LIMIT} characters, according to Meta's Threads API documentation. This checker counts each emoji and accented letter as 1 and warns when a post has more than 5 links.`,
    counts: [
      `The limit is ${THREADS_LIMIT} characters for a text post.`,
      "Meta's documentation says emojis count as their size in UTF-8 bytes toward the post limit. This checker counts each emoji as 1, as PostJr does, so leave room if your post has many emoji.",
      "Since 22 December 2025 a post with more than 5 links fails to publish through the API. All unique URLs in the text count as links, and this checker warns above 5.",
      "Meta uses the first link in the text as the post's link preview.",
      "This checker counts a space and a line break as 1.",
    ],
    faq: [
      ["What is the character limit for a Threads post?", `A text post on Threads can hold ${THREADS_LIMIT} characters, according to the Threads API documentation Meta updated on 9 December 2026. That is 220 more than X's ${X_LIMIT}, though the two networks count emoji and links differently. The checker below counts each emoji as one.`],
      ["How does Threads count emoji?", "Meta's documentation says that, for the post limit, emojis are counted as the number of UTF-8 bytes. A single emoji can therefore use more than one of the 500. This checker counts each emoji as 1, the way PostJr does, so treat its count as a lower bound when a post has many emoji."],
      ["How many links can a Threads post have?", "Five. Meta's documentation says that since 22 December 2025 a post with more than 5 links fails when it is created through the API, and that every unique URL in the text counts. The first link in the text becomes the post's link preview."],
    ],
    sources: [["Meta for Developers: Threads API, posts", "https://developers.facebook.com/docs/threads/posts"]],
  },
  linkedin: {
    title: `LinkedIn Post Character Limit Checker (2026): ${n(LINKEDIN_LIMIT)}`,
    description: `LinkedIn allows ${n(LINKEDIN_LIMIT)} characters in a post. Paste a post to see its count, including the characters LinkedIn's API escapes. Free, in your browser.`,
    headline: "LinkedIn post character limit checker",
    lede: `A LinkedIn post can hold ${n(LINKEDIN_LIMIT)} characters, according to LinkedIn's help center. This checker counts the way PostJr does when it publishes: LinkedIn's API wants reserved characters such as ( ) [ ] @ * _ written with a backslash, so each one counts as 2.`,
    counts: [
      `A post can hold ${n(LINKEDIN_LIMIT)} characters, according to LinkedIn's help center.`,
      "LinkedIn's API reads post text in its little format, which needs a backslash before every reserved character: | { } @ [ ] ( ) < > # \\ * _ ~. A # that starts a word and is followed by a letter or digit is a hashtag and is left alone.",
      "LinkedIn does not say whether its limit counts those backslashes. PostJr counts them, the stricter reading, so a post that fits here fits either way.",
      "This checker counts a space and a line break as 1.",
      "PostJr publishes to personal LinkedIn profiles, not Company Pages.",
    ],
    faq: [
      ["What is the LinkedIn post character limit?", `A LinkedIn post can hold ${n(LINKEDIN_LIMIT)} characters, according to LinkedIn's help center. This checker counts the escaped text PostJr sends to LinkedIn's API, so a post that fits here also fits when PostJr publishes it, whichever way LinkedIn counts the backslashes.`],
      ["Do spaces count toward LinkedIn's limit?", `LinkedIn's help page gives the limit as ${n(LINKEDIN_LIMIT)} characters and lists no exception for spaces. This checker counts each space and each line break as one character, which is how PostJr checks a LinkedIn post before it saves it. Spaces therefore use part of the 3,000 like any other character.`],
      ["Why does this checker count more than the characters I typed?", "LinkedIn's API requires a backslash before reserved characters such as parentheses, brackets, @, * and _, so each takes 2 characters in the text PostJr sends. LinkedIn does not say if its limit counts them, so PostJr assumes it does. The extra only appears in posts that use those characters."],
      ["Can PostJr schedule posts to a LinkedIn Company Page?", "No. PostJr publishes to personal LinkedIn profiles only, because Company Pages are not supported yet. A LinkedIn sign-in lasts 60 days before you connect again. The character limit is the same one this checker shows for a profile post, so this count applies."],
    ],
    sources: [
      ["LinkedIn Help: Differences between posting updates and publishing articles", "https://www.linkedin.com/help/linkedin/answer/a522483"],
      ["Microsoft Learn: LinkedIn little text format", "https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format"],
    ],
  },
  mastodon: {
    title: "Mastodon Character Limit Checker: 500, or Your Server's",
    description: `Mastodon's default limit is ${MASTODON_LIMIT} characters and each server sets its own. Count a post against the default or a large server. Free, in your browser.`,
    headline: "Mastodon character limit checker",
    lede: `A Mastodon post can hold ${MASTODON_LIMIT} characters by default, and each server can set its own limit. Pick a server below to count against its limit, and see how links (23 characters each) and mentions are counted.`,
    counts: [
      `${MASTODON_LIMIT} characters is the default. A server reports its own number as configuration.statuses.max_characters in its instance document.`,
      "Every link counts 23 characters, however long it is. Mastodon's documentation discourages link shorteners.",
      "A mention such as @alice@example.com counts only @alice. The domain is not counted.",
      `This checker counts graphemes, as PostJr does for Mastodon. Of the ${SERVERS.length} largest servers, ${DEFAULT_SERVERS} use ${MASTODON_LIMIT} and ${LONGER.length} allow more, up to ${n(LONGEST.maxChars ?? 0)} on ${LONGEST.domain}.`,
    ],
    faq: [
      ["What is the Mastodon character limit?", `The default is ${MASTODON_LIMIT} characters a post, and every server can change it. A server reports its limit in its public instance document. Of the ${SERVERS.length} largest servers on joinmastodon.org, ${DEFAULT_SERVERS} use the default and ${LONGER.length} allow more. Use the picker above to count a draft against any of the biggest.`],
      ["Can I increase my Mastodon character limit?", `The limit belongs to the server, not to your account, and a user cannot change it. ${MASTODON_SOCIAL ? `mastodon.social allows ${n(MASTODON_SOCIAL.maxChars ?? 0)}. ` : ""}Servers with higher limits exist, such as ${LONGEST.domain} at ${n(LONGEST.maxChars ?? 0)}. The instances list sorts the large servers by post length, and the picker above counts a draft against twenty of them.`],
      ["How do links and mentions count on Mastodon?", "Every link counts 23 characters, however long it is, so there is no need to shorten one. A mention of someone on another server, such as @alice@example.com, counts only the username part, @alice. The domain is not counted against your limit."],
    ],
    sources: [
      ["Mastodon documentation: Posting to your profile", "https://docs.joinmastodon.org/user/posting/"],
      ["Mastodon documentation: Instance entity", "https://docs.joinmastodon.org/entities/Instance/"],
      ["joinmastodon.org server list (API)", servers.source],
    ],
  },
}

/** What each network's limit is counted in, for the comparison table, as PostJr counts it. */
const COMPARE: ReadonlyArray<readonly [id: LimitId | "instagram" | "discord", how: string]> = [
  ["x", "Weighted: links 23, emoji and CJK characters 2"],
  ["bluesky", "Graphemes, and at most 3,000 bytes"],
  ["threads", "Characters (Meta counts emoji by their UTF-8 size)"],
  ["linkedin", "Characters, after escaping reserved characters"],
  ["mastodon", "Graphemes, links 23, default limit"],
  ["instagram", "UTF-16 units (Meta does not say how it counts)"],
  ["discord", "UTF-16 units"],
]

const compare = (current: LimitId) => `<div class="table-wrap">
          <table>
            <caption class="sr-only">Post length limits by network</caption>
            <thead><tr><th scope="col">Network</th><th scope="col">Post limit</th><th scope="col">How PostJr counts it</th></tr></thead>
            <tbody>${COMPARE.map(([id, how]) => {
              const entry = NETWORK_PAGES.find((p) => p.id === id)!
              const href = limitPageOf(id) ?? entry.path

              return `<tr><th scope="row">${id === current ? esc(entry.name) : `<a href="${href}">${esc(entry.name)}</a>`}</th><td>${n(rulesFor(id).maxChars)}</td><td>${esc(how)}</td></tr>`
            }).join("")}</tbody>
          </table>
        </div>`

/** The Mastodon page counts against a server's limit: the largest servers, each with the limit it reported when the list was read. */
const serverPicker = `<label class="count-label" for="server-limit">Count against</label>
      <select id="server-limit" class="count-input">
        <option value="${MASTODON_LIMIT}">Mastodon default (${MASTODON_LIMIT})</option>
        ${SERVERS.slice(0, 20).flatMap((s) => (s.maxChars === null ? [] : [`<option value="${s.maxChars}">${esc(s.domain)} (${n(s.maxChars)})</option>`])).join("\n        ")}
      </select>
      <p class="price">Limits are the ones each server reported on ${servers.readAt}. <a href="/tools/mastodon-instances">See all ${SERVERS.length} servers by size and limit</a>, or <a href="/tools/mastodon-server-limits">look up another server</a>.</p>`

export const limitPage = (id: LimitId): Page => {
  const copy = COPY[id]
  const entry = NETWORK_PAGES.find((p) => p.id === id)!
  const path = LIMIT_PAGES[id]

  return {
    path,
    title: copy.title,
    description: copy.description,
    updated: READ,
    main: "doc",
    crumbs: [["Character counter", "/tools/character-counter"]],
    card: [copy.headline, `${n(rulesFor(id).maxChars)} characters, counted the way ${entry.name} counts.`],
    scripts: ["tools/character-counter.js"],
    logos: true,
    faq: copy.faq,
    imageAlt: `PostJr's ${copy.headline}`,
    nodes: [
      {
        "@type": "WebApplication",
        name: `PostJr ${copy.headline}`,
        url: `https://postjr.com${path}`,
        applicationCategory: "UtilitiesApplication",
        operatingSystem: "Any",
        browserRequirements: "Requires JavaScript",
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        publisher: { "@id": "https://postjr.com/#org" },
      },
    ],
    body: `<h1>${esc(copy.headline)}</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">${esc(copy.lede)}</p>
      <noscript><p class="note">The checker needs JavaScript. The limit is ${n(rulesFor(id).maxChars)} characters.</p></noscript>

      ${id === "mastodon" ? serverPicker : ""}
      <label class="count-label" for="draft">Your post</label>
      <textarea id="draft" class="count-input" rows="7" placeholder="Write or paste your post here" spellcheck="true"></textarea>
      <p class="count-total" id="total" aria-live="polite">0 characters, 0 words</p>

      <ul class="count-list">
          ${countRow(id, entry.name, entry.path)}
      </ul>
      <p class="price">The count runs in your browser, and the text is not sent anywhere. It uses the same rules PostJr applies when it saves a post. To count one draft on every network at once, use the <a href="/tools/character-counter">character counter</a>.</p>

      <section aria-labelledby="counts">
        <h2 id="counts">How ${esc(entry.name)} counts characters</h2>
        <ul>${copy.counts.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>
      </section>

      <section aria-labelledby="others">
        <h2 id="others">${esc(entry.name)} compared with other networks</h2>
        ${compare(id)}
      </section>

      ${sourcesSection(copy.sources)}

      <p>${awaitsApproval(id) ? esc(metaApprovalMessage(entry.name)) : `PostJr checks every post against ${esc(entry.name)}'s limit before it saves it. See <a href="${entry.path}">scheduling ${esc(entry.name)} posts</a>.`}</p>
      ${awaitsApproval(id) ? "" : `<p class="doc-cta"><a class="button" href="${APP}/">Schedule it with PostJr</a></p>
      <p class="price">${PRICE_TEXT}</p>`}`,
  }
}
