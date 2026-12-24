import { agentsPage } from "./agents-page.ts"
import { apiPage } from "./api-pages.ts"
import { mcpSchedulersPage, postizVsPostBridgePage } from "./compare-mcp-pages.ts"
import { agencyBestPage, apiBestPage, blueskyMastodonBestPage, cheapBestPage, under30BestPage } from "./best-pages.ts"
import { alternativesPage, bufferPage, postBridgePage, postizPage } from "./compare-pages.ts"
import { hootsuitePage, metricoolPage, publerPage, typefullyPage, zernioPage } from "./compare-vs-pages.ts"
import { cliPage } from "./cli-page.ts"
import { dataDeletionPage, privacyPage, termsPage } from "./legal-pages.ts"
import { autoReplyGuide, guidesPage, releasesGuide, xThreadGuide } from "./guide-pages.ts"
import { featuresPage, homePage, pricingPage } from "./main-pages.ts"
import { MCP_PAGE_IDS, mcpPage } from "./mcp-pages.ts"
import { networkPage } from "./network-pages.ts"
import { LIMIT_IDS, NETWORK_PAGES } from "./networks.ts"
import type { Page } from "./page.ts"
import { playbookPages, playbooksPage } from "./playbook-pages.ts"
import { counterPage, mastodonLimitsPage } from "./tools-pages.ts"
import { instancesPage } from "./instances-page.ts"
import { limitPage } from "./limit-pages.ts"
import { chatgptGuide, crossPostGuide, claudeGuide, discordGuide, dualPostGuide, laptopClosedGuide } from "./question-guides.ts"

/** Each page with the file in src/ that defines it, in the order the sitemap lists them. */
const sourced = (): ReadonlyArray<readonly [file: string, page: Page]> => {
  const from = (file: string, ...list: ReadonlyArray<Page>) => list.map((page) => [file, page] as const)

  return [
    ...from("main-pages.ts", homePage(), featuresPage(), pricingPage()),
    ...from("agents-page.ts", agentsPage()),
    ...from("mcp-pages.ts", ...MCP_PAGE_IDS.map(mcpPage)),
    ...from("api-pages.ts", apiPage()),
    ...from("cli-page.ts", cliPage()),
    ...from("network-pages.ts", ...NETWORK_PAGES.map((n) => networkPage(n.id))),
    ...from("tools-pages.ts", counterPage(), mastodonLimitsPage()),
    ...from("limit-pages.ts", ...LIMIT_IDS.map(limitPage)),
    ...from("instances-page.ts", instancesPage()),
    ...from("guide-pages.ts", releasesGuide(), autoReplyGuide(), xThreadGuide(), guidesPage()),
    ...from("question-guides.ts", dualPostGuide(), crossPostGuide(), discordGuide(), chatgptGuide(), claudeGuide(), laptopClosedGuide()),
    ...from("playbook-pages.ts", playbooksPage(), ...playbookPages()),
    ...from("compare-pages.ts", alternativesPage(), bufferPage(), postizPage(), postBridgePage()),
    ...from("compare-vs-pages.ts", typefullyPage(), hootsuitePage(), publerPage(), metricoolPage(), zernioPage()),
    ...from("best-pages.ts", apiBestPage(), blueskyMastodonBestPage(), cheapBestPage(), agencyBestPage(), under30BestPage()),
    ...from("compare-mcp-pages.ts", mcpSchedulersPage(), postizVsPostBridgePage()),
    ...from("legal-pages.ts", privacyPage(), termsPage(), dataDeletionPage()),
  ]
}

/** Every page of postjr.com, in the order the sitemap lists them. build.ts writes each to dist/ and the sitemap from this list. */
export const pages = (): ReadonlyArray<Page> => sourced().map(([, page]) => page)

/** The file in src/ that defines each page, by path. build.ts dates a page by the last commit to its file. */
export const sourceFiles = (): ReadonlyMap<string, string> => new Map(sourced().map(([file, page]) => [page.path, file]))
