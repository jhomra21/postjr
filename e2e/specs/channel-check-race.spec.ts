/**
 * A health check judges the credentials it read. Its answer may arrive after
 * the owner changed the channel, and must not undo that.
 *
 * Failure modes guarded against:
 * - a check in flight while the owner disconnects sets the channel back to active, with its credentials gone: it reappears in the list and cannot publish
 * - a check that failed on the old credentials marks a channel the owner reconnected meanwhile as needing a reconnect again
 * - the check reports a state the channel is no longer in
 */
import { Channel } from "../../packages/domain/src/api.ts"
import { Schema } from "effect"
import { connectFake, expect, fakeFor, json, test, unique } from "../support.ts"

const listed = async (request: Parameters<typeof connectFake>[0]) => json(await request.get("/v1/channels"), Schema.Array(Channel))

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test("a health check that overlaps a disconnect leaves the channel disconnected", async ({ request }) => {
  const handle = unique("check-disconnect")
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, { healthDelayMs: 2500 })
  const checking = request.post(`/v1/channels/${channel.id}/check`)
  await pause(800)
  expect((await request.delete(`/v1/channels/${channel.id}`)).ok()).toBe(true)

  const checked = await checking
  expect(checked.status(), await checked.text()).toBe(200)
  expect((await json(checked, Channel)).status).toBe("disconnected")
  expect((await listed(request)).map((c) => c.id)).not.toContain(channel.id)
})

test("a health check that failed on the old credentials does not undo a reconnect", async ({ request }) => {
  const handle = unique("check-reconnect")
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, { publish: "unauthorized", healthDelayMs: 2500 })
  const checking = request.post(`/v1/channels/${channel.id}/check`)
  await pause(800)
  // The network answers well again, and the owner connects the account again while the check waits.
  await fakeFor(request, handle, {})
  const reconnected = await connectFake(request, handle)
  expect(reconnected).toMatchObject({ id: channel.id, status: "active" })

  const checked = await checking
  expect(checked.status(), await checked.text()).toBe(200)
  expect((await json(checked, Channel)).status).toBe("active")
  expect((await listed(request)).find((c) => c.id === channel.id)?.status).toBe("active")
})
