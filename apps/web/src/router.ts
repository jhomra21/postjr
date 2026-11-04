import { createRouter } from "@solidjs/router"
import { Channels } from "./pages/Channels.tsx"
import { ComposeNew, EditPost } from "./pages/Compose.tsx"
import { History } from "./pages/History.tsx"
import { Queue } from "./pages/Queue.tsx"
import { Settings } from "./pages/Settings.tsx"

export const Router = createRouter({
  routes: [
    { path: "/", component: Queue },
    { path: "/compose", component: ComposeNew },
    { path: "/posts/:id", component: EditPost },
    { path: "/history", component: History },
    { path: "/channels", component: Channels },
    { path: "/settings", component: Settings },
  ],
})
