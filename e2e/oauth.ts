/**
 * The connect walk the OAuth network specs share (X, TikTok, Instagram,
 * Threads): start the flow as PostJr does, approve the fake consent page on
 * its quick path as a handle, and follow PostJr's callback as the browser
 * would. Only `connectVia` asserts a connection. Refusal tests call
 * `consentAs` or `approveAs` and assert the error they expect.
 */
import { ConsentUrl, expect, json, type APIRequestContext } from "./support.ts"
import { MAINTENANCE_CRON } from "../packages/domain/src/publication.ts"

type Network = "x" | "tiktok" | "instagram" | "threads" | "linkedin" | "youtube" | "pinterest"

/** Starts the connect flow and answers the consent page's URL. */
export const startUrl = async (request: APIRequestContext, network: Network) => {
  const start = await request.post(`/v1/channels/oauth/${network}/connect`)
  expect(start.ok(), await start.text()).toBe(true)

  return new URL((await json(start, ConsentUrl)).url)
}

/** Approves a consent page on its quick path as `handle`, follows PostJr's callback and answers where PostJr sent the browser back to. */
export const approveAs = async (request: APIRequestContext, consent: string | URL, handle: string) => {
  const page = new URL(consent)
  page.searchParams.set("__handle", handle)
  const approved = await request.get(page.toString(), { maxRedirects: 0 })
  expect(approved.status()).toBe(302)
  const callback = new URL(approved.headers().location!)
  const done = await request.get(callback.pathname + callback.search, { maxRedirects: 0 })

  return new URL(done.headers().location!, "http://x").searchParams
}

/** The whole walk for one network and handle, without judging the answer. */
export const consentAs = async (request: APIRequestContext, network: Network, handle: string) => approveAs(request, await startUrl(request, network), handle)

/** Connects an account and answers its channel id. */
export const connectVia = async (request: APIRequestContext, network: Network, handle: string) => {
  const back = await consentAs(request, network, handle)
  expect(back.get("error")).toBeNull()

  return back.get("connected")!
}

/** Fires the daily maintenance run (token refresh, health checks) as if the clock read `time`. */
export const maintain = async (request: APIRequestContext, time: number) =>
  expect((await request.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(MAINTENANCE_CRON)}&time=${time}`)).ok()).toBe(true)
