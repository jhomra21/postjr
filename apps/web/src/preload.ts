import type { RoutePreloadFunc } from "@solidjs/router"
import { getAnalytics, getGroups, getImageModels, getHasCopies, getLatestPost, getPost, getPostsPage, getPublications, getPublicationsBetween, getPublicationsPage, HISTORY_STATES } from "./api.ts"
import { calendarRange, readDays } from "./format.ts"
import { FIRST_RUN_DISMISSED_KEY, readStored } from "./storage.ts"

/*
 * Each route's first-render reads, started before its page code has loaded or
 * mounted. They call the same cached queries with the same arguments the page
 * does, so the page's own read joins the request already in flight. What the
 * shell reads on every page is already cached and left out: accounts (channels),
 * health, me, billing, the upcoming copies and the failed and unconfirmed lists.
 * Settings has no read of its own, so it has no preload.
 */

export const preloadCalendar: RoutePreloadFunc = ({ params, location }) => {
  // SAFETY: the page types `search.at` the same way; a repeated ?at= is an array there too, which parseDay reads as no day.
  const { at } = location.query as { at?: string }
  const [from, to] = calendarRange(params.view, at)
  void getPublicationsBetween(from, to)
  void getGroups()
}

export const preloadAgenda: RoutePreloadFunc = () => {
  void getPublications("published")
  void getPostsPage()

  if (readStored(FIRST_RUN_DISMISSED_KEY) !== "1") {
    void getLatestPost()
    void getHasCopies()
  }
}

export const preloadHistory: RoutePreloadFunc = () => {
  void getPublicationsPage(HISTORY_STATES)
}

export const preloadAccounts: RoutePreloadFunc = () => {
  void getAnalytics(7)
  void getGroups()
  void getPublications("published")
}

export const preloadAnalytics: RoutePreloadFunc = ({ location }) => {
  // SAFETY: the page types `search.days` the same way; a repeated ?days= is an array there too, which readDays reads as the default.
  const { days } = location.query as { days?: string | ReadonlyArray<string> }
  void getAnalytics(readDays(days))
}

/** A new post reads no post; an edit reads the post, and the composer reads the groups and the image models. */
export const preloadCompose: RoutePreloadFunc = ({ params }) => {
  if (params.id) void getPost(params.id)
  void getGroups()
  void getImageModels()
}
