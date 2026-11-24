import { agentsPage } from "./agents-page.ts"
import { apiPage } from "./api-pages.ts"
import { mcpSchedulersPage, postizVsPostBridgePage } from "./compare-mcp-pages.ts"
import { alternativesPage, bufferPage, postBridgePage, postizPage } from "./compare-pages.ts"
import { cliPage } from "./cli-page.ts"
import { dataDeletionPage, privacyPage, termsPage } from "./legal-pages.ts"
import { autoReplyGuide, guidesPage, releasesGuide, xThreadGuide } from "./guide-pages.ts"
import { featuresPage, homePage, pricingPage } from "./main-pages.ts"
import { MCP_PAGE_IDS, mcpPage } from "./mcp-pages.ts"
import { networkPage } from "./network-pages.ts"
import { NETWORK_PAGES } from "./networks.ts"
import type { Page } from "./page.ts"
import { playbookPages, playbooksPage } from "./playbook-pages.ts"
import { counterPage, mastodonLimitsPage } from "./tools-pages.ts"

/** Every page of postjr.com, in the order the sitemap lists them. build.ts writes each to dist/ and the sitemap from this list. */
export const pages = (): ReadonlyArray<Page> => [
  homePage(),
  featuresPage(),
  pricingPage(),
  agentsPage(),
  ...MCP_PAGE_IDS.map(mcpPage),
  apiPage(),
  cliPage(),
  ...NETWORK_PAGES.map((n) => networkPage(n.id)),
  counterPage(),
  mastodonLimitsPage(),
  releasesGuide(),
  autoReplyGuide(),
  xThreadGuide(),
  guidesPage(),
  playbooksPage(),
  ...playbookPages(),
  alternativesPage(),
  bufferPage(),
  postizPage(),
  postBridgePage(),
  mcpSchedulersPage(),
  postizVsPostBridgePage(),
  privacyPage(),
  termsPage(),
  dataDeletionPage(),
]
