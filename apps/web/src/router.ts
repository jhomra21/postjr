import { createRouter, useLocation, useNavigate } from "@solidjs/router"
import { Accounts } from "./pages/Accounts.tsx"
import { Calendar } from "./pages/Calendar.tsx"
import { Canvas } from "./pages/Canvas.tsx"
import { ComposeNew, EditPost } from "./pages/Compose.tsx"
import { History } from "./pages/History.tsx"
import { Queue } from "./pages/Queue.tsx"
import { Settings } from "./pages/Settings.tsx"

/** A route that only sends the browser elsewhere, keeping the query (a connect callback lands with one). */
const redirect = (to: string) => () => {
  const navigate = useNavigate()
  const location = useLocation()
  navigate(`${to}${location.search}`, { replace: true })
  return null
}

export const Router = createRouter({
  routes: [
    { path: "/", component: Queue },
    { path: "/calendar/:view?", component: Calendar },
    { path: "/canvas", component: Canvas },
    { path: "/compose", component: ComposeNew },
    { path: "/posts/:id", component: EditPost },
    { path: "/history", component: History },
    { path: "/accounts", component: Accounts },
    { path: "/channels", component: redirect("/accounts") },
    { path: "/settings", component: Settings },
  ],
})
