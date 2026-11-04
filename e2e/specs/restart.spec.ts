import { type APIRequestContext, expect, test } from "@playwright/test"
import { type ChildProcess, execFileSync, spawn } from "node:child_process"
import { rmSync } from "node:fs"
import { connectFake, createPost, fake, fakePosts, OWNER, publication, schedule, SIGNED_OUT, stackReady, startsLogged, tick, unique, untilState } from "../support.ts"

const PORT = 8791
const BASE = `http://localhost:${PORT}`

/** A second instance this test can kill and restart, keeping its D1 state. */
const start = async (keep: boolean) => {
  const before = keep ? startsLogged(".state-restart") : 0
  if (!keep) rmSync(`${import.meta.dirname}/../.state-restart`, { recursive: true, force: true })
  const child = spawn("./start-worker.sh", [".state-restart", String(PORT), ...(keep ? ["keep"] : [])], {
    cwd: `${import.meta.dirname}/..`,
    // Its own stage, so its local queue is not shared with the main e2e instance.
    // A long provider timeout, so the kill always lands while the request is open.
    env: { ...process.env, STAGE: "e2e-restart", FAKE_PROVIDER_TIMEOUT_MS: "60000" },
    detached: true,
    stdio: "ignore",
  })
  await stackReady(".state-restart", before + 1)
  return child
}
/** Every process under `pid`, deepest first. workerd runs in its own process group, so a group kill misses it. */
const tree = (pid: number): Array<number> => {
  const children = (() => {
    try {
      return execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8" }).split("\n").filter(Boolean).map(Number)
    } catch {
      return []
    }
  })()
  return [...children.flatMap(tree), pid]
}
/** Simulates a crash: SIGKILL for the instance and everything it started. */
const kill = (child: ChildProcess) => {
  for (const pid of tree(child.pid!)) {
    try {
      process.kill(pid, "SIGKILL")
    } catch {
      // Already gone.
    }
  }
}

test("an attempt cut off by a restart is reconciled, then published once", async ({ playwright, request }) => {
  test.setTimeout(420_000)
  let worker = await start(false)
  const api: APIRequestContext = await playwright.request.newContext({ baseURL: BASE, storageState: SIGNED_OUT })
  try {
    expect((await api.post("/api/auth/sign-up/email", { data: OWNER, headers: { origin: BASE } })).ok()).toBe(true)
    const handle = unique("restart")
    const channel = await connectFake(api, handle)
    const post = await createPost(api, "Survives a restart")
    const due = Date.now() + 2 * 60 * 60_000
    const { publications } = await schedule(api, post.id, [channel.id], due)
    const id = publications[0]!.id

    // The provider holds the request open; kill the Worker while it waits.
    await fake(request, "timeout-before")
    await tick(api, due)
    await expect.poll(async () => (await publication(api, id)).state).toBe("publishing")
    kill(worker)

    worker = await start(true)
    expect((await publication(api, id)).state).toBe("publishing")
    // After the publication's lease the sweep marks it unconfirmed and queues a
    // reconcile. The killed instance also left its channel lease behind, which
    // expires on the real clock, so the reconcile waits for it (up to about
    // two minutes) before finding no post and scheduling a retry.
    await tick(api, Date.now() + 16 * 60_000)
    const retry = await untilState(api, id, ["scheduled"], 200_000)
    // The cut-off attempt never recorded an outcome: the worker died mid-call.
    expect(retry.attempts.map((a) => a.outcome)).toEqual([null])
    await fake(request, "ok")
    await tick(api, retry.dueAt + 1000)
    await untilState(api, id, ["published"])
    expect(await fakePosts(request, handle)).toHaveLength(1)
  } finally {
    await fake(request, "ok")
    await api.dispose()
    kill(worker)
  }
})
