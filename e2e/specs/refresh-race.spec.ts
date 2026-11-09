/**
 * A refresh that started with the old credentials may finish after the owner
 * reconnected the channel. The reconnect's credentials are the newer intent.
 *
 * Failure modes guarded against:
 * - the late refresh overwrites the reconnect's credentials, so the channel carries the old account grant's tokens and the next refresh uses the wrong refresh token
 * - the late refresh answers an error or marks the channel, though the reconnect's credentials work
 * - the reconnect is lost: the channel stops being active or changes its id
 */
import { Channel } from "../../packages/domain/src/api.ts"
import { Schema } from "effect"
import { readFileSync } from "node:fs"
import { expect, FAKE, fakeFor, json, jsonLine, pause, Receipt, receiptsFile, test, unique } from "../support.ts"
import { connectVia } from "../oauth.ts"

const Sent = Schema.Struct({ ...Receipt.fields, grant: Schema.optional(Schema.String), refreshToken: Schema.optional(Schema.String) })

const refreshes = (handle: string) =>
  readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Sent)).filter((r) => r.handle === handle && r.grant === "refresh_token")

test("a refresh that finishes after a reconnect keeps the reconnect's credentials", async ({ request }) => {
  const handle = unique("x-refresh-race")
  // Each use refreshes, and the network holds the answer, so the owner reconnects while it is out.
  await fakeFor(request, handle, { tokenTtlS: 60, refreshDelayMs: 3000 })
  const channelId = await connectVia(request, "x", handle)
  const checking = request.post(`/v1/channels/${channelId}/check`)
  await expect.poll(() => refreshes(handle).length).toBe(1)
  expect(await connectVia(request, "x", handle)).toBe(channelId)
  const { refreshToken: reconnected } = await json(await request.get(`${FAKE()}/__x/refresh-token?handle=${handle}`), Schema.Struct({ refreshToken: Schema.String }))

  const checked = await checking
  expect(checked.status(), await checked.text()).toBe(200)
  expect((await json(checked, Channel)).status).toBe("active")
  await pause(200)

  // The next refresh must start from the reconnect's refresh token, not from the one the late answer carried.
  await fakeFor(request, handle, { tokenTtlS: 60 })
  const next = await request.post(`/v1/channels/${channelId}/check`)
  expect((await json(next, Channel)).status).toBe("active")
  expect(refreshes(handle).at(-1)).toMatchObject({ refreshToken: reconnected, status: 200 })
})
