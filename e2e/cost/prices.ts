/**
 * Cloudflare's list prices and allowances, in US dollars, read from each product's pricing page on 2026-11-10.
 * `included` is the Workers Paid plan's monthly allowance, shared by the whole account; `free` is the Workers Free
 * plan's own limit (per day unless the name says month), which stops the service instead of billing past it.
 * Update a block by reading its page again and changing the date next to it.
 */
export const PRICES = {
  plan: {
    baseUsdPerMonth: 5,
    source: "https://developers.cloudflare.com/workers/platform/pricing/",
    fetched: "2026-11-10",
  },
  workers: {
    requests: { included: 10_000_000, usdPerMillion: 0.3, freePerDay: 100_000 },
    cpuMs: { included: 30_000_000, usdPerMillion: 0.02 },
    source: "https://developers.cloudflare.com/workers/platform/pricing/",
    fetched: "2026-11-10",
  },
  durableObjects: {
    requests: { included: 1_000_000, usdPerMillion: 0.15, freePerDay: 100_000 },
    /** Incoming WebSocket messages count as requests at this ratio (one request per 20 messages). */
    websocketMessagesPerRequest: 20,
    durationGbSeconds: { included: 400_000, usdPerMillion: 12.5, freePerDay: 13_000 },
    /** Duration is billed as if the object held this much memory. */
    billedMemoryGb: 0.128,
    sqlRowsRead: { included: 25_000_000_000, usdPerMillion: 0.001, freePerDay: 5_000_000 },
    sqlRowsWritten: { included: 50_000_000, usdPerMillion: 1, freePerDay: 100_000 },
    sqlStoredGb: { included: 5, usdPerGbMonth: 0.2, freeTotal: 5 },
    source: "https://developers.cloudflare.com/durable-objects/platform/pricing/",
    fetched: "2026-11-10",
  },
  d1: {
    rowsRead: { included: 25_000_000_000, usdPerMillion: 0.001, freePerDay: 5_000_000 },
    rowsWritten: { included: 50_000_000, usdPerMillion: 1, freePerDay: 100_000 },
    storedGb: { included: 5, usdPerGbMonth: 0.75, freeTotal: 5 },
    source: "https://developers.cloudflare.com/d1/platform/pricing/",
    fetched: "2026-11-10",
  },
  queues: {
    /** One operation per 64 KB written, read or deleted; a KB is 1,000 bytes and each message adds about 100 bytes of metadata. */
    operations: { included: 1_000_000, usdPerMillion: 0.4, freePerDay: 10_000 },
    chunkBytes: 64_000,
    metadataBytes: 100,
    source: "https://developers.cloudflare.com/queues/platform/pricing/",
    fetched: "2026-11-10",
  },
  r2: {
    storedGb: { included: 10, usdPerGbMonth: 0.015 },
    classA: { included: 1_000_000, usdPerMillion: 4.5 },
    classB: { included: 10_000_000, usdPerMillion: 0.36 },
    source: "https://developers.cloudflare.com/r2/pricing/",
    fetched: "2026-11-10",
  },
  images: {
    /** The binding's `info()` is free; each `output()` is a unique transformation (billed once per month for the same source and parameters). */
    transformations: { included: 5_000, usdPerThousand: 0.5, freePerMonth: 5_000 },
    source: "https://developers.cloudflare.com/images/pricing/",
    fetched: "2026-11-10",
  },
  workersAi: {
    usdPerThousandNeurons: 0.011,
    freeNeuronsPerDay: 10_000,
    /** @cf/google/gemma-4-26b-a4b-it, the model describe.ts calls. */
    gemma4: { neuronsPerMillionInputTokens: 9_091, neuronsPerMillionOutputTokens: 27_273 },
    source: "https://developers.cloudflare.com/workers-ai/platform/pricing/",
    fetched: "2026-11-10",
  },
} as const

export type Prices = typeof PRICES
