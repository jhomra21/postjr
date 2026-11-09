/**
 * Rotating J_POST_MASTER_KEY on an instance of its own, restarted with each
 * key setting while keeping its D1 state.
 *
 * Failure modes guarded against:
 * - the master key does not matter (a new key still opens the old credentials), so the test proves nothing
 * - with the new key and the old one as J_POST_MASTER_KEY_PREVIOUS, a channel sealed with the old key cannot publish
 * - the daily run does not re-seal, so dropping the old key afterwards breaks the channel
 * - a value sealed with the old key after a run reported 0 left is not re-sealed by the next run, so dropping the old key breaks it
 * - a re-seal writes something the current key cannot open, so the channel breaks after the daily run
 */
import { FAKE, type APIRequestContext, expect, test } from "../support.ts"
import type { ChildProcess } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { Channel } from "../../packages/domain/src/api.ts"
import { MAINTENANCE_CRON } from "../../packages/domain/src/publication.ts"
import { instance } from "../instance.ts"
import { connectFake, createPost, fakePosts, json, OWNER, parallelIndex, passwordAccount, schedule, SIGNED_OUT, tick, unique, untilState } from "../support.ts"

const check = (api: APIRequestContext, channelId: string) => api.post(`/v1/channels/${channelId}/check`)

const publishes = async (api: APIRequestContext, channelId: string, text: string) => {
  const post = await createPost(api, text)
  const due = Date.now() + 60 * 60_000
  const id = (await schedule(api, post.id, [channelId], due)).publications[0]!.id
  await tick(api, due)
  await untilState(api, id, ["published"])
}

test("rotating the master key keeps every channel, and the old key can go after the daily run", async ({ playwright, request }) => {
  test.setTimeout(420_000)
  const inst = instance("rotation", 1)
  const dir = `${import.meta.dirname}/../${inst.state}`

  /** Starts the instance with these keys, keeping its D1 state. */
  const start = (current: string, previous?: string) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(`${dir}/.master-key`, current)

    if (previous) writeFileSync(`${dir}/.previous-master-key`, previous)
    else rmSync(`${dir}/.previous-master-key`, { force: true })

    // Its own stage, so its local queue is not shared with the main e2e instance.
    return inst.start({ stage: `e2e-rotation-${parallelIndex()}`, env: { FAKE_PROVIDER_URL: FAKE() }, keep: true })
  }

  const [oldKey, newKey] = [randomBytes(32).toString("base64"), randomBytes(32).toString("base64")]
  rmSync(dir, { recursive: true, force: true })
  const api = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })
  let worker: ChildProcess | undefined

  try {
    worker = await start(oldKey)
    expect((await api.post("/api/auth/sign-up/email", { data: await passwordAccount(OWNER, inst.base), headers: { origin: inst.base } })).ok()).toBe(true)
    const handle = unique("rotate")
    const channel = await connectFake(api, handle)

    // The new key alone cannot open what the old key sealed.
    await inst.stop(worker)
    worker = await start(newKey)
    expect((await check(api, channel.id)).status()).toBe(500)

    // With the old key as the previous one, the channel works before anything is re-sealed.
    await inst.stop(worker)
    worker = await start(newKey, oldKey)
    const during = await check(api, channel.id)
    expect(during.ok(), await during.text()).toBe(true)
    expect((await json(during, Channel)).status).toBe("active")
    await publishes(api, channel.id, `During the rotation ${handle}`)
    expect((await api.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(MAINTENANCE_CRON)}&time=${Date.now()}`)).ok()).toBe(true)
    const resealed = () => (existsSync(`${dir}/dev.log`) ? readFileSync(`${dir}/dev.log`, "utf8").split("Master key rotation: re-sealed 1, 0 left.").length - 1 : 0)
    await expect.poll(resealed).toBe(1)

    // A Worker still on the old key (a deploy rolling out) seals a value after that run reported 0 left; the next run catches it.
    // Starting with the keys swapped leaves the same row: one channel sealed with the old key.
    await inst.stop(worker)
    worker = await start(oldKey, newKey)
    const late = await connectFake(api, unique("late"))
    await inst.stop(worker)
    worker = await start(newKey, oldKey)
    expect((await api.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(MAINTENANCE_CRON)}&time=${Date.now()}`)).ok()).toBe(true)
    await expect.poll(resealed).toBe(2)

    // After the daily run, the old key can go.
    await inst.stop(worker)
    worker = await start(newKey)
    const lateChecked = await check(api, late.id)
    expect(lateChecked.ok(), await lateChecked.text()).toBe(true)
    const after = await check(api, channel.id)
    expect(after.ok(), await after.text()).toBe(true)
    expect((await json(after, Channel)).status).toBe("active")
    await publishes(api, channel.id, `After the rotation ${handle}`)
    expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual([`During the rotation ${handle}`, `After the rotation ${handle}`])
  } finally {
    if (worker) await inst.stop(worker)
    await api.dispose()
  }
})
