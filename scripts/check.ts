import { spawn } from "node:child_process"

const commands = ["typecheck", "lint", "migrations"]

const results = await Promise.all(commands.map((name) => new Promise<{ name: string; code: number; output: string }>((done) => {
  const child = spawn("bun", ["run", name], { stdio: ["ignore", "pipe", "pipe"], env: process.env })
  let output = ""
  child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString() })
  child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString() })
  child.on("close", (code) => done({ name, code: code ?? 1, output }))
})))

for (const result of results) {
  console.log(`\n=== ${result.name} (${result.code === 0 ? "passed" : `failed: ${result.code}`}) ===`)
  process.stdout.write(result.output)
}

process.exit(results.some((result) => result.code !== 0) ? 1 : 0)
