import { execFileSync } from "node:child_process"

export default function globalSetup() {
  execFileSync("bun", ["run", "--cwd", "../apps/web", "build"], { stdio: "inherit" })
  // The site specs read apps/site/dist, which the Site Worker also serves.
  execFileSync("bun", ["run", "--cwd", "../apps/site", "build"], { stdio: "inherit" })
}
