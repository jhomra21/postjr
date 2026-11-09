/**
 * Failure modes: writing another asset or checkout, mismatched R2 sizes, or a
 * changed emulator layout. Fail before writing unless one exact mapping exists.
 * Only the throwaway e2e state is eligible; never production or the dev checkout.
 */
import { Database } from "bun:sqlite"
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const [assetId, extension, mode] = Bun.argv.slice(2)

if (!assetId || !["jpg", "webp", "gif", "mp4", "mov"].includes(extension ?? "")) throw new Error("Expected fixture asset id and extension")

const local = join(import.meta.dirname, process.env.E2E_STATE_DIR ?? ".state", ".alchemy", "local")
const files = readdirSync(local, { recursive: true, withFileTypes: true })
const databases = files.filter((f) => f.isFile() && f.name.endsWith(".sqlite"))
let key: string | undefined

for (const f of databases.filter((f) => !f.parentPath.includes(`${join("local", "r2")}`))) {
  const db = new Database(join(f.parentPath, f.name), { readonly: true })

  try {
    if (!db.query("SELECT name FROM sqlite_master WHERE name = 'media_asset'").get()) continue
    const row = db.query<{ r2_key: string }, [string]>("SELECT r2_key FROM media_asset WHERE id = ?").get(assetId)

    if (row) key = row.r2_key
  } finally { db.close() }
}

if (!key) throw new Error("Fixture asset not found")

const mappings: Array<{ blob_id: string; size: number }> = []

for (const f of databases.filter((f) => f.parentPath.includes(`${join("local", "r2")}`))) {
  const db = new Database(join(f.parentPath, f.name), { readonly: true })

  try {
    if (!db.query("SELECT name FROM sqlite_master WHERE name = '_mf_objects'").get()) continue
    const row = db.query<{ blob_id: string; size: number }, [string]>("SELECT blob_id, size FROM _mf_objects WHERE key = ?").get(key)

    if (row) mappings.push(row)
  } finally { db.close() }
}

if (mappings.length !== 1) throw new Error("Expected one local R2 object")

const mapping = mappings[0]!
const blobs = files.filter((f) => f.isFile() && f.name === mapping.blob_id)

if (blobs.length !== 1) throw new Error("Expected one local R2 blob")

const bytes = readFileSync(join(import.meta.dirname, mode === "clean" ? "results/location" : "fixtures", `${mode === "clean" ? "stored" : "location"}.${extension}`))

if (bytes.length !== mapping.size) throw new Error("Fixture and stored size differ")

writeFileSync(join(blobs[0]!.parentPath, blobs[0]!.name), bytes)

console.log(mode === "clean" ? "Restored clean fixture" : "Restored GPS-bearing legacy original")
