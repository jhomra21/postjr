import { esc } from "./layout.ts"

/** The day the sources of the tool and guide pages were read (the character limit pages, the Mastodon list and the question guides). */
export const READ = "2026-12-14"
export const READ_LONG = "14 December 2026"

export type Source = readonly [name: string, url: string]

/** The "Sources" section of a page: each source linked, with the day it was read. */
export const sourcesSection = (sources: ReadonlyArray<Source>, readLong: string = READ_LONG) => `<section aria-labelledby="sources">
        <h2 id="sources">Sources</h2>
        <p>Read ${readLong}.</p>
        <ul>${sources.map(([name, href]) => `<li><a href="${href}" rel="noopener">${esc(name)}</a></li>`).join("")}</ul>
      </section>`
