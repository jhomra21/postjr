import { Effect } from "effect"
import { env } from "./env.ts"

/**
 * D1 access. D1 has no interactive transactions: a single statement is atomic,
 * and `batch` runs several statements atomically. Database failures are
 * defects, not domain errors.
 */
export const stmt = (sql: string, ...params: ReadonlyArray<unknown>) => env.DB.prepare(sql).bind(...params)

export const all = <T>(sql: string, ...params: ReadonlyArray<unknown>) =>
  Effect.promise(() => stmt(sql, ...params).all<T>()).pipe(Effect.map((r) => r.results))

export const first = <T>(sql: string, ...params: ReadonlyArray<unknown>) =>
  Effect.promise(() => stmt(sql, ...params).first<T>())

/** Runs one statement and returns how many rows it changed. */
export const run = (sql: string, ...params: ReadonlyArray<unknown>) =>
  Effect.promise(() => stmt(sql, ...params).run()).pipe(Effect.map((r) => r.meta.changes))

/** Runs statements atomically and returns rows changed per statement. */
export const batch = (statements: ReadonlyArray<D1PreparedStatement>) =>
  Effect.promise(() => env.DB.batch([...statements])).pipe(Effect.map((rs) => rs.map((r) => r.meta.changes)))
