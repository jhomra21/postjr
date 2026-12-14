import { MASTODON_DEFAULTS } from "@postjr/domain/networks"
import { esc } from "./layout.ts"
import servers from "./mastodon-servers.json" with { type: "json" }
import { APP, type Faq, type Page } from "./page.ts"
import { PRICE_TEXT } from "./plans.ts"
import { READ, READ_LONG, sourcesSection } from "./sources.ts"

const LIST = servers.servers
const n = (value: number) => value.toLocaleString("en")
const DEFAULT_LIMIT = MASTODON_DEFAULTS.maxChars

const [BIGGEST] = LIST
const LONGER = LIST.filter((s) => (s.maxChars ?? 0) > DEFAULT_LIMIT)
const OPEN = LIST.filter((s) => !s.approval).length
const LONGEST = LONGER.reduce((a, b) => ((b.maxChars ?? 0) > (a.maxChars ?? 0) ? b : a))
const BIGGEST_LONGER = LONGER.slice(0, 4)
const names = (list: ReadonlyArray<{ readonly domain: string; readonly maxChars: number | null }>) => list.map((s) => `${s.domain} (${n(s.maxChars ?? 0)})`).join(", ")

const FAQ: Faq = [
  ["Which is the biggest Mastodon server?", `${BIGGEST!.domain} is the biggest on joinmastodon.org's list, with ${n(BIGGEST!.users)} users when the list was read on ${READ_LONG}. It allows ${n(BIGGEST!.maxChars ?? 0)} characters a post. The next largest servers are in the first rows of the table, which you can re-sort by post length.`],
  ["Which Mastodon servers allow more than 500 characters?", `${LONGER.length} of the ${LIST.length} largest servers do. The largest of them are ${names(BIGGEST_LONGER)}. The most generous is ${LONGEST.domain} at ${n(LONGEST.maxChars ?? 0)}. Sort the table by post limit to see them all, and check a server's own About page before you move.`],
  ["How many Mastodon servers are there?", `joinmastodon.org's server list held ${servers.listed} servers on ${READ_LONG}, and this page shows the ${LIST.length} with the most users. Servers outside that list exist, so use the server limits lookup to read the post length of one that is not here.`],
  ["Where do the user counts and post limits come from?", `User counts come from joinmastodon.org's server list API. Each post limit is the value the server itself reports in its instance document, read on ${READ_LONG}. A server can change either number at any time, so treat both as a snapshot.`],
]

const row = (s: (typeof LIST)[number]) =>
  `<tr data-name="${esc(s.domain)}" data-users="${s.users}" data-limit="${s.maxChars ?? -1}"><th scope="row">${esc(s.domain)}</th><td>${n(s.users)}</td><td>${s.maxChars === null ? "Not reported" : n(s.maxChars)}</td><td>${s.approval ? "By approval" : "Open"}</td><td>${esc(s.language)}</td><td>${esc(s.category)}</td></tr>`

export const instancesPage = (): Page => ({
  path: "/tools/mastodon-instances",
  title: "Mastodon Instances List by Size and Character Limit",
  description: `The ${LIST.length} largest Mastodon servers, sortable by user count and by post character limit, read ${READ_LONG} from joinmastodon.org and each server.`,
  updated: READ,
  main: "doc",
  crumbs: [["Character counter", "/tools/character-counter"]],
  card: ["Mastodon instances list", `The ${LIST.length} biggest servers, by users and by post length.`],
  scripts: ["tools/mastodon-instances.js"],
  faq: FAQ,
  imageAlt: "PostJr's list of the largest Mastodon servers",
  body: `<h1>Mastodon instances list by size and character limit</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">${BIGGEST!.domain} is the largest Mastodon server on joinmastodon.org's list, with ${n(BIGGEST!.users)} users, and ${LONGER.length} of the ${LIST.length} largest servers allow posts longer than ${DEFAULT_LIMIT} characters. Sort the list by users or by post length. The numbers were read on ${READ_LONG}.</p>

      <div class="table-wrap">
        <table id="servers">
          <caption class="sr-only">The ${LIST.length} largest Mastodon servers</caption>
          <thead><tr>
            <th scope="col" aria-sort="none"><button type="button" class="sort" data-sort="name">Server</button></th>
            <th scope="col" aria-sort="descending"><button type="button" class="sort" data-sort="users">Users</button></th>
            <th scope="col" aria-sort="none"><button type="button" class="sort" data-sort="limit">Post limit</button></th>
            <th scope="col">Sign-up</th>
            <th scope="col">Language</th>
            <th scope="col">Topic</th>
          </tr></thead>
          <tbody>${LIST.map(row).join("")}</tbody>
        </table>
      </div>
      <p class="price" id="sort-status" role="status">Sorted by users, largest first.</p>
      <noscript><p class="note">Sorting needs JavaScript. The list is in order of users.</p></noscript>

      <section aria-labelledby="columns">
        <h2 id="columns">What the columns mean</h2>
        <ul>
          <li>Users is the total number of accounts joinmastodon.org lists for the server.</li>
          <li>Post limit is the number of characters a post can hold, as the server reports it in its instance document. Mastodon's default is ${DEFAULT_LIMIT}, and ${LIST.filter((s) => s.maxChars === DEFAULT_LIMIT).length} of these servers use it.</li>
          <li>Sign-up is "Open" when anyone can join and "By approval" when the server's moderators approve each new account. ${OPEN} of the ${LIST.length} are open.</li>
        </ul>
        <p>To check a server that is not on this list, use the <a href="/tools/mastodon-server-limits">server limits lookup</a>. To count a draft against a server's limit, use the <a href="/tools/mastodon-character-limit">Mastodon character limit checker</a>. PostJr reads your own server's limit when you connect it, and checks every post against it. See <a href="/schedule-mastodon-posts">scheduling Mastodon posts</a>.</p>
      </section>

      ${sourcesSection([
        ["joinmastodon.org server list (API)", servers.source],
        ["Each server's own instance document, at /api/v2/instance (Mastodon documentation)", "https://docs.joinmastodon.org/entities/Instance/"],
      ])}
      <p class="doc-cta"><a class="button" href="${APP}/">Schedule it with PostJr</a></p>
      <p class="price">${PRICE_TEXT}</p>`,
})
