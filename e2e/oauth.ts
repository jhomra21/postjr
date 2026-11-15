/**
 * The connect walk the OAuth network specs share (X, TikTok, Instagram,
 * Threads, YouTube; Discord ends in a choice of channels): start the flow as PostJr does, approve the fake consent page on
 * its quick path as a handle, and follow PostJr's callback as the browser
 * would. Only `connectVia` asserts a connection. Refusal tests call
 * `consentAs` or `approveAs` and assert the error they expect.
 */
import { Schema } from "effect"
import { Channel, DiscordChoices, PendingChoice } from "../packages/domain/src/api.ts"
import { ConsentUrl, expect, json, type APIRequestContext } from "./support.ts"
import { MAINTENANCE_CRON } from "../packages/domain/src/publication.ts"

type Network = "x" | "tiktok" | "instagram" | "threads" | "linkedin" | "youtube" | "discord" | "pinterest" | "slack" | "reddit"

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
export const connectVia = async (request: APIRequestContext, network: Exclude<Network, "discord">, handle: string) => {
  const back = await consentAs(request, network, handle)
  expect(back.get("error")).toBeNull()

  return back.get("connected")!
}

/**
 * Adds the fake Discord bot to the server `handle` and chooses channels of it (by name), as the owner does on Accounts.
 * Answers the channel ids in the order chosen. Discord's callback does not connect anything itself: it hands back a
 * `discordPick` that the choice then uses.
 */
export const connectDiscord = async (request: APIRequestContext, handle: string, names: ReadonlyArray<string> = ["general"]) => {
  const back = await consentAs(request, "discord", handle)
  expect(back.get("error")).toBeNull()
  const pick = back.get("discordPick")!
  expect(pick).toBeTruthy()
  const choices = await json(await request.get(`/v1/channels/discord/${pick}`), DiscordChoices)
  const ids = names.map((name) => choices.channels.find((c) => c.name === name)!.id)
  const made = await request.post(`/v1/channels/discord/${pick}`, { data: { channelIds: ids } })
  expect(made.ok(), await made.text()).toBe(true)
  const channels = await json(made, Schema.Array(Channel))

  return names.map((name) => channels.find((c) => c.handle === `#${name}`)!.id)
}

/**
 * Signs a Slack workspace in as `handle`, then chooses the channels `<handle>-<suffix>` of the fake workspace (general, launch,
 * ops): one account for each, answered in the order asked.
 */
export const connectSlack = async (request: APIRequestContext, handle: string, suffixes: ReadonlyArray<string> = ["general"]) => {
  const back = await consentAs(request, "slack", handle)
  expect(back.get("error")).toBeNull()
  expect(back.get("network")).toBe("slack")
  const state = back.get("choose")!
  const offer = await json(await request.get(`/v1/channels/oauth/slack/choose/${state}`), PendingChoice)
  const ids = suffixes.map((s) => offer.channels.find((c) => c.name === `${handle}-${s}`)!.id)
  const chosen = await request.post(`/v1/channels/oauth/slack/choose/${state}`, { data: { channelIds: ids } })
  expect(chosen.ok(), await chosen.text()).toBe(true)

  return json(chosen, Schema.Array(Channel))
}

/** Fires the daily maintenance run (token refresh, health checks) as if the clock read `time`. */
export const maintain = async (request: APIRequestContext, time: number) =>
  expect((await request.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(MAINTENANCE_CRON)}&time=${time}`)).ok()).toBe(true)
