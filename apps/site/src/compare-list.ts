/** The products PostJr has a "/vs/<name>" page for, in the order the footer and the comparison links list them. */
export const VS_RIVALS: ReadonlyArray<{ readonly name: string; readonly path: string }> = [
  { name: "Buffer", path: "/vs/buffer" },
  { name: "Postiz", path: "/vs/postiz" },
  { name: "Post Bridge", path: "/vs/post-bridge" },
  { name: "Typefully", path: "/vs/typefully" },
  { name: "Hootsuite", path: "/vs/hootsuite" },
  { name: "Publer", path: "/vs/publer" },
  { name: "Metricool", path: "/vs/metricool" },
  { name: "Zernio", path: "/vs/zernio" },
]

/** The "best of" list pages, in the order the footer and the comparison links list them. */
export const BEST_PAGES: ReadonlyArray<{ readonly name: string; readonly path: string }> = [
  { name: "Best schedulers with an API", path: "/best/social-media-scheduler-api" },
  { name: "Best for Bluesky and Mastodon", path: "/best/bluesky-mastodon-scheduler" },
  { name: "Best cheap schedulers", path: "/best/cheap-social-media-scheduler" },
  { name: "Best for agencies", path: "/best/social-media-scheduler-for-agencies" },
  { name: "Best under $30", path: "/best/social-media-scheduler-under-30" },
]

/** The ranked lists as linked HTML in a sentence. */
export const bestLinks = (): string => {
  const links = BEST_PAGES.map((b) => `<a href="${b.path}">${b.name.toLowerCase()}</a>`)

  return `${links.slice(0, -1).join(", ")} and ${links.at(-1)}`
}

/** The rivals as linked HTML in a sentence: "Buffer, Postiz and Zernio". */
export const vsLinks = (): string => {
  const links = VS_RIVALS.map((r) => `<a href="${r.path}">${r.name}</a>`)

  return `${links.slice(0, -1).join(", ")} and ${links.at(-1)}`
}
