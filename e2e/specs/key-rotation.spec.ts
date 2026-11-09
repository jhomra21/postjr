/**
 * Rotating J_POST_MASTER_KEY on an instance of its own, restarted with each
 * key setting while keeping its D1 state.
 *
 * Failure modes guarded against:
 * - the master key does not matter (a new key still opens the old credentials), so the test proves nothing
 * - with the new key and the old one as J_POST_MASTER_KEY_PREVIOUS, a channel sealed with the old key cannot publish
 * - the daily run does not re-seal, so dropping the old key afterwards breaks the channel
 * - a re-seal writes something the current key cannot open, so the channel breaks after the daily run
 */
import { FAKE, type APIRequestContext, expect, test } from "../support.ts"
import { type ChildProcess, spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { Channel } from "../../packages/domain/src/api.ts"
import { MAINTENANCE_CRON } from "../../packages/domain/src/publication.ts"
import { killProcessTree } from "../process-tree.ts"
import { connectFake, createPost, fakePosts, json, OWNER, passwordAccount, schedule, SIGNED_OUT, stackReady, startsLogged, tick, unique, untilState } from "../support.ts"

const PORT = 8792
const BASE = `http://localhost:${PORT}`
const STATE = ".state-rotation"
const dir = `${import.meta.dirname}/../${STATE}`

/** Starts the instance with these keys, keeping its D1 state. */
const start = async (current: string, previous?: string) => {
  const before = startsLogged(STATE)
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${dir}/.master-key`, current)

  if (previous) writeFileSync(`${dir}/.previous-master-key`, previous)
  else rmSync(`${dir}/.previous-master-key`, { force: true })

  const child = spawn("bun", ["start-worker.ts", STATE, String(PORT), "keep"], {
    cwd: `${import.meta.dirname}/..`,
    // Its own stage, so its local queue is not shared with the main e2e instance.
    env: { ...process.env, STAGE: "e2e-rotation", FAKE_PROVIDER_URL: FAKE() },
    detached: true,
    windowsHide: true,
    stdio: "ignore",
  })

  await stackReady(STATE, before + 1)

  return child
}

const stop = (child: ChildProcess) => {
  if (child.pid) killProcessTree(child.pid)
}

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
  const [oldKey, newKey] = [randomBytes(32).toString("base64"), randomBytes(32).toString("base64")]
  rmSync(dir, { recursive: true, force: true })
  let worker = await start(oldKey)
  const api = await playwright.request.newContext({ baseURL: BASE, storageState: SIGNED_OUT })

  try {
    expect((await api.post("/api/auth/sign-up/email", { data: await passwordAccount(OWNER, BASE), headers: { origin: BASE } })).ok()).toBe(true)
    const handle = unique("rotate")
    const channel = await connectFake(api, handle)

    // The new key alone cannot open what the old key sealed.
    stop(worker)
    worker = await start(newKey)
    expect((await check(api, channel.id)).status()).toBe(500)

    // With the old key as the previous one, the channel works before anything is re-sealed.
    stop(worker)
    worker = await start(newKey, oldKey)
    const during = await check(api, channel.id)
    expect(during.ok(), await during.text()).toBe(true)
    expect((await json(during, Channel)).status).toBe("active")
    await publishes(api, channel.id, `During the rotation ${handle}`)
    expect((await api.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(MAINTENANCE_CRON)}&time=${Date.now()}`)).ok()).toBe(true)
    await expect.poll(() => existsSync(`${dir}/dev.log`) && readFileSync(`${dir}/dev.log`, "utf8").includes("Master key rotation: re-sealed 1, 0 left.")).toBe(true)

    // After the daily run, the old key can go.
    stop(worker)
    worker = await start(newKey)
    const after = await check(api, channel.id)
    expect(after.ok(), await after.text()).toBe(true)
    expect((await json(after, Channel)).status).toBe("active")
    await publishes(api, channel.id, `After the rotation ${handle}`)
    expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual([`During the rotation ${handle}`, `After the rotation ${handle}`])
  } finally {
    await api.dispose()
    stop(worker)
  }
})
