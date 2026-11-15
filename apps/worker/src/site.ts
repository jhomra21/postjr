import { env } from "./env.ts"

/** Where the legal pages live: the public site's origin, https://postjr.com unless SITE_URL says otherwise. */
export const siteUrl = (env.SITE_URL || "https://postjr.com").replace(/\/+$/, "")

/** Pages the site owns. The networks' developer apps still point at these paths on the app, so the app answers 301 to the site. */
const LEGAL_PATHS = new Set(["/privacy", "/terms", "/data-deletion"])

/** The redirect for a legal path, or undefined for any other request. A deletion request with a code is a status page only the app can answer. */
export const legalRedirect = (url: URL): Response | undefined =>
  LEGAL_PATHS.has(url.pathname) && !(url.pathname === "/data-deletion" && url.searchParams.has("code")) ? Response.redirect(`${siteUrl}${url.pathname}`, 301) : undefined
