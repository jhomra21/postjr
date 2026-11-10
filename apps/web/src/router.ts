import { createRouter, useLocation, useNavigate } from "@solidjs/router"
import { Accounts } from "./pages/Accounts.tsx"
import { Agenda } from "./pages/Agenda.tsx"
import { Calendar } from "./pages/Calendar.tsx"
import { ComposePage } from "./pages/Compose.tsx"
import { History } from "./pages/History.tsx"
import { NotFound } from "./pages/NotFound.tsx"
import { Settings } from "./pages/Settings.tsx"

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
  routes: [
    { path: "/", component: redirect("/agenda") },
    { path: "/calendar/:view?", component: Calendar },
    { path: "/agenda", component: Agenda },
    { path: "/canvas", component: redirect("/accounts?view=board") },
    // One route: a new draft's first save moves it to /posts/:id without remounting the composer.
    { path: ["/compose", "/posts/:id"], component: ComposePage },
    { path: "/history", component: History },
    { path: "/accounts", component: Accounts },
    { path: "/channels", component: redirect("/accounts") },
    { path: "/settings", component: Settings },
    { path: ["/agent-sign-in", "/agent-consent"], component: () => null },
    { path: "*", component: NotFound },
  ],
})
