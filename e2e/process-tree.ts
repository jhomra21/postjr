import { execFileSync } from "node:child_process"

const descendants = (pid: number): Array<number> => {
  try {
    const children = execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8" })
    const pids = children.split("\n").filter(Boolean).map(Number)
    return [...pids.flatMap(descendants), ...pids]
  } catch {
    return []
  }
}

export const killProcessTree = (pid: number, signal: "SIGTERM" | "SIGKILL" = "SIGKILL") => {
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" })
    } catch {
      // Already gone.
    }
    return
  }

  for (const child of descendants(pid)) {
    try {
      process.kill(child, signal)
    } catch {
      // Already gone.
    }
  }
  try {
    process.kill(pid, signal)
  } catch {
    // Already gone.
  }
}

export const stopProcessTree = async (pid: number) => {
  if (process.platform === "win32") {
    killProcessTree(pid)
    return
  }
  const pids = [...descendants(pid), pid]
  for (const child of pids) {
    try {
      process.kill(child, "SIGTERM")
    } catch {
      // Already gone.
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 1000))
  for (const child of pids) {
    try {
      process.kill(child, "SIGKILL")
    } catch {
      // Already gone.
    }
  }
}
