import { Conflict, type CreateGroupInput, type Group, Invalid, NotFound, type UpdateGroupInput } from "@postjr/domain/api"
import { X_COMMUNITY_PROBLEM, xCommunityIdOf } from "@postjr/domain/networks"
import { Effect } from "effect"
import { ulid } from "ulid"
import { all, batch, first, stmt } from "./db.ts"

interface GroupRow {
  readonly id: string
  readonly workspace_id: string
  readonly name: string
  readonly publish_target: number
  readonly position: number
  readonly starting_text: string | null
  readonly starting_variants_json: string
  readonly revision: number
  readonly created_at: number
  readonly updated_at: number
}

type StartingVariants = Group["startingVariants"]

/** Members of the workspace's groups in each group's order, leaving out channels that were disconnected since. */
const MEMBERS = `SELECT m.group_id, m.channel_id FROM channel_group_member m
  JOIN channel_group g ON g.id = m.group_id JOIN channel c ON c.id = m.channel_id
  WHERE g.workspace_id = ?1 AND c.status != 'disconnected'`

const toGroup = (row: GroupRow, channelIds: ReadonlyArray<string>): Group => ({
  id: row.id,
  name: row.name,
  publishTarget: row.publish_target === 1,
  position: row.position,
  channelIds,
  startingText: row.starting_text,
  // SAFETY: starting_variants_json holds what createGroup and updateGroup wrote with JSON.stringify of schema-checked variants. A member that left has no starting text.
  startingVariants: (JSON.parse(row.starting_variants_json) as StartingVariants).filter((v) => channelIds.includes(v.channelId)),
  revision: row.revision,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

const groupRow = (workspaceId: string, id: string) =>
  first<GroupRow>("SELECT * FROM channel_group WHERE workspace_id = ?1 AND id = ?2", workspaceId, id).pipe(
    Effect.filterOrFail((row): row is GroupRow => row !== null, () => new NotFound({ message: "Group not found." })),
  )

export const listGroups = (workspaceId: string) =>
  Effect.gen(function* () {
    const rows = yield* all<GroupRow>("SELECT * FROM channel_group WHERE workspace_id = ?1 ORDER BY position, created_at", workspaceId)
    const members = yield* all<{ group_id: string; channel_id: string }>(`${MEMBERS} ORDER BY m.position`, workspaceId)
    const byGroup = Map.groupBy(members, (m) => m.group_id)

    return rows.map((row) => toGroup(row, (byGroup.get(row.id) ?? []).map((m) => m.channel_id)))
  })

const getGroup = (workspaceId: string, id: string) =>
  Effect.gen(function* () {
    const row = yield* groupRow(workspaceId, id)
    const members = yield* all<{ channel_id: string }>(`${MEMBERS} AND m.group_id = ?2 ORDER BY m.position`, workspaceId, id)

    return toGroup(row, members.map((m) => m.channel_id))
  })

/** The ids, each once, after checking that every one is a connected channel of the workspace. */
const checkMembers = (workspaceId: string, channelIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const ids = [...new Set(channelIds)]

    if (ids.length === 0) return ids

    const found = yield* all<{ id: string }>(
      "SELECT id FROM channel WHERE workspace_id = ?1 AND status != 'disconnected' AND id IN (SELECT value FROM json_each(?2))",
      workspaceId, JSON.stringify(ids),
    )

    const known = new Set(found.map((r) => r.id))
    const missing = ids.filter((id) => !known.has(id))

    if (missing.length > 0) {
      return yield* new Invalid({
        message: "Some channels are not connected in this workspace.",
        problems: Object.fromEntries(missing.map((id) => [id, ["Not a connected channel of this workspace."]])),
      })
    }

    return ids
  })

/** Each member's own starting text, once per channel (the last wins); a channel outside the group is refused. */
const checkStarting = (members: ReadonlyArray<string>, variants: StartingVariants) =>
  Effect.gen(function* () {
    const outside = variants.filter((v) => !members.includes(v.channelId)).map((v) => v.channelId)

    if (outside.length > 0) {
      return yield* new Invalid({
        message: "Starting text can only be set for members of the group.",
        problems: Object.fromEntries(outside.map((id) => [id, ["Not a member of this group."]])),
      })
    }

    const badCommunity = variants.filter((v) => v.xCommunityId && xCommunityIdOf(v.xCommunityId) === null)

    if (badCommunity.length > 0) {
      return yield* new Invalid({
        message: "Not an X Community.",
        problems: Object.fromEntries(badCommunity.map((v) => [v.channelId, [X_COMMUNITY_PROBLEM]])),
      })
    }

    // Saved as the number, and an entry with nothing in it is dropped.
    return [...new Map(variants.map((v) => [v.channelId, { channelId: v.channelId, body: v.body, ...(v.xCommunityId && { xCommunityId: xCommunityIdOf(v.xCommunityId)! }) }])).values()]
      .filter((v) => v.body !== null || v.xCommunityId !== undefined)
  })

/** Replaces the members, fenced on the write token that only the winning write stored, so an edit that lost the race changes nothing. */
const memberStatements = (groupId: string, token: string, channelIds: ReadonlyArray<string>) => [
  stmt("DELETE FROM channel_group_member WHERE group_id = ?1 AND EXISTS (SELECT 1 FROM channel_group WHERE id = ?1 AND write_token = ?2)", groupId, token),
  ...channelIds.map((channelId, position) =>
    stmt(
      "INSERT INTO channel_group_member (group_id, channel_id, position) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM channel_group WHERE id = ?1 AND write_token = ?4)",
      groupId, channelId, position, token,
    ),
  ),
]

export const createGroup = (workspaceId: string, input: typeof CreateGroupInput.Type) =>
  Effect.gen(function* () {
    const channelIds = yield* checkMembers(workspaceId, input.channelIds ?? [])
    const position = input.position ?? (yield* first<{ n: number }>("SELECT COALESCE(MAX(position), -1) + 1 AS n FROM channel_group WHERE workspace_id = ?1", workspaceId))!.n
    const variants = yield* checkStarting(channelIds, input.startingVariants ?? [])
    const now = Date.now()

    const row: GroupRow = {
      id: ulid(), workspace_id: workspaceId, name: input.name, publish_target: input.publishTarget ? 1 : 0, position,
      starting_text: input.startingText ?? null, starting_variants_json: JSON.stringify(variants), revision: 1, created_at: now, updated_at: now,
    }

    const token = ulid()
    yield* batch([
      stmt(
        `INSERT INTO channel_group (id, workspace_id, name, publish_target, position, starting_text, starting_variants_json, revision, write_token, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?9, ?8, ?8)`,
        row.id, workspaceId, row.name, row.publish_target, position, row.starting_text, row.starting_variants_json, row.created_at, token,
      ),
      ...memberStatements(row.id, token, channelIds),
    ])

    return toGroup(row, channelIds)
  })

export const updateGroup = (workspaceId: string, id: string, input: typeof UpdateGroupInput.Type) =>
  Effect.gen(function* () {
    const row = yield* groupRow(workspaceId, id)
    const stale = new Conflict({ message: "The group was edited since you read it. Reload it and try again." })

    if (input.expectedRevision !== undefined && input.expectedRevision !== row.revision) return yield* stale
    const channelIds = input.channelIds === undefined ? undefined : yield* checkMembers(workspaceId, input.channelIds)
    const members = channelIds ?? (input.startingVariants ? (yield* getGroup(workspaceId, id)).channelIds : [])
    const variants = input.startingVariants === undefined ? undefined : yield* checkStarting(members, input.startingVariants)
    const token = ulid()

    const [changed] = yield* batch([
      stmt(
        `UPDATE channel_group SET name = COALESCE(?3, name), publish_target = COALESCE(?4, publish_target), position = COALESCE(?5, position),
           starting_text = CASE WHEN ?10 THEN ?11 ELSE starting_text END, starting_variants_json = COALESCE(?12, starting_variants_json),
           revision = ?6, write_token = ?9, updated_at = ?7 WHERE id = ?1 AND workspace_id = ?2 AND revision = ?8`,
        id, workspaceId, input.name ?? null, input.publishTarget === undefined ? null : input.publishTarget ? 1 : 0, input.position ?? null, row.revision + 1, Date.now(), row.revision, token,
        input.startingText === undefined ? 0 : 1, input.startingText ?? null, variants ? JSON.stringify(variants) : null,
      ),
      ...(channelIds ? memberStatements(id, token, channelIds) : []),
    ])

    if (changed === 0) return yield* stale

    return yield* getGroup(workspaceId, id)
  })

export const deleteGroup = (workspaceId: string, id: string) =>
  Effect.gen(function* () {
    yield* groupRow(workspaceId, id)
    yield* batch([
      stmt("DELETE FROM channel_group_member WHERE group_id = ?1", id),
      stmt("DELETE FROM channel_group WHERE id = ?1 AND workspace_id = ?2", id, workspaceId),
    ])
  })
