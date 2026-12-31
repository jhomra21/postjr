const DELAYS = [250, 500, 1000] as const
const RETRYABLE_STATUSES = new Set([500, 502, 503, 504])

/** The longest one read waits in all. A server that asks for more gets its refusal shown, with a Retry, instead of a page that loads for minutes. */
const LONGEST_WAIT_MS = 10_000

/** Retries a read after transient failures, no sooner than `waitOf` says; the wait is cleared when its request is cancelled. */
export const retryRead = async <T>(
  operation: () => Promise<T>,
  retryable: (value: T) => boolean = () => false,
  signal?: AbortSignal,
  waitOf: (value: T) => number = () => 0,
): Promise<T> => {
  let waited = 0

  for (const delay of [...DELAYS, 0]) {
    if (signal?.aborted) throw signal.reason
    let wait: number = delay

    try {
      const value = await operation()

      if (!retryable(value) || delay === 0) return value
      wait = Math.max(delay, waitOf(value))

      if (waited + wait > LONGEST_WAIT_MS) return value
    } catch (error) {
      if (signal?.aborted) throw signal.reason

      if (delay === 0) throw error
    }

    waited += wait

    await new Promise<void>((resolve, reject) => {
      // The timer bounds each retry wait; the abort listener is removed on either outcome.
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", abort)
        resolve()
      }, wait)

      const abort = () => {
        clearTimeout(timer)
        signal?.removeEventListener("abort", abort)
        reject(signal?.reason)
      }

      signal?.addEventListener("abort", abort, { once: true })

      if (signal?.aborted) abort()
    })
  }

  throw new Error("Unreachable retry state")
}

export const retryableStatus = (status: number) => RETRYABLE_STATUSES.has(status)

/** How long an answer asks to be left alone, from Retry-After (seconds or a date) or Better Auth's X-Retry-After; 0 when it does not say. */
export const retryAfterMs = ({ headers }: Response) => {
  const after = headers.get("retry-after") ?? headers.get("x-retry-after")

  if (after === null) return 0
  const seconds = Number(after)

  return (Number.isNaN(seconds) ? Date.parse(after) - Date.now() : seconds * 1000) || 0
}
