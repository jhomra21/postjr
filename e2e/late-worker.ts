import type { ChildProcess } from "node:child_process"
import { instance } from "./instance.ts"
import { expect, FAKE, OWNER, parallelIndex, passwordAccount, SIGNED_OUT, type APIRequestContext, type Playwright } from "./support.ts"

/**
 * Runs `body` against a Worker of its own on the fake network, with `env` on top of the suite's settings, so a test can set the
 * waits it is about (a provider timeout of 1 s instead of 6 s) without changing them for the others. `api` is a fresh owner's session on it;
 * the fake network's own calls (`fakeFor`, the posts and receipts it kept) go through the test's `request` as before.
 */
export const withWorker = async (name: string, playwright: Playwright, env: Record<string, string>, body: (api: APIRequestContext) => Promise<void>) => {
  const inst = instance(name, 0)
  let worker: ChildProcess | undefined
  const api = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })

  try {
    worker = await inst.start({ stage: `e2e-${name}-${parallelIndex()}`, env: { FAKE_PROVIDER_URL: FAKE(), ...env } })
    expect((await api.post("/api/auth/sign-up/email", { data: await passwordAccount(OWNER, inst.base), headers: { origin: inst.base } })).ok()).toBe(true)
    await body(api)
  } finally {
    if (worker) await inst.stop(worker)
    await api.dispose()
  }
}
