/**
 * Which accounts the next occurrence of a repeating post goes to: the ones its series is for, whatever became of the copies the
 * current occurrence ever had, and what cancelling reaches.
 *
 * Failure modes guarded against:
 * - an account an edit removed gets the next occurrence, whether the edit restarts the series or only moves this occurrence
 * - an account the post was published to, or failed on, before it repeated to others gets the occurrences too
 * - skipping an occurrence cancels every copy, and the series loses its accounts or its text
 * - an account that already published, or one waiting out a rate limit, leaves the series at a plain text edit
 * - an account added by an edit, by a schedule, or added back after it was removed is left out
 * - moving one account's copy takes the others out of the series
 * - a copy retried after it failed takes its account out of the series
 * - a disconnected account gets a copy, or comes back by itself long after the series went on without it
 * - the series list names an account the series no longer goes to
 * - a series made by a Worker that did not know of the stored accounts stops, or loses accounts
 * - an occurrence is made although its source was moved to the future since it was found overdue, so two wait
 * - a series is stopped although a save put its occurrence back to waiting since it was found ready
 * - a copy whose claim's message was lost goes out after the person cancelled it, its series or its account
 * - a copy the network may already have is cancelled
 */
import { Post, Series } from "@postjr/domain/api"
import type { RepeatRule } from "@postjr/domain/recurrence"
import { Schema } from "effect"
import { connectFake, expect, fakeFor, fakePosts, json, localDb, MINUTE, test, tick, unique, untilState, type APIRequestContext } from "../support.ts"

const DAY = 24 * 60 * MINUTE
const at = Date.parse("2030-11-04T09:00:00Z")
const repeat = { frequency: "daily", time: "09:00", timeZone: "UTC" } as const

interface When {
  readonly channelIds: ReadonlyArray<string>
  readonly dueAt?: number
  readonly repeat?: RepeatRule
  readonly endSeries?: string | null
}

interface Content {
  readonly body?: string
  readonly needsApproval?: boolean
  readonly schedule?: When
}

const accounts = async (request: APIRequestContext, ...labels: ReadonlyArray<string>) => {
  const made = []

  for (const label of labels) made.push(await connectFake(request, unique(label)))

  return made
}

const create = async (request: APIRequestContext, data: Content) => {
  const response = await request.post("/v1/posts", { data })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Post)
}

/** Changes the fields sent of the post as it is now. */
const edit = async (request: APIRequestContext, id: string, data: Content) => {
  const { revision } = await json(await request.get(`/v1/posts/${id}`), Post)
  const response = await request.post(`/v1/posts/${id}/patch`, { data: { expectedRevision: revision, ...data } })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Post)
}

const reschedule = async (request: APIRequestContext, id: string, data: When) => {
  const response = await request.post(`/v1/posts/${id}/schedule`, { data })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Post)
}

const seriesOf = async (request: APIRequestContext, postId: string) => {
  const { seriesId } = await json(await request.get(`/v1/posts/${postId}`), Post)

  return (await json(await request.get("/v1/series"), Schema.Array(Series))).find((s) => s.id === seriesId)!
}

interface Copy {
  readonly id: string
  readonly channel_id: string
  readonly state: string
  readonly due_at: number
  readonly text: string
}

const copiesOf = (postId: string) => localDb().sql<Copy>(`SELECT id, channel_id, state, due_at, json_extract(snapshot_json, '$.text') AS text FROM publication WHERE post_id = '${postId}' ORDER BY created_at, id`)

const ids = (list: ReadonlyArray<{ readonly id: string }>) => list.map((c) => c.id).toSorted()

/** The accounts the occurrence after `postId` waits for; there must be one. */
const nextAccounts = async (request: APIRequestContext, postId: string) => {
  const series = await seriesOf(request, postId)
  expect(series.postId, "the next occurrence was made").not.toBe(postId)
  const copies = copiesOf(series.postId)
  expect(copies.map((c) => c.state)).toEqual(copies.map(() => "scheduled"))
  expect([...series.channelIds].toSorted()).toEqual(copies.map((c) => c.channel_id).toSorted())

  return copies.map((c) => c.channel_id).toSorted()
}

for (const [how, schedule] of [["restarts the series", { dueAt: at, repeat }], ["only moves this occurrence", { dueAt: at + 30 * MINUTE }]] as const) {
  test(`an account removed by an edit that ${how} gets no later occurrence`, async ({ request }) => {
    const [stay, gone] = await accounts(request, "stay", "gone")
    const post = await create(request, { body: "Daily", schedule: { channelIds: [stay!.id, gone!.id], dueAt: at, repeat } })
    await edit(request, post.id, { schedule: { ...schedule, channelIds: [stay!.id] } })
    expect((await seriesOf(request, post.id)).channelIds).toEqual([stay!.id])

    await tick(request, schedule.dueAt + 1000)
    expect(await nextAccounts(request, post.id)).toEqual([stay!.id])
    await tick(request, at + DAY + 1000)
    await expect.poll(async () => (await fakePosts(request, stay!.handle)).length).toBe(2)
    expect(await fakePosts(request, gone!.handle)).toEqual([])
  })
}

for (const before of ["published to", "failed on"] as const) {
  for (const by of ["PATCH", "POST"] as const) {
    test(`a post already ${before} one account, then repeated to another by ${by}, sends the first nothing more`, async ({ request }) => {
      const [first, second] = await accounts(request, "first", "second")

      if (before === "failed on") await fakeFor(request, first!.handle, { publish: "reject" })
      const post = await create(request, { body: "Once", schedule: { channelIds: [first!.id] } })
      await untilState(request, post.publications[0]!.id, [before === "failed on" ? "failed" : "published"])
      await fakeFor(request, first!.handle, { publish: "ok" })
      const schedule = { channelIds: [second!.id], dueAt: at, repeat }
      const sent = (await fakePosts(request, first!.handle)).length
      await (by === "PATCH" ? edit(request, post.id, { schedule }) : reschedule(request, post.id, schedule))

      await tick(request, at + 1000)
      expect(await nextAccounts(request, post.id)).toEqual([second!.id])
      await tick(request, at + DAY + 1000)
      await expect.poll(async () => (await fakePosts(request, second!.handle)).length).toBe(2)
      expect(await fakePosts(request, first!.handle)).toHaveLength(sent)
    })
  }
}

test("skipping an occurrence keeps every account and the skipped one's text", async ({ request }) => {
  const made = await accounts(request, "one", "two")
  const post = await create(request, { body: "Daily", schedule: { channelIds: ids(made), dueAt: at, repeat } })
  await edit(request, post.id, { body: "Edited" })
  expect((await request.post(`/v1/posts/${post.id}/cancel`)).ok()).toBe(true)
  expect(await nextAccounts(request, post.id)).toEqual(ids(made))
  const next = copiesOf((await seriesOf(request, post.id)).postId)
  expect(next.map((c) => [c.text, c.due_at])).toEqual([["Edited", at + DAY], ["Edited", at + DAY]])
})

test("a text edit while one account has published, one waits out a rate limit and one is still to go keeps all three", async ({ request }) => {
  const [sent, limited, later] = await accounts(request, "sent", "limited", "later")
  const post = await create(request, { body: "Before", schedule: { channelIds: ids([sent!, limited!, later!]), dueAt: at, repeat } })
  await fakeFor(request, limited!.handle, { publish: "rate-limit", retryInMs: 60 * MINUTE })
  // Moving two of the copies leaves the third account in the series, and the series waits for its copy.
  await reschedule(request, post.id, { channelIds: [sent!.id, limited!.id], dueAt: at - 120 * MINUTE })
  await tick(request, at - 120 * MINUTE + 1000)
  const copy = (channelId: string) => copiesOf(post.id).filter((c) => c.channel_id === channelId).at(-1)!
  await untilState(request, copy(sent!.id).id, ["published"])
  await expect.poll(() => localDb().sql(`SELECT state, attempt_count FROM publication WHERE id = '${copy(limited!.id).id}'`)).toEqual([{ state: "scheduled", attempt_count: 1 }])
  await fakeFor(request, limited!.handle, { publish: "ok" })
  await edit(request, post.id, { body: "After" })

  await tick(request, at + 1000)
  expect(await nextAccounts(request, post.id)).toEqual(ids([sent!, limited!, later!]))
})

test("an account added by an edit, or removed and added back, is in the next occurrence", async ({ request }) => {
  const [stay, back, added] = await accounts(request, "stay", "back", "added")
  const post = await create(request, { body: "Daily", schedule: { channelIds: [stay!.id, back!.id], dueAt: at, repeat } })
  await edit(request, post.id, { schedule: { channelIds: [stay!.id], dueAt: at } })
  await edit(request, post.id, { body: "With all", schedule: { channelIds: [stay!.id, back!.id, added!.id], dueAt: at } })
  await tick(request, at + 1000)
  expect(await nextAccounts(request, post.id)).toEqual(ids([stay!, back!, added!]))
  expect(copiesOf((await seriesOf(request, post.id)).postId).map((c) => c.text)).toEqual(["With all", "With all", "With all"])
})

test("an account added by a schedule joins the series, and moving one account's copy keeps the others", async ({ request }) => {
  const [first, second] = await accounts(request, "first", "second")
  const post = await create(request, { body: "Daily", schedule: { channelIds: [first!.id], dueAt: at, repeat } })
  await reschedule(request, post.id, { channelIds: [second!.id], dueAt: at })
  await reschedule(request, post.id, { channelIds: [second!.id], dueAt: at + 5 * MINUTE })
  await tick(request, at + 6 * MINUTE)
  expect(await nextAccounts(request, post.id)).toEqual(ids([first!, second!]))
})

test("a copy retried after it failed keeps its account in the series", async ({ request }) => {
  const [works, fails] = await accounts(request, "works", "fails")
  const post = await create(request, { body: "Daily", schedule: { channelIds: ids([works!, fails!]), dueAt: at, repeat } })
  await fakeFor(request, fails!.handle, { publish: "reject" })
  await reschedule(request, post.id, { channelIds: [fails!.id], dueAt: at - 60 * MINUTE })
  await tick(request, at - 60 * MINUTE + 1000)
  await untilState(request, copiesOf(post.id).find((c) => c.channel_id === fails!.id)!.id, ["failed"])
  await fakeFor(request, fails!.handle, { publish: "ok" })
  await reschedule(request, post.id, { channelIds: [fails!.id], dueAt: at })
  await tick(request, at + 1000)
  expect(await nextAccounts(request, post.id)).toEqual(ids([works!, fails!]))
})

test("a disconnected account is left out, and connecting it again later does not bring it back", async ({ request }) => {
  const [stay, leaves] = await accounts(request, "stay", "leaves")
  const post = await create(request, { body: "Daily", schedule: { channelIds: ids([stay!, leaves!]), dueAt: at, repeat } })
  expect((await request.delete(`/v1/channels/${leaves!.id}`)).ok()).toBe(true)
  await tick(request, at + 1000)
  expect(await nextAccounts(request, post.id)).toEqual([stay!.id])
  await connectFake(request, leaves!.handle)
  const second = (await seriesOf(request, post.id)).postId
  await tick(request, at + DAY + 1000)
  expect(await nextAccounts(request, second)).toEqual([stay!.id])
})

test("a series without stored accounts goes on to every account its occurrence had, and an account added to it joins them", async ({ request }) => {
  const [first, second, added] = await accounts(request, "first", "second", "added")
  const post = await create(request, { body: "Daily", schedule: { channelIds: ids([first!, second!]), dueAt: at, repeat } })
  // What a Worker from before the column writes while a new one is being deployed.
  localDb().sql(`UPDATE series SET channel_ids_json = NULL WHERE id = '${post.seriesId}'`)
  await reschedule(request, post.id, { channelIds: [added!.id], dueAt: at })
  await tick(request, at + 1000)
  expect(await nextAccounts(request, post.id)).toEqual(ids([first!, second!, added!]))
})

/** Leaves a waiting copy as a claim whose queue message never arrived leaves it. */
const loseClaim = (id: string) =>
  localDb().sql(`UPDATE publication SET state = 'claimed', claim_token = 'lost', lease_until = ${Date.now() + 5 * MINUTE} WHERE id = '${id}'`)

for (const how of ["cancelling the series", "ending the series with a schedule", "cancelling the occurrence", "disconnecting the account"] as const) {
  test(`a copy whose claim's message was lost does not go out after ${how}`, async ({ request }) => {
    const [lost, other] = await accounts(request, "lost", "other")
    const post = await create(request, { body: "Daily", schedule: { channelIds: ids([lost!, other!]), dueAt: at, repeat } })
    const copy = post.publications.find((p) => p.channelId === lost!.id)!
    loseClaim(copy.id)

    if (how === "cancelling the series") expect((await request.post(`/v1/series/${post.seriesId}/cancel`)).ok()).toBe(true)
    else if (how === "cancelling the occurrence") expect((await request.post(`/v1/posts/${post.id}/cancel`)).ok()).toBe(true)
    else if (how === "disconnecting the account") expect((await request.delete(`/v1/channels/${lost!.id}`)).ok()).toBe(true)
    else {
      const draft = await create(request, { body: "Instead" })
      await reschedule(request, draft.id, { channelIds: [other!.id], dueAt: at + 3 * DAY, endSeries: post.seriesId })
    }

    if (how === "disconnecting the account") await connectFake(request, lost!.handle)
    // Past the lease the sweep gives an unused claim back, and the next run claims it again.
    await tick(request, at + 10 * MINUTE)
    await tick(request, at + 11 * MINUTE)

    if (how === "disconnecting the account") await expect.poll(async () => (await fakePosts(request, other!.handle)).length).toBe(1)
    expect(await fakePosts(request, lost!.handle)).toEqual([])
    expect(copiesOf(post.id).find((c) => c.id === copy.id)?.state).toBe("cancelled")
  })
}

test("a copy whose attempt has started is never cancelled", async ({ request }) => {
  const [busy, other] = await accounts(request, "busy", "other")
  const post = await create(request, { body: "Daily", schedule: { channelIds: ids([busy!, other!]), dueAt: at, repeat } })
  const copy = post.publications.find((p) => p.channelId === busy!.id)!
  localDb().sql(`UPDATE publication SET state = 'publishing', attempt_id = 'started', lease_until = ${Date.now() + 5 * MINUTE} WHERE id = '${copy.id}'`)
  const state = () => copiesOf(post.id).find((c) => c.id === copy.id)?.state
  expect((await request.post(`/v1/posts/${post.id}/cancel`)).ok()).toBe(true)
  expect(state()).toBe("publishing")
  expect((await request.post(`/v1/series/${post.seriesId}/cancel`)).ok()).toBe(true)
  expect(state()).toBe("publishing")
  expect((await request.delete(`/v1/channels/${busy!.id}`)).ok()).toBe(true)
  expect(state()).toBe("publishing")
})

/**
 * Two series past their time and held for approval, so one run finds both and makes the next occurrence of each in turn. `change` is SQL
 * that lands in between: a trigger on the first one's new post runs it, as a save that commits after the run read both series.
 */
const betweenTwo = async (request: APIRequestContext, second: Post, change: string) => {
  const [account] = await accounts(request, "earlier")
  const earlier = await create(request, { body: "Earlier", needsApproval: true, schedule: { channelIds: [account!.id], dueAt: at, repeat } })
  const name = `e2e_between_${earlier.seriesId}`
  localDb().sql(`CREATE TRIGGER ${name} AFTER INSERT ON post WHEN NEW.series_id = '${earlier.seriesId}' BEGIN ${change}; END`)

  try {
    await tick(request, at + 5 * MINUTE)
  } finally {
    localDb().sql(`DROP TRIGGER ${name}`)
  }

  expect((await seriesOf(request, earlier.id)).createdCount, "the run made the first series' occurrence").toBe(2)

  return seriesOf(request, second.id)
}

test("an overdue occurrence moved to the future while the next one is being made stays the only one waiting", async ({ request }) => {
  const [account] = await accounts(request, "moved")
  const post = await create(request, { body: "Moved", needsApproval: true, schedule: { channelIds: [account!.id], dueAt: at + MINUTE, repeat: { ...repeat, time: "09:01" } } })
  const copy = post.publications[0]!.id
  const series = await betweenTwo(request, post, `UPDATE publication SET due_at = ${at + 5 * 60 * MINUTE} WHERE id = '${copy}'`)
  const waiting = localDb().sql(`SELECT id FROM publication WHERE channel_id = '${account!.id}' AND state = 'scheduled'`)
  expect({ waiting, made: series.createdCount }).toEqual({ waiting: [{ id: copy }], made: 1 })

  // Overdue again, the series goes on.
  await tick(request, at + 6 * 60 * MINUTE)
  expect((await seriesOf(request, post.id)).createdCount).toBe(2)
})

test("a series is not stopped for having no account when a save put its occurrence back to waiting meanwhile", async ({ request }) => {
  const [account] = await accounts(request, "back")
  const post = await create(request, { body: "Back", needsApproval: true, schedule: { channelIds: [account!.id], dueAt: at + MINUTE, repeat: { ...repeat, time: "09:01" } } })
  const status = (value: string) => localDb().sql(`UPDATE channel SET status = '${value}' WHERE id = '${account!.id}'`)
  const [before] = localDb().sql<{ status: string }>(`SELECT status FROM channel WHERE id = '${account!.id}'`)
  status("disconnected")
  const series = await betweenTwo(request, post, `UPDATE publication SET due_at = ${at + 5 * 60 * MINUTE} WHERE post_id = '${post.id}'`)
  status(before!.status)
  expect(series.state).toBe("active")
  await tick(request, at + 6 * 60 * MINUTE)
  expect(await nextAccounts(request, post.id)).toEqual([account!.id])
})

test("an account removed while the next occurrence is being made gets no copy of it", async ({ request }) => {
  const [stay, gone] = await accounts(request, "stay", "gone")
  const post = await create(request, { body: "Fewer", needsApproval: true, schedule: { channelIds: ids([stay!, gone!]), dueAt: at + MINUTE, repeat: { ...repeat, time: "09:01" } } })
  await betweenTwo(request, post, `UPDATE series SET channel_ids_json = '["${stay!.id}"]' WHERE id = '${post.seriesId}'`)
  await tick(request, at + 10 * MINUTE)
  expect(await nextAccounts(request, post.id)).toEqual([stay!.id])
})