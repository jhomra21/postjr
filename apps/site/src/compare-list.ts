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

/** The rivals as linked HTML in a sentence: "Buffer, Postiz and Zernio". */
export const vsLinks = (): string => {
  const links = VS_RIVALS.map((r) => `<a href="${r.path}">${r.name}</a>`)

  return `${links.slice(0, -1).join(", ")} and ${links.at(-1)}`
}
