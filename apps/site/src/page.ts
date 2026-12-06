export const ORIGIN = "https://postjr.com"
export const APP = "https://app.postjr.com"
export const SUPPORT = "support@postjr.com"

/** The day every competitor page was last read. Each comparison page carries it, so a reader can judge how old a figure is. Change it only after reading the sources again. */
export const CHECKED = "2026-12-06"
export const CHECKED_LONG = "6 December 2026"

export type Faq = ReadonlyArray<readonly [question: string, answer: string]>

export interface Page {
  /** The URL path with no trailing slash; "/" is the home page. */
  readonly path: string
  readonly title: string
  readonly description: string
  /** The day the page's content last changed, for the sitemap and dateModified. Set it where the content is checked by hand; the build falls back to the last commit of the page's source file. */
  readonly updated?: string
  /** Everything inside <main>, starting with the <h1>. */
  readonly body: string
  /** The class of <main>: "doc" for a reading column. */
  readonly main: string
  /** The parent pages after Home, for the breadcrumb trail and its structured data. */
  readonly crumbs: ReadonlyArray<readonly [name: string, path: string]>
  /** The headline and line on the page's share card. */
  readonly card: readonly [headline: string, line: string]
  /** The questions a visible FAQ section answers. The section and its FAQPage data come from this one list. */
  readonly faq?: Faq
  /** What follows the FAQ inside <main> (the home page's Playbooks). */
  readonly afterFaq?: string
  /** Extra structured data nodes for the page. */
  readonly nodes?: ReadonlyArray<object>
  /** Scripts the page loads, as paths under /. */
  readonly scripts?: ReadonlyArray<string>
  /** The header link that is the current page. */
  readonly nav?: string
  /** The page draws network logos from the SVG sprite. */
  readonly logos?: boolean
  /** og:image alt text. */
  readonly imageAlt: string
}

/** The share card of a page: the shared one for Home, one per page otherwise (public/og/, drawn by e2e/render-site-images.ts). */
export const cardPath = (path: string) => (path === "/" ? "/og.png" : `/og/${path.slice(1).replaceAll("/", "-")}.png`)

export const url = (path: string) => (path === "/" ? `${ORIGIN}/` : `${ORIGIN}${path}`)
