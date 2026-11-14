import { Conflict, Invalid, NotFound } from "@postjr/domain/api"
import { CANNOT_DELETE, cannotDeleteMessage, type Network } from "@postjr/domain/networks"
import { InFlightStates, type PublicationState } from "@postjr/domain/publication"
import { Effect, Predicate, Result } from "effect"
import { ulid } from "ulid"
import { all, first, run, stmt } from "./db.ts"
import { env } from "./env.ts"
import { announce, announceRemoved } from "./events.ts"
import { IN_FLIGHT_SQL, LIVE_ON_NETWORK, MAX_BATCH, requestDeletions } from "./publications.ts"

/**
 * A publication keeps its post while the post is live on a network (deleting
 * it there is POST /v1/publications/:id/delete, or by hand and then
 * POST /v1/publications/:id/mark-deleted where the network cannot delete) or
 * on its way to one. A copy marked published by its link alone has no network
 * id PostJr could delete, so it does not hold the post.
 */
const KEEPS_POST = `(state IN (${IN_FLIGHT_SQL}) OR (${LIVE_ON_NETWORK} AND (deletion IS NULL OR deletion <> 'deleted')))`

const publishing = () => new Conflict({ message: "This post is publishing. Delete it once it has finished." })

/** The publications that keep these posts, with their networks. */
const keepers = (postIds: ReadonlyArray<string>) =>
  all<{ id: string; post_id: string; state: PublicationState; deletion: string | null; network: Network; handle: string; external_url: string | null }>(
    `SELECT id, post_id, state, deletion, external_url,
       (SELECT network FROM channel WHERE channel.id = channel_id) AS network, (SELECT handle FROM channel WHERE channel.id = channel_id) AS handle
     FROM publication WHERE post_id IN (SELECT value FROM json_each(?1)) AND ${KEEPS_POST}`,
    JSON.stringify(postIds),
  )

/**
 * Why a post cannot be deleted now, or undefined. `fromNetworks` deletes its
 * live copies first; a copy on a network that cannot delete (CANNOT_DELETE)
 * stays there and is reported for the owner to delete by hand. Without
 * `fromNetworks`, such a copy keeps the post until it is marked deleted.
 */
const refusal = (pubs: ReadonlyArray<{ readonly state: PublicationState; readonly network: Network }>, fromNetworks: boolean) => {
  if (pubs.some((p) => InFlightStates.has(p.state))) return publishing().message

  if (!fromNetworks) {
    const undeletable = pubs.find((p) => CANNOT_DELETE.has(p.network))

    if (undeletable) return cannotDeleteMessage(undeletable.network)

    if (pubs.length > 0) return "This post is still on a network. Delete it there first, then delete the post."
  }

  return undefined
}

/** What D1 throws when a batch deletes a post a publication still references. Any other failure is not that conflict. */
const isForeignKeyFailure = (e: Error) => e.message.includes("FOREIGN KEY constraint failed")

/**
 * Deletes the posts with their variants and their scheduled, failed,
 * cancelled and network-deleted publications, in one batch. If the publisher
 * claims a publication meanwhile, that row still references its post, so the
 * post's delete fails its foreign key and the whole batch rolls back.
 * `onlyRequested` skips posts whose "delete everywhere" was withdrawn by
 * scheduling or editing them again, checked inside the same batch.
 */
const removePosts = (workspaceId: string, postIds: ReadonlyArray<string>, onlyRequested = false) =>
  Effect.gen(function* () {
    const posts = `SELECT id FROM post WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_each(?2))${onlyRequested ? " AND delete_requested_at IS NOT NULL" : ""}`
    const list = JSON.stringify(postIds)
    yield* Effect.promise(() =>
      env.DB.batch([
        // A series cannot go on from a post that is gone.
        stmt(`UPDATE series SET state = 'stopped', stop_reason = 'The post was deleted.', updated_at = ?3 WHERE state = 'active' AND last_post_id IN (${posts})`, workspaceId, list, Date.now()),
        stmt(`DELETE FROM publish_attempt WHERE publication_id IN (SELECT id FROM publication WHERE post_id IN (${posts}) AND NOT ${KEEPS_POST})`, workspaceId, list),
        stmt(`DELETE FROM publication_part WHERE publication_id IN (SELECT id FROM publication WHERE post_id IN (${posts}) AND NOT ${KEEPS_POST})`, workspaceId, list),
        stmt(`DELETE FROM publication WHERE post_id IN (${posts}) AND NOT ${KEEPS_POST}`, workspaceId, list),
        stmt(`DELETE FROM post_variant WHERE post_id IN (${posts})`, workspaceId, list),
        stmt(`DELETE FROM review_comment WHERE post_id IN (${posts})`, workspaceId, list),
        stmt(`DELETE FROM review_link WHERE post_id IN (${posts})`, workspaceId, list),
        stmt(`DELETE FROM post WHERE id IN (${posts})`, workspaceId, list),
      ]),
    ).pipe(Effect.catchDefect((defect) => (defect instanceof Error && isForeignKeyFailure(defect) ? Effect.fail(publishing()) : Effect.die(defect))))
    yield* announceRemoved(workspaceId, postIds)
  })

/** Same predicate and error as posts.ts postRow, with the one column this module needs. */
const mustExist = (workspaceId: string, postId: string) =>
  first<{ id: string }>("SELECT id FROM post WHERE workspace_id = ?1 AND id = ?2", workspaceId, postId).pipe(
    Effect.filterOrFail(Predicate.isNotNull, () => new NotFound({ message: "Post not found." })),
  )

/** Deletes a post that nothing ties to a network; 409 otherwise. */
export const deletePost = (workspaceId: string, postId: string) =>
  Effect.gen(function* () {
    yield* mustExist(workspaceId, postId)
    const why = refusal(yield* keepers([postId]), false)

    if (why) return yield* new Conflict({ message: why })
    yield* removePosts(workspaceId, [postId])
  })

interface ManualCopy {
  readonly publicationId: string
  readonly network: Network
  readonly handle: string
  readonly url: string | null
}

type DeletePostResult =
  | { readonly postId: string; readonly status: "deleted" | "deleting"; readonly deletedFrom?: ReadonlyArray<Network>; readonly manual?: ReadonlyArray<ManualCopy> }
  | { readonly postId: string; readonly status: "refused"; readonly message: string }

/**
 * Deletes many posts. A post with nothing on a network goes at once. With
 * `fromNetworks`, a post still live somewhere has its scheduled copies
 * cancelled and its live ones deleted from the networks, and the publisher
 * deletes the post when the last one is gone (status "deleting"); without it,
 * such a post is refused. A copy on a network that cannot delete stays live
 * there: it is marked deleted in PostJr and returned in `manual` with its link,
 * so the owner can delete it by hand, and it never holds the post. A post
 * still publishing is always refused, so nothing is deleted from under the
 * publisher.
 */
export const deletePosts = (workspaceId: string, postIds: ReadonlyArray<string>, fromNetworks: boolean) =>
  Effect.gen(function* () {
    const ids = [...new Set(postIds)]

    if (ids.length === 0 || ids.length > MAX_BATCH) return yield* new Invalid({ message: `Name between 1 and ${MAX_BATCH} posts.` })
    const list = JSON.stringify(ids)
    const found = new Set((yield* all<{ id: string }>("SELECT id FROM post WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_each(?2))", workspaceId, list)).map((r) => r.id))
    const keeping = Map.groupBy(yield* keepers(ids), (p) => p.post_id)
    const refused = new Map<string, string>()
    const toNetworks: Array<string> = []
    const waiting: Array<string> = []
    const removable: Array<string> = []
    const undeletable: Array<string> = []

    const manual = new Map<string, Array<ManualCopy>>()
    const deletedFrom = new Map<string, Array<Network>>()

    for (const id of ids) {
      const copies = keeping.get(id) ?? []
      const why = refusal(copies, fromNetworks)

      if (!found.has(id)) refused.set(id, "Post not found.")
      else if (why) refused.set(id, why)
      else {
        const [byHand, pubs] = [copies.filter((p) => CANNOT_DELETE.has(p.network)), copies.filter((p) => !CANNOT_DELETE.has(p.network))]
        manual.set(id, byHand.map((p) => ({ publicationId: p.id, network: p.network, handle: p.handle, url: p.external_url })))
        deletedFrom.set(id, [...new Set(pubs.map((p) => p.network))])
        undeletable.push(...byHand.map((p) => p.id))

        if (pubs.length > 0) {
          toNetworks.push(...pubs.filter((p) => p.deletion !== "pending").map((p) => p.id))
          waiting.push(id)
        } else removable.push(id)
      }
    }

    if (undeletable.length > 0) {
      yield* run(
        "UPDATE publication SET deletion = 'deleted', error_code = NULL, error_message = NULL, updated_at = ?2 WHERE id IN (SELECT value FROM json_each(?1))",
        JSON.stringify(undeletable), Date.now(),
      )
      yield* announce(undeletable)
    }

    if (waiting.length > 0) {
      const now = Date.now()
      const waitingList = JSON.stringify(waiting)

      const [, cancelled] = yield* Effect.promise(() =>
        env.DB.batch<{ id: string }>([
          stmt("UPDATE post SET mutation_key = NULL, mutation_token = ?3, delete_requested_at = ?2 WHERE id IN (SELECT value FROM json_each(?1))", waitingList, now, ulid()),
          stmt("UPDATE publication SET state = 'cancelled', updated_at = ?2 WHERE post_id IN (SELECT value FROM json_each(?1)) AND state = 'scheduled' RETURNING id", waitingList, now),
        ]),
      )

      yield* announce((cancelled?.results ?? []).map((r) => r.id))
      yield* requestDeletions(workspaceId, toNetworks)

      // A deletion already pending may have finished before delete_requested_at
      // was set, when the publisher saw nothing to finish; such posts go now.
      const held = new Set((yield* all<{ post_id: string }>(
        `SELECT DISTINCT post_id FROM publication WHERE post_id IN (SELECT value FROM json_each(?1)) AND ${KEEPS_POST}`,
        waitingList,
      )).map((r) => r.post_id))

      removable.push(...waiting.filter((id) => !held.has(id)))
    }

    const deleted = new Set<string>()

    if (removable.length > 0) {
      // One batch for all; if a publication was claimed meanwhile it rolls back, so retry one by one.
      const together = yield* Effect.result(removePosts(workspaceId, removable))

      for (const id of removable) {
        if (Result.isSuccess(together) || Result.isSuccess(yield* Effect.result(removePosts(workspaceId, [id])))) deleted.add(id)
        else refused.set(id, publishing().message)
      }
    }

    const results = ids.map((postId): DeletePostResult => {
      const message = refused.get(postId)

      if (message !== undefined) return { postId, status: "refused", message }

      const [networks, byHand] = [deletedFrom.get(postId) ?? [], manual.get(postId) ?? []]

      return { postId, status: deleted.has(postId) ? "deleted" : "deleting", ...(networks.length > 0 && { deletedFrom: networks }), ...(byHand.length > 0 && { manual: byHand }) }
    })

    return { results }
  })

/**
 * Called by the publisher after a network deletion: deletes a post that was
 * asked to be deleted everywhere once none of its copies is left.
 */
export const finishRequestedDelete = (postId: string) =>
  Effect.gen(function* () {
    const post = yield* first<{ workspace_id: string; delete_requested_at: number | null }>("SELECT workspace_id, delete_requested_at FROM post WHERE id = ?1", postId)

    if (!post?.delete_requested_at) return

    if (yield* first(`SELECT 1 FROM publication WHERE post_id = ?1 AND ${KEEPS_POST} LIMIT 1`, postId)) return
    yield* Effect.ignore(removePosts(post.workspace_id, [postId], true))
  })
