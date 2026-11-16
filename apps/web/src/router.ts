import { createRouter, intentPreload, useLocation, useNavigate } from "@solidjs/router"
import { lazy } from "solid-js"
import { reloadForMissingChunk } from "./build.ts"
import { Agenda } from "./pages/Agenda.tsx"
import { NotFound } from "./pages/NotFound.tsx"
import { preloadAccounts, preloadAgenda, preloadAnalytics, preloadCalendar, preloadCompose, preloadHistory } from "./preload.ts"
import { retryRead } from "./retry.ts"

// The Agenda is where `/` lands, so it ships in the main bundle. The rest load on first visit; hovering or focusing a link starts the load and the data read.
const recoverMissingChunk = (failure: Error) => {
  reloadForMissingChunk()

  throw failure
}

const page = <T>(load: () => Promise<T>) => () => retryRead(load).catch(recoverMissingChunk)

const Accounts = lazy(page(() => import("./pages/Accounts.tsx")), { export: "Accounts" })
const Analytics = lazy(page(() => import("./pages/Analytics.tsx")), { export: "Analytics" })
const Calendar = lazy(page(() => import("./pages/Calendar.tsx")), { export: "Calendar" })
const ComposePage = lazy(page(() => import("./pages/Compose.tsx")), { export: "ComposePage" })
const History = lazy(page(() => import("./pages/History.tsx")), { export: "History" })
const Settings = lazy(page(() => import("./pages/Settings.tsx")), { export: "Settings" })

/** A route that only sends the browser elsewhere, keeping the query (a connect callback lands with one). */
const redirect = (to: string) => () => {
  const navigate = useNavigate()
  const location = useLocation()
  navigate(`${to}${location.search}`, { replace: true })

  return null
}

/**
 * `/` opens the agenda: it is the view that lists what needs attention and
 * what is due, which is what the old queue did at `/`. The calendar is one
 * click away in the sidebar and in the Month | Week | Agenda control.
 */
export const Router = createRouter({
  // A short rest on a link is intent; focus and touch start at once. The delay keeps a pointer sweeping across the sidebar from reading every page.
  preloadLinks: intentPreload({ delay: 60 }),
  routes: [
    { path: "/", component: redirect("/agenda") },
    { path: "/calendar/:view?", component: Calendar, preload: preloadCalendar },
    { path: "/agenda", component: Agenda, preload: preloadAgenda },
    { path: "/canvas", component: redirect("/accounts") },
    // One route: a new draft's first save moves it to /posts/:id without remounting the composer.
    { path: ["/compose", "/posts/:id"], component: ComposePage, preload: preloadCompose },
    { path: "/history", component: History, preload: preloadHistory },
    { path: "/analytics", component: Analytics, preload: preloadAnalytics },
    { path: "/accounts", component: Accounts, preload: preloadAccounts },
    { path: "/channels", component: redirect("/accounts") },
    { path: "/settings", component: Settings },
    { path: ["/agent-sign-in", "/agent-consent"], component: () => null },
    { path: "*", component: NotFound },
  ],
})
