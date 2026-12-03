import { ABUSE, TooManyRequests } from "@postjr/domain/api"
import { type Network, POSTS_PER_DAY } from "@postjr/domain/networks"
import { Effect, Option, Schema } from "effect"
import { env } from "./env.ts"

/** FAKE_LIMITS keys: any ABUSE key, or a network's name for its per-account daily cap. */
const Overrides = Schema.Record(Schema.String, Schema.Finite)

/** Local end-to-end runs only (alchemy refuses FAKE_LIMITS on a deploy): lowers the numbers so a spec can reach them in a few calls. */
const overrides: Readonly<Record<string, number>> = env.FAKE_PROVIDER_URL && env.FAKE_LIMITS ? Option.getOrElse(Schema.decodeOption(Schema.fromJsonString(Overrides))(env.FAKE_LIMITS), () => ({})) : {}

const pick = (name: string, fallback: number) => overrides[name] ?? fallback

export const limits = {
  requestsPerMinute: pick("requestsPerMinute", ABUSE.requestsPerMinute),
  writesPerMinute: pick("writesPerMinute", ABUSE.writesPerMinute),
  postsPerDay: pick("postsPerDay", ABUSE.postsPerDay),
  postsPerDayNoPlan: pick("postsPerDayNoPlan", ABUSE.postsPerDayNoPlan),
  postsWaiting: pick("postsWaiting", ABUSE.postsWaiting),
  uploadsPerDay: pick("uploadsPerDay", ABUSE.uploadsPerDay),
  uploadBytesPerDay: pick("uploadBytesPerDay", ABUSE.uploadBytesPerDay),
  uploadBytesPerDayNoPlan: pick("uploadBytesPerDayNoPlan", ABUSE.uploadBytesPerDayNoPlan),
  apiKeys: pick("apiKeys", ABUSE.apiKeys),
  signUpsPerHour: pick("signUpsPerHour", ABUSE.signUpsPerHour),
  mailsPerHour: pick("mailsPerHour", ABUSE.mailsPerHour),
  xPerDay: pick("xPerDay", ABUSE.xPerDay),
  xPerDayTrial: pick("xPerDayTrial", ABUSE.xPerDayTrial),
  youtubePerDay: pick("youtubePerDay", ABUSE.youtubePerDay),
  youtubePerDayTrial: pick("youtubePerDayTrial", ABUSE.youtubePerDayTrial),
  pinterestPerDay: pick("pinterestPerDay", ABUSE.pinterestPerDay),
  pinterestPerDayTrial: pick("pinterestPerDayTrial", ABUSE.pinterestPerDayTrial),
} satisfies Record<keyof typeof ABUSE, number>

export const DAY_MS = 86_400_000

/** A wait in plain words for a refusal's message: "5 minutes", "3 hours". */
export const waitWords = (seconds: number) => {
  const [count, unit] = seconds < 3600 ? [Math.max(1, Math.ceil(seconds / 60)), "minute"] : [Math.ceil(seconds / 3600), "hour"]

  return `${count} ${unit}${count === 1 ? "" : "s"}`
}

/** Whole seconds until `at` (the moment a count's oldest entry leaves its window), at least 1. */
export const secondsUntil = (at: number, now: number) => Math.max(1, Math.ceil((at - now) / 1000))

export const postsPerDayFor = (network: Network) => pick(network, POSTS_PER_DAY[network])

/** The bindings count approximately and per Cloudflare location, and do not say when their window ends, so a refusal answers the whole period. */
const RATE_WINDOW_SECONDS = 60

/** Counts one request of the workspace against the minute's allowance, and a write against the smaller one for writes. */
export const spendRequest = (workspaceId: string, method: string) =>
  Effect.gen(function* () {
    const wait = () => new TooManyRequests({ message: "Too many requests from this workspace. Try again in a minute.", retryAfter: RATE_WINDOW_SECONDS })

    if (!(yield* Effect.promise(() => env.REQUESTS.limit({ key: workspaceId }))).success) return yield* wait()

    if (method !== "GET" && method !== "HEAD" && !(yield* Effect.promise(() => env.WRITES.limit({ key: workspaceId }))).success) return yield* wait()
  })
