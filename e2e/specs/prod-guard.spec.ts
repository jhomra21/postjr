/**
 * The fake network's settings are refused everywhere except local `alchemy dev`
 * on a non-prod stage (infra/alchemy/alchemy.run.ts). Every e2e instance is a
 * local `alchemy dev` with the local state store: it reads the stage and the
 * settings the same way a deploy does, and never reaches Cloudflare. The deploy
 * case runs `alchemy plan` (a deploy that stops before apply) with no Cloudflare
 * credentials, no profile, the local state store and no telemetry, so the guard
 * is the only thing between it and an account.
 *
 * Failure modes guarded against:
 * - FAKE_PROVIDER_URL, FAKE_PROVIDER_TIMEOUT_MS or FAKE_CHANNEL_LEASE_MS, set in a shell, reach a deployed Worker on any stage:
 *   the fake adapter is registered there, and a lease or timeout meant for tests changes how it publishes
 * - a deploy or plan on a non-prod stage is let through, so a leftover export reaches that stage's real provider calls
 * - a `dev` run on the prod stage with a setting starts, so local dev publishes prod's state with the fake routing
 * - the guard names no setting, so the owner cannot tell what to unset
 * - the guard stops a clean prod run, or a non-prod `dev` run with the settings (every e2e stage sets them)
 * - the plan reaches a Cloudflare call before the guard: it would fail for lack of credentials and the guard's message would not appear, so the spec asserts that message
 */
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { instance } from "../instance.ts"
import { expect, parallelIndex, startsLogged, test, workerTag } from "../support.ts"

const NONE = { FAKE_PROVIDER_URL: "", FAKE_PROVIDER_TIMEOUT_MS: "", FAKE_CHANNEL_LEASE_MS: "", FAKE_METER: "" }
const SETTINGS = { FAKE_PROVIDER_URL: "http://127.0.0.1:4311", FAKE_PROVIDER_TIMEOUT_MS: "6000", FAKE_CHANNEL_LEASE_MS: "15000" }
const REFUSED = (stage: string) => `Refusing stage ${stage} with the fake network's settings: FAKE_PROVIDER_URL, FAKE_PROVIDER_TIMEOUT_MS, FAKE_CHANNEL_LEASE_MS`

const e2eDir = join(import.meta.dirname, "..")
const CLI = join(e2eDir, "../infra/alchemy/node_modules/alchemy/bin/cli.js")
const STACK = join(e2eDir, "../infra/alchemy/alchemy.run.ts")

/** Not inherited from the shell: an account's credentials or Alchemy settings, and a leftover fake setting, which is the leak itself. */
const NOT_INHERITED = /^(CLOUDFLARE|ALCHEMY|WRANGLER|FAKE_)/

/**
 * Runs `alchemy plan` for the stack and resolves with its exit code and output.
 * HOME is the run's own directory, so no profile is found, and the local state
 * store is forced, so nothing can reach an account.
 */
const planStack = async (stage: string, env: Record<string, string>) => {
  const dir = join(e2eDir, `.state-prod-guard-plan-${workerTag(parallelIndex())}`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })

  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !NOT_INHERITED.test(name)))

  const child = spawn("bun", [CLI, "plan", "--no-input", "--stage", stage, STACK], {
    cwd: dir,
    env: { ...inherited, ...env, HOME: dir, USERPROFILE: dir, ALCHEMY_STATE: "", DO_NOT_TRACK: "1", NO_COLOR: "1" },
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  })

  let output = ""
  child.stdout?.on("data", (chunk: Buffer) => {
    output += chunk
  })
  child.stderr?.on("data", (chunk: Buffer) => {
    output += chunk
  })

  const code = await new Promise<number | null>((done) => child.once("close", done))
  writeFileSync(join(dir, "plan.log"), output)

  return { code, output }
}

test("a dev run on prod with a fake-network setting in the shell fails and names it", async () => {
  test.setTimeout(150_000)

  for (const [index, name] of ["FAKE_PROVIDER_URL", "FAKE_PROVIDER_TIMEOUT_MS", "FAKE_CHANNEL_LEASE_MS", "FAKE_METER"].entries()) {
    const inst = instance(`prod-guard-leak-${index}`, 2 + index)
    const { child, log } = inst.spawnOnly({ stage: "prod", env: { ...NONE, [name]: "1234" } })

    try {
      // `alchemy dev` reports a failed run and waits for the next file change; a deploy exits with the same error.
      await expect.poll(() => (existsSync(log) ? readFileSync(log, "utf8") : ""), { message: `${name} on prod: no refusal`, timeout: 60_000 })
        .toContain(`Refusing stage prod with the fake network's settings: ${name}`)
      expect(startsLogged(inst.state)).toBe(0)
    } finally {
      await inst.stop(child)
    }
  }
})

test("a deploy or plan with the fake-network settings is refused on prod and on another stage, before any cloud call", async () => {
  test.setTimeout(240_000)

  for (const stage of ["prod", `e2e-prod-guard-plan-${parallelIndex()}`]) {
    const { code, output } = await planStack(stage, SETTINGS)

    expect(code, output).not.toBe(0)
    expect(output).toContain(REFUSED(stage))
    expect(output).not.toMatch(/api\.cloudflare\.com/)
  }
})

test("prod without them, and another stage with them under dev, are not stopped", async () => {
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
