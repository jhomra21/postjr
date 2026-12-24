// The part of D1 the publisher uses, over bun:sqlite with every real migration applied.
import { Database, type SQLQueryBindings } from "bun:sqlite"
import { readdirSync, readFileSync } from "node:fs"

const migrations = new URL("../../apps/worker/migrations/", import.meta.url)

const migrated = () => {
  const db = new Database(":memory:")
  db.run("PRAGMA foreign_keys = ON")

  // One transaction per file, as D1 applies them: the table rebuilds rely on PRAGMA defer_foreign_keys.
  for (const file of readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
    db.transaction(() => db.run(readFileSync(new URL(file, migrations), "utf8")))()
  }

  const image = db.serialize()
  db.close()

  return image
}

let image: Buffer | undefined

export const d1 = () => {
  image ??= migrated()
  const db = Database.deserialize(image)
  db.run("PRAGMA foreign_keys = ON")
  const totalChanges = db.query<{ n: number }, []>("SELECT total_changes() AS n")
  const changes = db.query<{ n: number }, []>("SELECT changes() AS n")

  const prepare = (sql: string, params: ReadonlyArray<SQLQueryBindings> = []) => {
    const execute = <T>() => {
      const before = totalChanges.get()!.n
      // all() also steps writes to completion, and returns the RETURNING rows.
      const results = db.query<T, SQLQueryBindings[]>(sql).all(...params)

      return { success: true, results, meta: { changes: totalChanges.get()!.n === before ? 0 : changes.get()!.n } }
    }

    return {
      execute,
      bind: (...values: ReadonlyArray<SQLQueryBindings | undefined>) => {
        const bound = values.map((value) => {
          if (value === undefined) throw new Error(`D1_TYPE_ERROR: an undefined parameter in ${sql}`)

          return value
        })

        return prepare(sql, bound)
      },
      all: async <T>() => execute<T>(),
      run: async () => execute(),
      first: async <T>() => execute<T>().results[0] ?? null,
    }
  }

  return {
    prepare: (sql: string) => prepare(sql),
    // Atomic, as D1's batch is: an error rolls every statement back.
    batch: async (statements: ReadonlyArray<ReturnType<typeof prepare>>) => db.transaction(() => statements.map((statement) => statement.execute()))(),
    query: <T>(sql: string) => db.query<T, []>(sql).all(),
    run: (sql: string, ...params: SQLQueryBindings[]) => void db.query(sql).run(...params),
  }
}
