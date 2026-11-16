import { alternativesPage, bufferPage, postBridgePage, postizPage } from "./compare-pages.ts"
import { dataDeletionPage, privacyPage, termsPage } from "./legal-pages.ts"
import { agentsPage, featuresPage, homePage, pricingPage } from "./main-pages.ts"
import { networkPage } from "./network-pages.ts"
import { NETWORK_PAGES } from "./networks.ts"
import type { Page } from "./page.ts"
import { playbookPages, playbooksPage } from "./playbook-pages.ts"
import { counterPage } from "./tools-pages.ts"

/** Every page of postjr.com, in the order the sitemap lists them. build.ts writes each to dist/ and the sitemap from this list. */
export const pages = (): ReadonlyArray<Page> => [
  homePage(),
  featuresPage(),
  pricingPage(),
  agentsPage(),
  ...NETWORK_PAGES.map((n) => networkPage(n.id)),
  counterPage(),
  playbooksPage(),
  ...playbookPages(),
  alternativesPage(),
  bufferPage(),
  postizPage(),
  postBridgePage(),
  privacyPage(),
  termsPage(),
  dataDeletionPage(),
]
