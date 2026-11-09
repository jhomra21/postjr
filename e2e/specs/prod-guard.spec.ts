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
import { existsSync, readFileSync } from "node:fs"
import { instance } from "../instance.ts"
import { expect, parallelIndex, startsLogged, test } from "../support.ts"

const NONE = { FAKE_PROVIDER_URL: "", FAKE_PROVIDER_TIMEOUT_MS: "", FAKE_CHANNEL_LEASE_MS: "" }

test("a prod deploy with a fake-network setting in the shell fails and names it", async () => {
  test.setTimeout(150_000)

  for (const [index, name] of ["FAKE_PROVIDER_URL", "FAKE_PROVIDER_TIMEOUT_MS", "FAKE_CHANNEL_LEASE_MS"].entries()) {
    const inst = instance(`prod-guard-leak-${index}`, 2 + index)
    const { child, log } = inst.spawnOnly({ stage: "prod", env: { ...NONE, [name]: "1234" } })

    try {
      // `alchemy dev` reports a failed run and waits for the next file change; a deploy exits with the same error.
      await expect.poll(() => (existsSync(log) ? readFileSync(log, "utf8") : ""), { message: `${name} on prod: no refusal`, timeout: 60_000 })
        .toContain(`Refusing to deploy prod with the fake network's settings: ${name}`)
      expect(startsLogged(inst.state)).toBe(0)
    } finally {
      await inst.stop(child)
    }
  }
})

test("prod without them, and another stage with them, are not stopped", async () => {
  test.setTimeout(240_000)

  const clean = instance("prod-guard-clean", 5)
  const cleanChild = await clean.start({ stage: "prod", env: NONE })

  try {
    expect(startsLogged(clean.state)).toBeGreaterThanOrEqual(1)
  } finally {
    await clean.stop(cleanChild)
  }

  const other = instance("prod-guard-other", 6)

  const otherChild = await other.start({
    stage: `e2e-prod-guard-${parallelIndex()}`,
    env: { FAKE_PROVIDER_URL: "http://127.0.0.1:4311", FAKE_PROVIDER_TIMEOUT_MS: "6000", FAKE_CHANNEL_LEASE_MS: "15000" },
  })

  try {
    expect(startsLogged(other.state)).toBeGreaterThanOrEqual(1)
  } finally {
    await other.stop(otherChild)
  }
})
