/**
 * A health check has three answers, and only a refused token needs the owner (docs/state-machines/accounts-billing.md, P-M4-1).
 *
 * Failure modes guarded against:
 * - one 503 from the provider (it is down for ten minutes) flips an active channel to needs_reconnect, and every post to it then fails
 * - a transient failure leaves no trace, so the owner cannot see why the last check did not pass
 * - a transient failure is stamped as a completed check, so the daily run does not look again for another day
 * - the recovered provider does not clear the recorded error
 * - a token the provider refuses (401) no longer needs a reconnect
 *
 * Receipt: results/channel-health/receipt.json holds the channel's status and last error after each step, and the publication's state.
 */
import { mkdir, writeFile } from "node:fs/promises"
import { Schema } from "effect"
import { Channel } from "../../packages/domain/src/api.ts"
import { DAY_MS } from "../../packages/domain/src/billing.ts"
import type { ReceiptEntry } from "../fake/meta.ts"
import { maintain } from "../oauth.ts"
import { connectFake, createPost, expect, fakeFor, json, later, schedule, test, tick, unique, untilState } from "../support.ts"

const channelOf = async (request: Parameters<typeof connectFake>[0], id: string) => (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.id === id)!

test("a provider that is down does not break a channel, and the daily run checks it again", async ({ request }) => {
  const handle = unique("health-down")
  const channel = await connectFake(request, handle)
  const receipt: Array<ReceiptEntry> = []

  const note = async (step: string, extra: ReceiptEntry = {}) => {
    const c = await channelOf(request, channel.id)
    receipt.push({ step, status: c.status, lastError: c.lastError, lastCheckedAt: c.lastCheckedAt, ...extra })

    return c
  }

  // The provider is down, not the token: a manual check keeps the channel active and says why it could not check.
  await fakeFor(request, handle, { health: "unavailable" })
  const checked = await json(await request.post(`/v1/channels/${channel.id}/check`), Channel)
  expect(checked.status, "a 503 is not a refused token").toBe("active")
  expect(checked.lastError).toContain("503")
  await note("manual check while the provider is down")

  // The post goes out: nothing marked the channel as needing the owner.
  const post = await createPost(request, `While the provider's account check is down ${handle}`)
  const due = later(60)
  const publicationId = (await schedule(request, post.id, [channel.id], due)).publications[0]!.id
  await tick(request, due)
  const published = await untilState(request, publicationId, ["published", "failed"])
  receipt.push({ step: "scheduled post", state: published.state, errorCode: published.errorCode })
  expect(published.state).toBe("published")

  // The daily run looks again while the provider is still down: still active, and not stamped as checked.
  const before = (await channelOf(request, channel.id)).lastCheckedAt
  const day = Date.now() + DAY_MS + 60_000
  await maintain(request, day)
  await expect.poll(async () => (await channelOf(request, channel.id)).lastError, { timeout: 20_000 }).toContain("503")
  const stillDown = await note("daily run while the provider is down")
  expect(stillDown.status).toBe("active")
  expect(stillDown.lastCheckedAt, "an unanswered check is not a check").toBe(before)

  // The provider is back: the next daily run clears the error.
  await fakeFor(request, handle, { health: "ok" })
  await maintain(request, day + 1000)
  await expect.poll(async () => (await channelOf(request, channel.id)).lastError, { timeout: 20_000 }).toBeNull()
  expect((await note("daily run after the provider recovers")).status).toBe("active")

  await mkdir("results/channel-health", { recursive: true })
  await writeFile("results/channel-health/receipt.json", JSON.stringify(receipt, null, 2))
})

test("a token the provider refuses still needs a reconnect", async ({ request }) => {
  const handle = unique("health-refused")
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, { publish: "unauthorized" })
  const checked = await json(await request.post(`/v1/channels/${channel.id}/check`), Channel)
  expect(checked.status).toBe("needs_reconnect")
  expect(checked.lastError).toContain("401")
})
