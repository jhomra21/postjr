import { BUILD_HEADER } from "@postjr/domain/api"
import { retryRead, retryableStatus } from "./retry.ts"

/** This bundle's build id (apps/web/vite.config.ts); empty in dev, where no tab reloads. */
declare const __BUILD_ID__: string

/** This bundle's build id, or undefined in dev, where there is none. */
export const bundleBuild = () => __BUILD_ID__ || undefined

/** The build id the one reload for it was already spent on: a deploy that keeps serving an older bundle must not loop. */
const RELOADED = "postjr:reloaded-for-build"

let newer: string | undefined
let writes = 0
let heard: (() => void) | undefined

/** Runs `listener` whenever the server names a build other than this bundle's. */
export const onNewBuild = (listener: () => void) => {
  heard = listener

  return () => void (heard = undefined)
}

/** Records the build the server reports (a response header or the events socket's first message); a different one than this bundle's means the tab is stale. */
export const noteBuild = (id: string | null | undefined) => {
  if (!__BUILD_ID__ || !id || id === __BUILD_ID__) return
  newer = id
  heard?.()
}

/** fetch for the API client: reads the build off every answer and counts the writes (saves, uploads) still in flight. */
export const trackedFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const method = init?.method ?? (input instanceof Request ? input.method : "GET")
  const write = method.toUpperCase() !== "GET"

  if (write) writes += 1

  try {
    const response = write
      ? await fetch(input, init)
      : await retryRead(() => fetch(input, init), (answer) => retryableStatus(answer.status), init?.signal ?? (input instanceof Request ? input.signal : undefined))

    noteBuild(response.headers.get(BUILD_HEADER))

    return response
  } finally {
    if (write) writes -= 1
  }
}

/** The newer build this tab may reload for now: none while a write is in flight, or once its reload was spent. */
export const reloadableBuild = () => (newer !== undefined && writes === 0 && sessionStorage.getItem(RELOADED) !== newer ? newer : undefined)

/** Spends the reload for `build`; call it just before loading the page again. */
export const spendReload = (build: string) => sessionStorage.setItem(RELOADED, build)

/** A missing hashed chunk can outlive the version that emitted it; reload once for this bundle. */
export const reloadForMissingChunk = () => {
  const build = bundleBuild()

  if (!build || sessionStorage.getItem(RELOADED) === build) return false
  spendReload(build)
  location.reload()

  return true
}
