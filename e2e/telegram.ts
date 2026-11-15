/**
 * Telegram in e2e runs: the person's side of the connect flow, played against the fake network (e2e/fake/telegram.ts).
 * PostJr gives a code; the person adds the bot to a chat and sends `/connect <code>` there; the fake delivers that message
 * to PostJr's webhook as Telegram does.
 */
import { Schema } from "effect"
import { Channel, TelegramConnect } from "../packages/domain/src/api.ts"
import { expect, FAKE, json, type APIRequestContext } from "./support.ts"

export type BotPlace = "administrator" | "admin-no-post" | "member" | "none" | "left" | "kicked"

const Delivery = Schema.Struct({ delivered: Schema.Boolean, status: Schema.Finite })

/** One of the fake's test endpoints (POST /__telegram/<route>). */
export const telegramControl = async <S extends Schema.ConstraintDecoder<unknown>>(request: APIRequestContext, route: string, data: Readonly<Record<string, string | number | undefined>>, schema: S): Promise<S["Type"]> => {
  const response = await request.post(`${FAKE()}/__telegram/${route}`, { data })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, schema)
}

/** A chat for the bot to be in: its public username is the handle, and `bot` is the bot's place in it. */
export const addChat = (request: APIRequestContext, handle: string, options: { readonly type?: "channel" | "group"; readonly bot?: BotPlace; readonly title?: string } = {}) =>
  telegramControl(request, "chat", { handle, ...options }, Schema.Struct({ chatId: Schema.Finite }))

/** A person writes in the chat; the answer says whether Telegram delivered it to the webhook and what the webhook answered. */
export const say = (request: APIRequestContext, handle: string, text: string, secret?: string) =>
  telegramControl(request, "say", { handle, text, ...(secret && { secret }) }, Delivery)

/** The bot's own messages in the chat, delivered to the webhook as channel posts. */
export const echo = (request: APIRequestContext, handle: string) => telegramControl(request, "echo", { handle }, Schema.Struct({ statuses: Schema.Array(Schema.Finite) }))

/** Changes the bot's place in the chat; Telegram tells the webhook. */
export const moveBot = (request: APIRequestContext, handle: string, bot: BotPlace) => telegramControl(request, "member", { handle, bot }, Delivery)

/** Makes the chat's messages `hours` older, for the 48-hour limit on deleting. */
export const age = (request: APIRequestContext, handle: string, hours: number) => telegramControl(request, "age", { handle, hours }, Schema.Struct({ ok: Schema.Boolean }))

/** Asks PostJr for a code, as the Add account sheet does; `channelId` is a reconnect. */
export const startTelegram = async (request: APIRequestContext, channelId?: string) => {
  const response = await request.post("/v1/channels/telegram/connect", { data: { channelId } })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, TelegramConnect)
}

/** The channel for a chat, once PostJr has added it. */
export const channelFor = async (request: APIRequestContext, handle: string) =>
  (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.network === "telegram" && c.handle === `@${handle}`)

/** Connects a chat through the code flow end to end; answers the channel's id. */
export const connectTelegram = async (request: APIRequestContext, handle: string, options: { readonly type?: "channel" | "group"; readonly title?: string } = {}) => {
  const { code } = await startTelegram(request)
  await addChat(request, handle, { ...options, bot: "administrator" })
  const said = await say(request, handle, options.type === "group" ? `/start ${code}` : `/connect ${code}`)
  expect(said).toEqual({ delivered: true, status: 200 })
  await expect.poll(async () => (await channelFor(request, handle))?.status, { timeout: 15_000 }).toBe("active")

  return (await channelFor(request, handle))!.id
}
