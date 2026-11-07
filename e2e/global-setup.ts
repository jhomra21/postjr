import { execFileSync } from "node:child_process"

export default function globalSetup() {
  execFileSync("bun", ["run", "--cwd", "../apps/web", "build"], { stdio: "inherit" })
}
