import { useBeforeLeave } from "@solidjs/router"
import { Predicate } from "effect"
import { onCleanup } from "solid-js"
import { hasUnsavedEdits } from "./compose/autosave.ts"
import { onNewBuild, reloadableBuild, spendReload } from "./build.ts"

/** How long after a tab returns that a newly heard build still counts as "found on return". */
const RETURN_WINDOW_MS = 10_000

/**
 * A tab keeps its JavaScript across a deploy, so after one it can run code the
 * server no longer matches. Once the server reports another build, the tab
 * loads the new one at a moment that costs nothing: the next in-app
 * navigation loads its destination as a page instead of a route change, and a
 * tab coming back from the background loads in place. Never while a composer
 * holds an edit the server lacks or a save or upload is in flight. Call once
 * inside the signed-in layout, under the router.
 */
export const useFreshBundle = () => {
  const ready = () => {
    const build = reloadableBuild()

    return build !== undefined && !hasUnsavedEdits() ? build : undefined
  }

  useBeforeLeave((e) => {
    const build = ready()

    // A number is a step through history, which the browser's own load would repeat.
    if (build === undefined || !Predicate.isString(e.to) || e.defaultPrevented) return
    spendReload(build)
    e.preventDefault()
    location[e.options?.replace ? "replace" : "assign"](e.to)
  })

  const reload = () => {
    const build = ready()

    if (build === undefined) return
    spendReload(build)
    location.reload()
  }

  let returnedAt = 0

  // The first answer after a return is what names the new build, so a build heard just after a return reloads too.
  const onVisible = () => {
    if (document.visibilityState !== "visible") return
    returnedAt = Date.now()
    reload()
  }

  document.addEventListener("visibilitychange", onVisible)
  const stopListening = onNewBuild(() => Date.now() - returnedAt < RETURN_WINDOW_MS && reload())

  onCleanup(() => {
    document.removeEventListener("visibilitychange", onVisible)
    stopListening()
  })
}
