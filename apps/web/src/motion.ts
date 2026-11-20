/** Applies a DOM update as a short view transition, or immediately without motion. */
export const withViewTransition = async (swap: () => void | Promise<void>) => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !document.startViewTransition) return await swap()

  await document.startViewTransition(swap).finished
}
