import { spawn, type ChildProcess } from "node:child_process"
import { rmSync } from "node:fs"
import { killProcessTree } from "./process-tree.ts"
import { parallelIndex, PORT_SHIFT, stackReady, startsLogged, workerTag } from "./support.ts"

const e2eDir = import.meta.dirname

/**
 * A J-Post instance beside the worker's own, for tests that kill, restart or
 * re-key it. Port and state dir follow the worker index and E2E_PORT_SHIFT so
 * two workers, or two checkouts, never share one. `stage` is passed through
 * untouched: prod-guard needs the literal "prod" (alchemy.run.ts:40 tests
 * equality).
 */
export interface Instance {
  readonly port: number
  readonly base: string
  /** `.state-<label>-<workerTag>`, relative to e2e/ as start-worker.ts expects. */
  readonly state: string
  /** Spawns start-worker.ts and waits for one more `Done:` than before. On a timeout the child is stopped and the error rethrown. */
  readonly start: (o: { stage: string; env?: Record<string, string>; keep?: boolean }) => Promise<ChildProcess>
  /** SIGKILL for the instance and everything it started, at once: a simulated crash. */
  readonly stop: (child: ChildProcess) => Promise<void>
  /** Starts without waiting for readiness: for a start that must fail (prod-guard). `log` is the dev.log path. */
  readonly spawnOnly: (o: { stage: string; env?: Record<string, string> }) => { child: ChildProcess; log: string }
}

const MAX_WORKERS = 9

export const instance = (label: string, slot: number): Instance => {
  const index = parallelIndex()

  // Checked on the worker's own index, so --workers cannot get past it the way E2E_WORKERS alone could.
  if (index >= MAX_WORKERS) {
    throw new Error(`more than ${MAX_WORKERS} workers would overlap auxiliary instance ports (8900 + SHIFT + index * 10 + slot, see support.ts)`)
  }

  const port = 8900 + PORT_SHIFT + index * 10 + slot
  const state = `.state-${label}-${workerTag(index)}`

  const spawnChild = (stage: string, env: Record<string, string> | undefined, keep: boolean) => {
    if (!keep) rmSync(`${e2eDir}/${state}`, { recursive: true, force: true })

    return spawn("bun", ["start-worker.ts", state, String(port), ...(keep ? ["keep"] : [])], {
      cwd: e2eDir,
      env: { ...process.env, STAGE: stage, ...env },
      detached: true,
      windowsHide: true,
      stdio: "ignore",
    })
  }

  const stop = async (child: ChildProcess) => {
    if (child.pid) killProcessTree(child.pid)
  }

  return {
    port,
    base: `http://localhost:${port}`,
    state,
    stop,
    spawnOnly: ({ stage, env }) => ({ child: spawnChild(stage, env, false), log: `${e2eDir}/${state}/dev.log` }),
    start: async ({ stage, env, keep = false }) => {
      const before = keep ? startsLogged(state) : 0
      const child = spawnChild(stage, env, keep)

      try {
        await stackReady(state, before + 1)
      } catch (error) {
        await stop(child)
        throw error
      }

      return child
    },
  }
}
