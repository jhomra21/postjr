const DAY = 24 * 60 * 60 * 1000

/** A replayed refresh token signs its agent out only while its revoked row exists; after that the replay is just refused. */
const REVOKED_KEEP_MS = 7 * DAY

/** Rows one DELETE takes: D1 refuses a statement that changes too many. */
const CHUNK = 1_000

/** Most rows one run deletes from each token table, so a backlog cannot use up the Free plan's 100,000 row writes a day. The next run takes the rest. */
export const TOKEN_CLEANUP_LIMIT = 15_000

export interface TokenCleanup {
  readonly table: "oauthAccessToken" | "oauthRefreshToken"
  /** True for a row `t` that may go; ?1 and on are the cutoffs. */
  readonly dead: string
  readonly cutoffs: ReadonlyArray<string>
}

/**
 * What the daily run may delete, access tokens first. Better Auth writes every date with toISOString, so they compare as text.
 * A refresh token waits until no access token names it: deleting it would cascade to that access token, live or not.
 */
export const tokenCleanups = (now: number): ReadonlyArray<TokenCleanup> => [
  { table: "oauthAccessToken", dead: "t.expiresAt < ?1", cutoffs: [new Date(now - DAY).toISOString()] },
  {
    table: "oauthRefreshToken",
    dead: "(t.expiresAt < ?1 OR t.revoked < ?2) AND NOT EXISTS (SELECT 1 FROM oauthAccessToken a WHERE a.refreshId = t.id)",
    cutoffs: [new Date(now).toISOString(), new Date(now - REVOKED_KEEP_MS).toISOString()],
  },
]

/**
 * The dead rows, oldest first, in one pass over the table: one result row per chunk, a JSON list of [id, id of its grant's newest
 * token]. The newest is never listed, since Settings reads a connected agent's last use from it. SQLite builds the lists because
 * parsing 15,000 ids would take much of a Free invocation's 10 ms of CPU.
 */
export const deadTokensSql = ({ table, dead }: TokenCleanup) =>
  `SELECT json_group_array(json_array(id, newest)) AS pairs, COUNT(*) AS n FROM (
     SELECT t.id, t.newest, ROW_NUMBER() OVER (ORDER BY t.createdAt) - 1 AS place FROM (
       SELECT id, createdAt, expiresAt, revoked, FIRST_VALUE(id) OVER (PARTITION BY clientId, userId, referenceId ORDER BY createdAt DESC, id) AS newest FROM ${table}) t
     WHERE t.id <> t.newest AND ${dead})
   WHERE place < ${TOKEN_CLEANUP_LIMIT} GROUP BY place / ${CHUNK}`

/** Deletes one chunk, given after the cutoffs. A row whose grant lost its newest token since the list was read stays: it may be the newest now. */
export const deleteTokensSql = ({ table, dead, cutoffs }: TokenCleanup) =>
  `DELETE FROM ${table} AS t WHERE ${dead} AND t.id IN (
     SELECT json_extract(value, '$[0]') FROM json_each(?${cutoffs.length + 1})
     WHERE EXISTS (SELECT 1 FROM ${table} n WHERE n.id = json_extract(value, '$[1]')))`
