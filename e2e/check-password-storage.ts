import { Database } from "bun:sqlite"
import { readdirSync } from "node:fs"
import { join } from "node:path"
import { derivePasswordKey } from "../packages/domain/src/password.ts"

const [email, password, origin] = Bun.argv.slice(2)

if (!email || !password || !origin) throw new Error("Expected test email, password and origin")

const key = await derivePasswordKey(password, email, origin)
const state = join(import.meta.dirname, process.env.E2E_STATE_DIR ?? ".state")

const files = readdirSync(state, { recursive: true, withFileTypes: true })
  .filter((file) => file.isFile() && file.name.endsWith(".sqlite"))

let checked = 0

for (const file of files) {
  const db = new Database(join(file.parentPath, file.name), { readonly: true })

  try {
    if (!db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'account'").get()) continue

    const row = db.query<{ password: string }, [string]>(`SELECT account.password FROM account JOIN user ON user.id = account.userId
      WHERE user.email = ? AND account.providerId = 'credential'`).get(email)

    if (!row) continue

    if (!/^jp1\$[A-Za-z0-9_-]{43}$/.test(row.password) || row.password === password || row.password === key) {
      throw new Error("Stored credential is not a peppered jp1 hash")
    }

    checked++
  } finally {
    db.close()
  }
}

if (checked !== 1) throw new Error(`Expected one test account in D1, checked ${checked}`)

console.log("D1 stores a jp1 hash, not the raw password or derived key")
