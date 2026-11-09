/**
 * The deploy refuses to put the fake network's settings on the prod stage
 * (infra/alchemy/alchemy.run.ts). Run through `alchemy dev` with the local
 * state store, like every e2e instance: it reads the stage and the settings
 * the same way a deploy does, and never reaches Cloudflare.
 *
 * Failure modes guarded against:
 * - FAKE_PROVIDER_URL, FAKE_PROVIDER_TIMEOUT_MS or FAKE_CHANNEL_LEASE_MS, set in a shell, reaches the prod Worker:
 *   the fake adapter is registered there, and a lease or timeout meant for tests changes how prod publishes
 * - the guard names no setting, so the owner cannot tell what to unset
 * - the guard also stops a prod stage with none of them set, or another stage that sets them (every e2e stage does)
 */
import { spawn } from "node:child_process"
import { existsSync, readFileSync, rmSync } from "node:fs"
import { killProcessTree } from "../process-tree.ts"
import { expect, stackReady, startsLogged, test } from "../support.ts"

const NONE = { FAKE_PROVIDER_URL: "", FAKE_PROVIDER_TIMEOUT_MS: "", FAKE_CHANNEL_LEASE_MS: "" }

/** `alchemy dev` for a stage with fake-network settings, in a state directory and on a port of its own, so the tests can run side by side. */
const startOnStage = (label: string, port: number, stage: string, fakeSettings: Record<string, string>) => {
  const state = `.state-prod-guard-${label}`
  rmSync(`${import.meta.dirname}/../${state}`, { recursive: true, force: true })

  const child = spawn("bun", ["start-worker.ts", state, String(port)], {
    cwd: `${import.meta.dirname}/..`,
    env: { ...process.env, STAGE: stage, ...fakeSettings },
    detached: true,
    windowsHide: true,
    stdio: "ignore",
  })

  return { child, state, log: `${import.meta.dirname}/../${state}/dev.log` }
}

test("a prod deploy with a fake-network setting in the shell fails and names it", async () => {
  test.setTimeout(150_000)

  for (const [index, name] of ["FAKE_PROVIDER_URL", "FAKE_PROVIDER_TIMEOUT_MS", "FAKE_CHANNEL_LEASE_MS"].entries()) {
    const { child, state, log } = startOnStage(`leak-${index}`, 8792 + index, "prod", { ...NONE, [name]: "1234" })

    try {
      // `alchemy dev` reports a failed run and waits for the next file change; a deploy exits with the same error.
      await expect.poll(() => (existsSync(log) ? readFileSync(log, "utf8") : ""), { message: `${name} on prod: no refusal`, timeout: 60_000 })
        .toContain(`Refusing to deploy prod with the fake network's settings: ${name}`)
      expect(startsLogged(state)).toBe(0)
    } finally {
      if (child.pid) killProcessTree(child.pid)
    }
  }
})

test("prod without them, and another stage with them, are not stopped", async () => {
  test.setTimeout(240_000)
  const clean = startOnStage("clean", 8795, "prod", NONE)

  try {
    await stackReady(clean.state, 1)
  } finally {
    if (clean.child.pid) killProcessTree(clean.child.pid)
  }

  const other = startOnStage("other", 8796, "e2e-prod-guard", { FAKE_PROVIDER_URL: "http://127.0.0.1:4311", FAKE_PROVIDER_TIMEOUT_MS: "6000", FAKE_CHANNEL_LEASE_MS: "15000" })

  try {
    await stackReady(other.state, 1)
  } finally {
    if (other.child.pid) killProcessTree(other.child.pid)
  }
})
