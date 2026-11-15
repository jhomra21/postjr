import { ConnectFailed, NotFound } from "@postjr/domain/api"
import type { Server } from "@postjr/providers/adapter"
import { Effect, Result, Schema } from "effect"
import { randomToken } from "./crypto.ts"
import { all } from "./db.ts"
import { registry, toChannel, upsertChannel } from "./channels.ts"
import { type Outcome, oauthRedirect } from "./connect.ts"
import { peekState, saveState, takeState } from "./oauth.ts"

/**
 * Discord's accounts are channels, and one consent page adds the bot to a whole server. The callback therefore does not
 * connect anything: it remembers the server under a `pick` token (an `oauth_state` row of this network, good for the
 * state's 10 minutes) and sends the browser to Accounts, where the owner chooses channels. The pick only names a server
 * this workspace added the bot to, which is what lets the workspace list that server's channels.
 */
const PICK = "discord-pick"

const Remembered = Schema.fromJsonString(Schema.Struct({ name: Schema.String, icon: Schema.NullOr(Schema.String) }))

export const finishDiscordConnect = (workspaceId: string, query: { state: string; code?: string; error?: string }): Effect.Effect<Outcome> =>
  Effect.gen(function* () {
    const saved = yield* takeState(workspaceId, "discord", query.state)

    if (!saved) return { error: "The sign-in link expired. Try connecting again." }

    if (query.error || !query.code) return { error: "Discord did not add the bot to a server." }
    const server = registry.get("discord")?.server

    if (!server) return { error: "This PostJr is not set up for Discord." }
    const joined = yield* Effect.result(server.join({ code: query.code, redirectUri: oauthRedirect("discord") }))

    if (Result.isFailure(joined)) return { error: `Discord refused the connection: ${joined.failure.message}` }
    const pick = randomToken(24)
    yield* saveState({ state: pick, workspaceId, network: PICK, instanceDomain: joined.success.id, verifier: JSON.stringify({ name: joined.success.name, icon: joined.success.icon }) })

    return { discordPick: pick }
  })

/** The server a pick token names, and the channels the bot can post in there. */
const serverOf = (workspaceId: string, pick: string) =>
  Effect.gen(function* () {
    const saved = yield* peekState(workspaceId, PICK, pick)
    const adapter = registry.get("discord")?.server

    if (!saved?.instanceDomain || !adapter) return yield* new NotFound({ message: "The Discord server choice expired. Add the bot to the server again." })
    const remembered = yield* Schema.decodeEffect(Remembered)(saved.verifier).pipe(Effect.orDie)
    const server: Server = { id: saved.instanceDomain, ...remembered }
    const channels = yield* adapter.channels(server.id).pipe(Effect.mapError((e) => new ConnectFailed({ message: `Discord did not list the server's channels: ${e.message}` })))

    return { adapter, server, channels }
  })

export const discordChoices = (workspaceId: string, pick: string) =>
  Effect.gen(function* () {
    const { server, channels } = yield* serverOf(workspaceId, pick)
    const added = yield* all<{ external_id: string }>("SELECT external_id FROM channel WHERE workspace_id = ?1 AND network = 'discord' AND status = 'active'", workspaceId)
    const have = new Set(added.map((r) => r.external_id))

    return { server: server.name, channels: channels.map((c) => ({ id: c.id, name: c.name, added: have.has(c.id) })) }
  })

/** One account per chosen channel. A channel that was added before is made active again, which is what reconnecting one is. */
export const connectDiscordChannels = (workspaceId: string, pick: string, channelIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { adapter, server, channels } = yield* serverOf(workspaceId, pick)
    const byId = new Map(channels.map((c) => [c.id, c]))
    const rows = []

    for (const id of new Set(channelIds)) {
      const channel = byId.get(id)

      if (!channel) return yield* new ConnectFailed({ message: "PostJr's bot cannot post in one of those channels. Choose from the list." })
      const row = yield* upsertChannel({ workspaceId, network: "discord", ...adapter.account(server, channel) })
      rows.push(row)
    }

    return rows.map(toChannel)
  })
