import { execFileSync } from "node:child_process"

/** Every process under `pid`, deepest first. workerd runs in its own process group, so a group kill misses it. */
const descendants = (pid: number): Array<number> => {
  try {
    const children = execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8" }).split("\n").filter(Boolean).map(Number)

    return [...children.flatMap(descendants), ...children]
  } catch {
    return []
  }
}

const signalAll = (pids: ReadonlyArray<number>, signal: NodeJS.Signals) => {
  for (const pid of pids) {
    try {
      process.kill(pid, signal)
    } catch {
      // Already gone.
    }
  }
}

/** Kills `pid` and everything it started, like a crash. */
export const killProcessTree = (pid: number) => {
  if (process.platform !== "win32") return signalAll([...descendants(pid), pid], "SIGKILL")

  try {
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" })
  } catch {
    // Already gone.
  }
}

/** Asks `pid` and everything it started to stop, then kills what is left. Windows has no SIGTERM, so it kills at once. */
export const stopProcessTree = async (pid: number) => {
  if (process.platform === "win32") return killProcessTree(pid)
  const pids = [...descendants(pid), pid]
  signalAll(pids, "SIGTERM")
  // One-shot grace period before SIGKILL, as the old shell launcher did.
  await new Promise((resolve) => setTimeout(resolve, 1000))
  signalAll(pids, "SIGKILL")
}
