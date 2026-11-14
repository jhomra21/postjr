/** Set once this browser dismissed the Agenda's first-run card. */
export const FIRST_RUN_DISMISSED_KEY = "j-post.first-run-dismissed"

/** Per-browser choices. Blocked storage reads as empty, and a write that fails leaves the choice standing for this page only. */
export const readStored = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export const writeStored = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // The choice still holds for this page.
  }
}
