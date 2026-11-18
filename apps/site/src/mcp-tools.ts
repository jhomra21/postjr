/* oxlint-disable anti-slop/require-safety-comment-for-type-assertion -- the regex alternation names exactly the three Effect values, and the group exists in every match */
import { readFileSync } from "node:fs"

/** What a tool does to your data, from the helper (reads, adds, changes) that declares its annotations in apps/worker/src/mcp.ts. */
export type Effect = "reads" | "adds" | "changes"

export interface McpTool {
  readonly name: string
  readonly title: string
  readonly effect: Effect
}

const SOURCE = new URL("../../worker/src/mcp.ts", import.meta.url)

/**
 * The tools the MCP server lists, read from the table in apps/worker/src/mcp.ts. The worker cannot be imported here (it builds a
 * client and reads the environment on load), so the build reads the declarations as text; it fails when there are none, or when
 * a tool name has no annotations, so a change to the table's layout shows up as a failed build and not as a stale list.
 */
export const mcpTools = (): ReadonlyArray<McpTool> => {
  const source = readFileSync(SOURCE, "utf8")
  const found = [...source.matchAll(/name: "([a-z_]+)",\s+annotations: (reads|adds|changes)\("([^"]+)"/g)].map((m) => ({ name: m[1]!, effect: m[2] as Effect, title: m[3]! }))
  const declared = [...source.matchAll(/\bannotations: (?:reads|adds|changes)\(/g)].length

  if (found.length === 0 || found.length !== declared) throw new Error(`mcp-tools.ts found ${found.length} of ${declared} tools in apps/worker/src/mcp.ts`)

  return found
}

const EFFECT_WORDS: Record<Effect, string> = { reads: "Reads only", adds: "Adds or records something", changes: "Can change, delete or publish" }

export const effectWords = (effect: Effect) => EFFECT_WORDS[effect]

/** Whether the server lists a tool; a page that names one fails the build when the tool is renamed. */
export const requireTools = (...names: ReadonlyArray<string>) => {
  const have = new Set(mcpTools().map((t) => t.name))

  for (const name of names) if (!have.has(name)) throw new Error(`apps/worker/src/mcp.ts has no tool named ${name}`)
}
