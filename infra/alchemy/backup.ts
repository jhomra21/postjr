/**
 * Exports a stage's D1 database to a dated SQL file outside the repository.
 *
 *   bun run backup [stage] [directory]     defaults: prod, ~/j-post-backups
 *
 * Wrangler must be signed in to the Cloudflare account (`bunx wrangler login`
 * once), or CLOUDFLARE_API_TOKEN must hold a token with D1 edit access.
 * Alchemy names the database JPost-Db-<stage>-<suffix>; the script finds it
 * by that prefix, so it needs no Alchemy state.
 */
import { Schema } from "effect"
import { mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join, relative, resolve } from "node:path"

const root = resolve(import.meta.dirname, "../..")
const Catalog = Schema.Struct({ workspaces: Schema.Struct({ catalog: Schema.Record(Schema.String, Schema.String) }) })
const catalog = Schema.decodeUnknownSync(Catalog)(await Bun.file(join(root, "package.json")).json())
const wrangler = ["bunx", `wrangler@${catalog.workspaces.catalog.wrangler}`]
const [stage = "prod", directory = join(homedir(), "j-post-backups")] = Bun.argv.slice(2)

const out = resolve(directory)

if (!relative(root, out).startsWith("..")) throw new Error(`Write backups outside the repository, not ${out}.`)

const capture = (args: ReadonlyArray<string>) => {
  const run = Bun.spawnSync([...wrangler, ...args], { stdout: "pipe", stderr: "inherit" })

  if (run.exitCode !== 0) throw new Error(`wrangler ${args.join(" ")} failed.`)

  return run.stdout.toString()
}

// `wrangler d1 list` fails with "Authentication error" once the OAuth access token
// expires, while `whoami` refreshes it first; run it before the D1 calls.
capture(["whoami"])

const prefix = `JPost-Db-${stage}-`
const databases = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Schema.Struct({ name: Schema.String }))))(capture(["d1", "list", "--json"])).filter((d) => d.name.startsWith(prefix))

if (databases.length !== 1) throw new Error(`Expected one D1 database named ${prefix}…, found ${databases.length}.`)

const name = databases[0]!.name

mkdirSync(out, { recursive: true })

const file = join(out, `${name}-${new Date().toISOString().replaceAll(":", "-")}.sql`)
const exported = Bun.spawnSync([...wrangler, "d1", "export", name, "--remote", "--output", file], { stdout: "inherit", stderr: "inherit" })

if (exported.exitCode !== 0) throw new Error(`Exporting ${name} failed.`)

console.log(`Backed up ${name} to ${file}`)
