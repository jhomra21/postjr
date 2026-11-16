const DELAYS = [250, 500, 1000] as const
const RETRYABLE_STATUSES = new Set([500, 502, 503, 504])

/** Retries a read after transient failures; the wait is cleared when its request is cancelled. */
export const retryRead = async <T>(
  operation: () => Promise<T>,
  retryable: (value: T) => boolean = () => false,
  signal?: AbortSignal,
): Promise<T> => {
  for (const delay of [...DELAYS, 0]) {
    if (signal?.aborted) throw signal.reason

    try {
      const value = await operation()

      if (!retryable(value) || delay === 0) return value
    } catch (error) {
      if (signal?.aborted) throw signal.reason

      if (delay === 0) throw error
    }

    await new Promise<void>((resolve, reject) => {
      // The timer bounds each retry wait; the abort listener is removed on either outcome.
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", abort)
        resolve()
      }, delay)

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
