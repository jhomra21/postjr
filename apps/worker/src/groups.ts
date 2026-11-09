import { Conflict, type CreateGroupInput, type Group, Invalid, NotFound, type UpdateGroupInput } from "@j-post/domain/api"
import { Effect } from "effect"
import { ulid } from "ulid"
import { all, batch, first, stmt } from "./db.ts"

interface GroupRow {
  readonly id: string
  readonly workspace_id: string
  readonly name: string
  readonly publish_target: number
  readonly position: number
  readonly revision: number
  readonly created_at: number
  readonly updated_at: number
}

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
    const byGroup = new Map<string, Array<string>>()

    for (const m of members) byGroup.set(m.group_id, [...(byGroup.get(m.group_id) ?? []), m.channel_id])

    return rows.map((row) => toGroup(row, byGroup.get(row.id) ?? []))
  })

export const getGroup = (workspaceId: string, id: string) =>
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
    const id = ulid()
    const now = Date.now()
    const token = ulid()
    yield* batch([
      stmt(
        "INSERT INTO channel_group (id, workspace_id, name, publish_target, position, revision, write_token, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, 1, ?7, ?6, ?6)",
        id, workspaceId, input.name, input.publishTarget ? 1 : 0, position, now, token,
      ),
      ...memberStatements(id, token, channelIds),
    ])

    return toGroup({ id, workspace_id: workspaceId, name: input.name, publish_target: input.publishTarget ? 1 : 0, position, revision: 1, created_at: now, updated_at: now }, channelIds)
  })

export const updateGroup = (workspaceId: string, id: string, input: typeof UpdateGroupInput.Type) =>
  Effect.gen(function* () {
    const row = yield* groupRow(workspaceId, id)
    const stale = new Conflict({ message: "The group was edited since you read it. Reload it and try again." })

    if (input.expectedRevision !== undefined && input.expectedRevision !== row.revision) return yield* stale
    const channelIds = input.channelIds === undefined ? undefined : yield* checkMembers(workspaceId, input.channelIds)
    const token = ulid()

    const [changed] = yield* batch([
      stmt(
        `UPDATE channel_group SET name = COALESCE(?3, name), publish_target = COALESCE(?4, publish_target), position = COALESCE(?5, position),
           revision = ?6, write_token = ?9, updated_at = ?7 WHERE id = ?1 AND workspace_id = ?2 AND revision = ?8`,
        id, workspaceId, input.name ?? null, input.publishTarget === undefined ? null : input.publishTarget ? 1 : 0, input.position ?? null, row.revision + 1, Date.now(), row.revision, token,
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
