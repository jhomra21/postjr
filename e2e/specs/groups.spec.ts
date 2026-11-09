/**
 * Channel groups: named sets of a workspace's channels, kept on the server so
 * the web app, the CLI and the MCP tools see the same ones.
 *
 * Failure modes guarded against:
 * - a group takes a channel of another workspace, or lists one
 * - another workspace can read, edit or delete a group that is not its own
 * - a stale edit (wrong expectedRevision) overwrites a newer one
 * - replacing the members loses their order, or an edit without channelIds drops them
 * - a disconnected channel stays in its groups
 * - deleting a group leaves memberships behind, or deletes twice
 * - two edits that read the same revision both replace the members: the loser's members must never land, even though it answers 409
 * - a create leaves a group with only some of its members
 */
import { expect, test, type APIRequestContext } from "../support.ts"
import { connectFake, OWNER, passwordAccount, SIGNED_OUT, unique } from "../support.ts"

interface GroupView {
  readonly id: string
  readonly name: string
  readonly publishTarget: boolean
  readonly position: number
  readonly channelIds: ReadonlyArray<string>
  readonly revision: number
}

const groups = async (request: APIRequestContext) => (await (await request.get("/v1/groups")).json()) as Array<GroupView>

test("a group is created, renamed, re-membered and deleted within its own workspace", async ({ request, playwright, baseURL }) => {
  const [a, b] = await Promise.all([connectFake(request, unique("group-a")), connectFake(request, unique("group-b"))])
  const name = unique("Personal")
  const created = await request.post("/v1/groups", { data: { name, publishTarget: true, channelIds: [a.id, b.id] } })
  expect(created.ok(), await created.text()).toBe(true)
  const group = (await created.json()) as GroupView
  expect(group).toMatchObject({ name, publishTarget: true, channelIds: [a.id, b.id], revision: 1 })
  expect((await groups(request)).find((g) => g.id === group.id)).toEqual(group)
  await test.info().attach("group-created.json", { body: JSON.stringify(group, null, 2), contentType: "application/json" })

  // Rename with the revision read; the same revision a second time is stale.
  const renamed = await request.patch(`/v1/groups/${group.id}`, { data: { name: `${name} renamed`, expectedRevision: 1 } })
  expect(renamed.ok(), await renamed.text()).toBe(true)
  expect(await renamed.json()).toMatchObject({ name: `${name} renamed`, channelIds: [a.id, b.id], revision: 2 })
  const stale = await request.patch(`/v1/groups/${group.id}`, { data: { name: "Too late", expectedRevision: 1 } })
  expect(stale.status()).toBe(409)
  expect(((await stale.json()) as { message: string }).message).toContain("edited since")

  // Members are replaced in the order given; the flag and the order survive an edit that does not name them.
  const reordered = await request.patch(`/v1/groups/${group.id}`, { data: { channelIds: [b.id, a.id] } })
  expect(await reordered.json()).toMatchObject({ channelIds: [b.id, a.id], publishTarget: true, revision: 3 })
  const flagged = await request.patch(`/v1/groups/${group.id}`, { data: { publishTarget: false } })
  expect(await flagged.json()).toMatchObject({ channelIds: [b.id, a.id], publishTarget: false, revision: 4 })

  // Another workspace's channel is refused by id, and that workspace sees and touches nothing.
  const other = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL!, "cf-connecting-ip": "192.0.2.81" } })

  try {
    expect((await other.post("/api/auth/sign-up/email", { data: await passwordAccount({ ...OWNER, email: `${unique("group-tenant")}@example.com` }, baseURL!) })).status()).toBe(200)
    const foreign = await connectFake(other, unique("group-foreign"))
    const refused = await request.patch(`/v1/groups/${group.id}`, { data: { channelIds: [a.id, foreign.id] } })
    expect(refused.status()).toBe(422)
    expect(await refused.json()).toMatchObject({ _tag: "Invalid", problems: { [foreign.id]: [expect.stringContaining("this workspace")] } })
    expect(((await (await request.get("/v1/groups")).json()) as Array<GroupView>).find((g) => g.id === group.id)?.channelIds).toEqual([b.id, a.id])
    const refusedCreate = await other.post("/v1/groups", { data: { name: "Theirs", channelIds: [a.id] } })
    expect(refusedCreate.status()).toBe(422)
    expect(await groups(other)).toEqual([])
    expect((await other.patch(`/v1/groups/${group.id}`, { data: { name: "Stolen" } })).status()).toBe(404)
    expect((await other.delete(`/v1/groups/${group.id}`)).status()).toBe(404)
  } finally {
    await other.dispose()
  }

  // A disconnected channel leaves its groups.
  expect((await request.delete(`/v1/channels/${b.id}`)).ok()).toBe(true)
  expect((await groups(request)).find((g) => g.id === group.id)?.channelIds).toEqual([a.id])

  expect((await request.delete(`/v1/groups/${group.id}`)).ok()).toBe(true)
  expect((await groups(request)).some((g) => g.id === group.id)).toBe(false)
  expect((await request.delete(`/v1/groups/${group.id}`)).status()).toBe(404)
  expect((await request.patch(`/v1/groups/${group.id}`, { data: { name: "Gone" } })).status()).toBe(404)
})

test("two edits that read the same revision: one wins, and only its members are stored", async ({ request }) => {
  // Twenty members per write give each batch some work. Local D1 answers so fast that the two reads rarely both land before either write; with real D1 latency between read and write they do.
  const ids = (await Promise.all(Array.from({ length: 40 }, (_, i) => connectFake(request, unique(`race-${i}`))))).map((c) => c.id)
  const created = await request.post("/v1/groups", { data: { name: unique("Race"), channelIds: ids } })
  expect(created.ok(), await created.text()).toBe(true)
  const group = (await created.json()) as GroupView
  const rounds: Array<unknown> = []
  let revision = group.revision

  for (let round = 0; round < 20; round++) {
    const [first, second] = await Promise.all([
      request.patch(`/v1/groups/${group.id}`, { data: { channelIds: ids.slice(0, 20), expectedRevision: revision } }),
      request.patch(`/v1/groups/${group.id}`, { data: { channelIds: ids.slice(20).reverse(), expectedRevision: revision } }),
    ])

    const statuses = [first.status(), second.status()].sort((a, b) => a - b)
    expect(statuses, `round ${round}`).toEqual([200, 409])
    const won = (await (first.status() === 200 ? first : second).json()) as GroupView
    const stored = (await groups(request)).find((g) => g.id === group.id)
    expect(stored?.channelIds, `round ${round}`).toEqual(won.channelIds)
    expect(stored?.revision, `round ${round}`).toBe(revision + 1)
    rounds.push({ round, statuses: [first.status(), second.status()], won: won.channelIds, stored: stored?.channelIds })
    revision = won.revision
  }

  await test.info().attach("group-race.json", { body: JSON.stringify(rounds, null, 2), contentType: "application/json" })
  expect((await request.delete(`/v1/groups/${group.id}`)).ok()).toBe(true)
})

test("groups keep their order, and a new one lands after the last", async ({ request }) => {
  const marker = unique("order")

  const make = async (name: string, position?: number) =>
    (await (await request.post("/v1/groups", { data: { name: `${marker} ${name}`, position } })).json()) as GroupView

  const first = await make("first")
  const second = await make("second")
  expect(second.position).toBeGreaterThan(first.position)
  const moved = await request.patch(`/v1/groups/${second.id}`, { data: { position: first.position - 1 } })
  expect(moved.ok()).toBe(true)
  const ours = (await groups(request)).filter((g) => g.name.startsWith(marker)).map((g) => g.name)
  expect(ours).toEqual([`${marker} second`, `${marker} first`])

  for (const g of [first, second]) expect((await request.delete(`/v1/groups/${g.id}`)).ok()).toBe(true)
})
