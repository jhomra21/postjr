import { Conflict } from "@postjr/domain/api"
import { Effect } from "effect"
import { ulid } from "ulid"
import { all, batch, first, run, stmt } from "./db.ts"
import { billingOn } from "./billing.ts"
import { revokeGrantsIn } from "./channels.ts"
import { env } from "./env.ts"
import { cancelSubscription } from "./stripe.ts"

/**
 * Removes an account and everything its workspaces hold, in one atomic D1
 * batch: publications and their attempts, posts and variants, media rows,
 * channels with their encrypted credentials, API keys, OAuth states, the
 * recurring series, the billing subscription, the workspace (whose channel
 * groups and feeds cascade), and the Better Auth user, whose sessions,
 * accounts and passkeys cascade with it. A live Stripe subscription is
 * canceled first, and the deletion fails if Stripe does not confirm. Better Auth's own delete runs after this and finds nothing
 * left. Workspaces have a single owner today (shared teams are not built).
 *
 * Published posts stay on the networks: their credentials go with the
 * channels, so Settings offers deleting them first. While any of those
 * deletions is still queued the account stays, or its copies would stay live.
 *
 * R2 objects go after the batch commits. A failure there leaves unreachable
 * files, never rows that point at missing ones.
 */
export const deleteAccount = (userId: string) =>
  Effect.gen(function* () {
    const workspaces = (yield* all<{ workspace_id: string }>(
      "SELECT workspace_id FROM workspace_member WHERE user_id = ?1 AND role = 'owner'",
      userId,
    )).map((w) => w.workspace_id)

    const ids = JSON.stringify(workspaces)
    const inWorkspaces = "IN (SELECT value FROM json_each(?1))"

    if (yield* first(`SELECT 1 FROM publication WHERE workspace_id ${inWorkspaces} AND deletion = 'pending' LIMIT 1`, ids)) {
      return yield* new Conflict({ message: "Posts are still being deleted from the networks. Delete the account once they are gone." })
    }

    // A deletion that fails leaves the account as it was, so its mark goes too.
    const unmark = run(`UPDATE workspace SET deleting_since = NULL WHERE id ${inWorkspaces}`, ids).pipe(Effect.ignore)

    // Marked first: a Checkout that completes from here on is cancelled by the webhook, not recorded, so no subscription appears after the live ones below were read.
    if (billingOn()) yield* run(`UPDATE workspace SET deleting_since = ?2 WHERE id ${inWorkspaces}`, ids, Date.now())

    // Everything after the mark is one failure boundary: whatever goes wrong there, the account stays as it was, so its mark goes too.
    const removal = Effect.gen(function* () {
      // The account must never be gone while Stripe keeps charging: a refusal or an outage stops the deletion here.
      if (billingOn()) {
        const live = yield* all<{ stripe_subscription_id: string }>(
          `SELECT stripe_subscription_id FROM subscription WHERE workspace_id ${inWorkspaces} AND stripe_subscription_id IS NOT NULL AND status != 'canceled'`,
          ids,
        )

        yield* Effect.forEach(live, (row) => cancelSubscription(row.stripe_subscription_id), { discard: true })
      }

      // The credentials go with the rows below, so a network that can end the grant (YouTube) is asked to first.
      yield* revokeGrantsIn(workspaces)
      const assets = yield* all<{ id: string; r2_key: string }>(`SELECT id, r2_key FROM media_asset WHERE workspace_id ${inWorkspaces}`, ids)
      yield* batch([
        stmt(`DELETE FROM publish_attempt WHERE publication_id IN (SELECT id FROM publication WHERE workspace_id ${inWorkspaces})`, ids),
        stmt(`DELETE FROM publication_part WHERE publication_id IN (SELECT id FROM publication WHERE workspace_id ${inWorkspaces})`, ids),
        stmt(`DELETE FROM publication WHERE workspace_id ${inWorkspaces}`, ids),
        stmt(`DELETE FROM review_comment WHERE workspace_id ${inWorkspaces}`, ids),
        stmt(`DELETE FROM review_link WHERE workspace_id ${inWorkspaces}`, ids),
        stmt(`DELETE FROM post_variant WHERE post_id IN (SELECT id FROM post WHERE workspace_id ${inWorkspaces})`, ids),
        stmt(`DELETE FROM post WHERE workspace_id ${inWorkspaces}`, ids),
        stmt(`DELETE FROM support_request WHERE workspace_id ${inWorkspaces}`, ids),
        stmt(`DELETE FROM short_link WHERE workspace_id ${inWorkspaces}`, ids),
        stmt(`DELETE FROM image_generation WHERE workspace_id ${inWorkspaces}`, ids),
        stmt(`DELETE FROM media_asset WHERE workspace_id ${inWorkspaces}`, ids),
        stmt(`DELETE FROM series WHERE workspace_id ${inWorkspaces}`, ids),
        stmt(`DELETE FROM subscription WHERE workspace_id ${inWorkspaces}`, ids),
        stmt(`DELETE FROM oauth_state WHERE workspace_id ${inWorkspaces}`, ids),
        stmt(`DELETE FROM api_key WHERE workspace_id ${inWorkspaces}`, ids),
        stmt(`DELETE FROM channel WHERE workspace_id ${inWorkspaces}`, ids),
        stmt(`DELETE FROM workspace_member WHERE user_id = ?2 OR workspace_id ${inWorkspaces}`, ids, userId),
        stmt(`DELETE FROM workspace WHERE id ${inWorkspaces}`, ids),
        stmt(`DELETE FROM "user" WHERE id = ?1`, userId),
      ])

      return assets
    })

    const assets = yield* removal.pipe(Effect.onError(() => unmark))
    yield* removeFiles(workspaces, assets).pipe(
      Effect.catchCause((cause) => Effect.sync(() => console.error("deleting an account's media files failed", cause))),
    )
  })

/** The owner's first name (or email local part when the name is blank), cut to 100 characters, plus "'s workspace". Migration 0060 repeats it. */
const WORKSPACE_NAME_SQL = `substr(
  CASE WHEN trim(u.name) = '' THEN substr(u.email, 1, instr(u.email, '@') - 1) ELSE trim(u.name) END,
  1,
  MIN(100, instr((CASE WHEN trim(u.name) = '' THEN substr(u.email, 1, instr(u.email, '@') - 1) ELSE trim(u.name) END) || ' ', ' ') - 1)
) || char(39) || 's workspace'`

/**
 * Gives a user the private workspace every account has, unless they have one. Sign-up runs it right after Better Auth
 * writes the user, and a session without a membership runs it again, so a failed first attempt never leaves a signed-in
 * user with no workspace. One D1 batch, so it neither half-finishes nor makes a second workspace.
 */
export const ensureWorkspace = (userId: string) => {
  const workspaceId = ulid()

  return batch([
    stmt(`INSERT INTO workspace (id, name, created_at)
      SELECT ?1, ${WORKSPACE_NAME_SQL}, ?3
      FROM "user" u WHERE u.id = ?2
      AND NOT EXISTS (SELECT 1 FROM workspace_member WHERE user_id = ?2)`, workspaceId, userId, Date.now()),
    stmt("INSERT INTO workspace_member (workspace_id, user_id, role) SELECT ?1, ?2, 'owner' WHERE EXISTS (SELECT 1 FROM workspace WHERE id = ?1)", workspaceId, userId),
  ])
}

/** Password changes end every OAuth grant, including offline refresh tokens. */
export const revokeOAuthCredentials = (userId: string) =>
  batch([
    stmt(`DELETE FROM oauthConsent WHERE "userId" = ?1`, userId),
    stmt(`DELETE FROM oauthAccessToken WHERE "userId" = ?1`, userId),
    stmt(`DELETE FROM oauthRefreshToken WHERE "userId" = ?1`, userId),
  ]).pipe(Effect.asVoid)

/**
 * Every upload lives under originals/<workspace>/; images stored before
 * migration 0006 may also have renditions/<asset>/ copies.
 */
const removeFiles = (workspaces: ReadonlyArray<string>, assets: ReadonlyArray<{ id: string; r2_key: string }>) =>
  Effect.forEach(
    [...workspaces.map((w) => `originals/${w}/`), ...assets.map((a) => `renditions/${a.id}/`)],
    (prefix) => Effect.promise(() => removePrefix(prefix)),
    { concurrency: 4, discard: true },
  )

const removePrefix = async (prefix: string) => {
  let cursor: string | undefined

  do {
    const page = await env.MEDIA.list({ prefix, cursor })

    if (page.objects.length > 0) await env.MEDIA.delete(page.objects.map((o) => o.key))
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
}

/**
 * A password reset on an unverified account: whoever opened the link owns the
 * address, and whoever signed the account up may not. The password is already
 * replaced; this removes every other way back in (passkeys, API keys, and
 * sessions again, for sign-ins that finished during the reset) and marks the
 * address verified, in one batch.
 */
export const adoptAccount = (userId: string) =>
  batch([
    stmt(`DELETE FROM passkey WHERE "userId" = ?1`, userId),
    stmt(`DELETE FROM session WHERE "userId" = ?1`, userId),
    stmt(`DELETE FROM oauthConsent WHERE "userId" = ?1`, userId),
    stmt(`DELETE FROM oauthAccessToken WHERE "userId" = ?1`, userId),
    stmt(`DELETE FROM oauthRefreshToken WHERE "userId" = ?1`, userId),
    stmt(
      "UPDATE api_key SET revoked_at = ?2 WHERE revoked_at IS NULL AND workspace_id IN (SELECT workspace_id FROM workspace_member WHERE user_id = ?1 AND role = 'owner')",
      userId, Date.now(),
    ),
    stmt(`UPDATE "user" SET "emailVerified" = 1 WHERE id = ?1`, userId),
  ]).pipe(Effect.asVoid)
