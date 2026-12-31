/**
 * Editing or rescheduling a post updates its waiting copies: a copy that was never tried keeps its id, and publishes the new
 * text at the new time, once. A copy that was tried, failed, or has parts out is still replaced by a new one.
 *
 * Failure modes guarded against:
 * - an edit or a reschedule gives an account's waiting copy a new id, or leaves the old one behind as cancelled
 * - the kept copy publishes the old text, goes out at the old time, twice, or never (its alarm is not armed for an earlier time)
 * - an account removed by the edit still publishes, or one it adds does not
 * - a save gives an account the text or the time of another, or moves an account of the post it did not name
 * - a tried copy is updated in place, so its attempts carry over to other content; a failed one is not cancelled, or loses its reason
 * - a thread with a part out starts again from part 1
 * - a copy with nothing out is kept although an older copy of its account has a part out that the new text resumes from
 * - an edit or a reschedule that read the post before a claim commits over it
 * - an account disconnected while a save is under way: the save wins the post while the account's copy silently stays as it was
 * - the same when the account's copy was tried, or it had none yet: the save adds a copy for the disconnected account, which goes out once it is connected again
 * - the account is connected again before the save commits, so only the copy the disconnect cancelled tells
 * - a series stopped while an occurrence before its last one is being saved: the save schedules that occurrence again
 * - stopping a series from its own post cancels the copy the same save keeps
 * - a wait on the id ends at the edit, or REST, MCP and CLI answer different ids
 * - the second post.scheduled event for the same id is dropped as a repeat, or names the old time
 * - an event names the time a later move gave the copy, or events of moves close together cannot be put in the order they happened
 * - a storage error part way through a save is taken for a lost save (409), or leaves half of it written
 * - a save that committed answers 409 because another save or a cancel followed before it answered
 * - History shows a cancelled copy after an edit
 * - a file the edit took out is never collected, or one it kept is
 * - an approval already given holds for the edited text
 * - an open calendar or agenda draws a moved post twice, or drops it for a frame, when the same id arrives with another time
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Schema } from "effect"
import { Channel, Media, type PatchPostInput, Post, Series, WebhookEndpoint } from "../../packages/domain/src/api.ts"
import { CLIP_MP4, SQUARE_JPG, uploadImage, uploadVideo } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { maintenance } from "../feed-fixtures.ts"
import {
  armedAlarm, clientId, connectFake, CreatedKey, createPost, describeArrived, expect, FAKE, fakeFor, fakePosts, fakePostsOf, fireAlarm, holdDescribe, json, later, localDb, MINUTE,
  publication, readArrived, releaseDescribe, releaseRead, runCli, schedule, test, tick, unique, untilState, type APIRequestContext,
} from "../support.ts"

declare global {
  interface Window { __drawn: { frames: number; counts: Array<number> } }
}

/** Changes the fields sent of the post as it is now. */
const edit = async (request: APIRequestContext, postId: string, data: Omit<typeof PatchPostInput.Encoded, "expectedRevision">) => {
  const { revision } = await json(await request.get(`/v1/posts/${postId}`), Post)
  const response = await request.post(`/v1/posts/${postId}/patch`, { data: { expectedRevision: revision, ...data } })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Post)
}

interface Row {
  readonly id: string
  readonly channel_id: string
  readonly state: string
  readonly due_at: number
  readonly error_message: string | null
}

/** Every copy the post ever had, oldest first, whatever its revision: what the database holds, not what an answer shows. */
const rowsOf = (postId: string) => localDb().sql<Row>(`SELECT id, channel_id, state, due_at, error_message FROM publication WHERE post_id = '${postId}' ORDER BY created_at, id`)

const copyFor = (post: Post, channelId: string, state = "scheduled") => post.publications.find((p) => p.channelId === channelId && p.state === state)!

test("an edit keeps the copy's id and publishes the new text once", async ({ request }) => {
  const handle = unique("edit")
  const channel = await connectFake(request, handle)
  const due = later(60)
  const post = await createPost(request, "First words")
  const copy = (await schedule(request, post.id, [channel.id], due)).publications[0]!

  for (const body of ["Second words", "Third words"]) {
    const [kept, ...others] = (await edit(request, post.id, { body })).publications
    expect(others).toEqual([])
    expect(kept).toMatchObject({ id: copy.id, state: "scheduled", dueAt: due, text: body })
  }

  expect(rowsOf(post.id)).toHaveLength(1)
  await tick(request, due)
  await untilState(request, copy.id, ["published"])
  await tick(request, due + 60 * MINUTE)
  expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual(["Third words"])
})

test("a reschedule keeps the copy's id and publishes at the new time, not the old", async ({ request }) => {
  const handle = unique("move")
  const channel = await connectFake(request, handle)
  const [first, last, sooner] = [later(60), later(180), later(120)]
  const post = await createPost(request, "Moved")
  const copy = (await schedule(request, post.id, [channel.id], first)).publications[0]!
  expect((await schedule(request, post.id, [channel.id], last)).publications.map((p) => [p.id, p.state, p.dueAt])).toEqual([[copy.id, "scheduled", last]])

  // Nothing goes out at the time it left.
  await tick(request, first)
  expect((await publication(request, copy.id)).state).toBe("scheduled")
  expect(await fakePosts(request, handle)).toEqual([])

  // Moved earlier, the workspace wakes for the new time.
  await schedule(request, post.id, [channel.id], sooner)
  expect(await armedAlarm(request)).toBeLessThanOrEqual(sooner)
  await fireAlarm(request, sooner)
  expect((await untilState(request, copy.id, ["published"])).dueAt).toBe(sooner)
  await tick(request, last)
  expect(await fakePosts(request, handle)).toHaveLength(1)
  expect(rowsOf(post.id)).toHaveLength(1)
})

test("a waiting copy published now, with new text in the same save, keeps its id", async ({ request }) => {
  const handle = unique("now")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, "Later")
  const copy = (await schedule(request, post.id, [channel.id], later())).publications[0]!
  await edit(request, post.id, { body: "Now", schedule: { channelIds: [channel.id] } })
  await untilState(request, copy.id, ["published"])
  expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual(["Now"])
})

test("a save that changes the accounts keeps the ones that stay, cancels the one removed and adds the new one", async ({ request }) => {
  const handles = [unique("stay"), unique("gone"), unique("added")]
  const [stay, gone, added] = await Promise.all(handles.map((handle) => connectFake(request, handle)))
  const due = later(60)
  const post = await createPost(request, "Two accounts")
  const before = await schedule(request, post.id, [stay!.id, gone!.id], due)
  const after = await edit(request, post.id, { body: "Two others", schedule: { channelIds: [stay!.id, added!.id], dueAt: due } })

  expect(copyFor(after, stay!.id).id).toBe(copyFor(before, stay!.id).id)
  expect(copyFor(after, added!.id).text).toBe("Two others")
  expect(new Map(rowsOf(post.id).map((r) => [r.channel_id, r.state]))).toEqual(new Map([[stay!.id, "scheduled"], [gone!.id, "cancelled"], [added!.id, "scheduled"]]))
  expect(rowsOf(post.id)).toHaveLength(3)
  await tick(request, due)
  await Promise.all([stay, added].map((c) => untilState(request, copyFor(after, c!.id).id, ["published"])))
  expect((await Promise.all(handles.map((handle) => fakePosts(request, handle)))).map((posts) => posts.map((p) => p.text))).toEqual([["Two others"], [], ["Two others"]])
})

test("a save changes each account's copy to its own text, and a schedule moves only the accounts it names", async ({ request }) => {
  const channels = await Promise.all(Array.from({ length: 6 }, (_, i) => connectFake(request, unique(`own-${i}`))))
  const ids = channels.map((c) => c.id)
  const [due, moved] = [later(60), later(180)]
  const post = await createPost(request, "Shared")
  const before = await schedule(request, post.id, ids, due)
  const variants = [{ channelId: ids[4]!, body: "Fifth's own" }, { channelId: ids[5]!, body: "Sixth's own" }]
  const edited = await edit(request, post.id, { body: "Shared again", variants })
  const textsOf = (answer: Post) => ids.map((id) => copyFor(answer, id).text)
  const texts = ["Shared again", "Shared again", "Shared again", "Shared again", "Fifth's own", "Sixth's own"]
  expect(textsOf(edited)).toEqual(texts)
  expect(ids.map((id) => copyFor(edited, id).id)).toEqual(ids.map((id) => copyFor(before, id).id))

  // All but one of them, then one alone.
  const most = await schedule(request, post.id, ids.slice(1), moved)
  expect(ids.map((id) => copyFor(most, id).dueAt)).toEqual([due, moved, moved, moved, moved, moved])
  expect(textsOf(most)).toEqual(texts)
  const one = await schedule(request, post.id, [ids[2]!], due)
  expect(ids.map((id) => copyFor(one, id).dueAt)).toEqual([due, moved, due, moved, moved, moved])

  // Only the account whose own text changed differs from what it held.
  const last = await edit(request, post.id, { variants: [variants[0]!, { channelId: ids[5]!, body: "Sixth's new" }] })
  expect(textsOf(last)).toEqual([...texts.slice(0, 5), "Sixth's new"])
  expect(ids.map((id) => copyFor(last, id).dueAt)).toEqual([due, moved, due, moved, moved, moved])
  expect(rowsOf(post.id)).toHaveLength(6)
})

test("untouched, tried and failed copies in one reschedule: only the untouched one keeps its id", async ({ request }) => {
  const handles = [unique("untouched"), unique("tried"), unique("failed")]
  const [untouched, tried, failed] = await Promise.all(handles.map((handle) => connectFake(request, handle)))
  await fakeFor(request, tried!.handle, { publish: "rate-limit", retryInMs: 60 * MINUTE })
  await fakeFor(request, failed!.handle, { publish: "reject" })
  const post = await createPost(request, "Mixed")
  const waiting = copyFor(await schedule(request, post.id, [untouched!.id], later(60)), untouched!.id).id
  const now = await schedule(request, post.id, [tried!.id, failed!.id])
  const [triedId, failedId] = [tried!, failed!].map((c) => now.publications.find((p) => p.channelId === c.id)!.id)
  await untilState(request, failedId!, ["failed"])
  await expect.poll(() => rowsOf(post.id).find((r) => r.id === triedId)).toMatchObject({ state: "scheduled", error_message: expect.any(String) })
  await Promise.all([tried, failed].map((c) => fakeFor(request, c!.handle, { publish: "ok" })))

  const due = later(180)
  const after = await schedule(request, post.id, [untouched!.id, tried!.id, failed!.id], due)
  expect(copyFor(after, untouched!.id).id).toBe(waiting)
  expect(copyFor(after, tried!.id).id).not.toBe(triedId)
  expect(copyFor(after, failed!.id).id).not.toBe(failedId)
  // Both stay cancelled with the reason they carried.
  expect(await publication(request, triedId!)).toMatchObject({ state: "cancelled", errorMessage: expect.any(String) })
  expect(await publication(request, failedId!)).toMatchObject({ state: "cancelled", errorMessage: expect.stringContaining("reject") })

  await tick(request, due)
  await Promise.all([untouched, tried, failed].map((c) => untilState(request, copyFor(after, c!.id).id, ["published"])))

  for (const handle of handles) expect(await fakePosts(request, handle)).toHaveLength(1)
})

const Sent = Schema.Struct({ handle: Schema.String, text: Schema.String })
const sentBy = async (request: APIRequestContext, handle: string) => (await fakePostsOf(request, handle, Sent)).map((p) => p.text)

test("a thread with a part out resumes in a new copy after an edit, and never sends the part again", async ({ request }) => {
  const handle = unique("half")
  const connected = await request.post("/v1/channels/bluesky", { data: { identifier: handle, appPassword: "app-password", service: FAKE() } })
  const channel = await json(connected, Channel)
  const post = await json(await request.post("/v1/posts", { data: { body: "One", thread: [{ body: "Two", delayMinutes: 60 }] } }), Post)
  const first = (await schedule(request, post.id, [channel.id])).publications[0]!.id
  await expect.poll(async () => (await publication(request, first)).betweenParts).toBe(true)

  const resumed = copyFor(await edit(request, post.id, { thread: [{ body: "Two, edited", delayMinutes: 60 }] }), channel.id)
  expect(resumed.id).not.toBe(first)
  expect((await publication(request, first)).state).toBe("cancelled")

  // Part 1 rewritten: nothing of the half-sent copy can be kept, so this copy starts over with nothing out.
  const restarted = copyFor(await edit(request, post.id, { body: "One, rewritten" }), channel.id)
  expect(restarted.id).not.toBe(resumed.id)
  expect((await publication(request, restarted.id)).parts).toEqual([])

  // Written back: the older copy's part answers again, so the waiting copy gives way to one that resumes from it.
  const back = copyFor(await edit(request, post.id, { body: "One" }), channel.id)
  expect(back.id).not.toBe(restarted.id)
  expect((await publication(request, back.id)).parts).toHaveLength(1)
  await tick(request, back.dueAt + 61 * MINUTE)
  await untilState(request, back.id, ["published"])
  expect(await sentBy(request, handle)).toEqual(["One", "Two, edited"])
})

/** Runs `meanwhile` after a save or schedule read the post and before it commits: its image has no alt text, so it waits for the model. */
const whileSaving = async <A>(request: APIRequestContext, save: () => Promise<A>, meanwhile: () => Promise<void>) => {
  const hold = unique("hold")
  await holdDescribe(request, hold)

  try {
    const saving = save()
    await describeArrived(request, hold)
    await meanwhile()
    await releaseDescribe(request, hold)

    return await saving
  } finally {
    await releaseDescribe(request, hold)
    await holdDescribe(request, "")
  }
}

const forgetAlt = (postId: string, assetId: string) => {
  localDb().sql(`UPDATE post SET media_json = '${JSON.stringify([{ assetId, alt: "" }])}' WHERE id = '${postId}'`)
  localDb().sql(`UPDATE media_asset SET description = NULL WHERE id = '${assetId}'`)
}

for (const kind of ["edit", "reschedule"] as const) {
  test(`${kind}: a save that read the post before the copy was claimed answers 409 and changes nothing`, async ({ request }) => {
    const handle = unique("claim")
    const channel = await connectFake(request, handle)
    const image = await uploadImage(request, SQUARE_JPG, "image/jpeg")
    const due = later(60)
    const post = await createPost(request, "Accepted", [{ assetId: image.id, alt: "Alt" }])
    const copy = (await schedule(request, post.id, [channel.id], due)).publications[0]!
    forgetAlt(post.id, image.id)

    const lost = await whileSaving(
      request,
      () => kind === "edit"
        ? request.post(`/v1/posts/${post.id}/patch`, { data: { body: "Too late", expectedRevision: post.revision } })
        : request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id], dueAt: later(240) } }),
      async () => {
        await tick(request, due)
        await untilState(request, copy.id, ["published"])
      },
    )

    expect(lost.status(), await lost.text()).toBe(409)
    await tick(request, later(300))
    expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual(["Accepted"])
    expect(rowsOf(post.id).map((r) => [r.id, r.state, r.due_at])).toEqual([[copy.id, "published", due]])
  })

  test(`${kind}: a save whose account was disconnected meanwhile is refused whole`, async ({ request }) => {
    const [stays, leaves] = [await connectFake(request, unique("stays")), await connectFake(request, unique("leaves"))]
    const image = await uploadImage(request, SQUARE_JPG, "image/jpeg")
    const due = later(60)
    const post = await createPost(request, "Accepted", [{ assetId: image.id, alt: "Alt" }])
    const before = await schedule(request, post.id, [stays.id, leaves.id], due)
    forgetAlt(post.id, image.id)

    const refused = await whileSaving(
      request,
      () => kind === "edit"
        ? request.post(`/v1/posts/${post.id}/patch`, { data: { body: "Half saved", expectedRevision: post.revision } })
        : request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [stays.id, leaves.id], dueAt: later(240) } }),
      async () => {
        expect((await request.delete(`/v1/channels/${leaves.id}`)).ok()).toBe(true)
      },
    )

    // An edit reads the accounts after its media, so it names the account; a reschedule read them before, and loses at its commit.
    expect(refused.status(), await refused.text()).toBe(kind === "edit" ? 422 : 409)
    expect(await json(await request.get(`/v1/posts/${post.id}`), Post)).toMatchObject({ body: "Accepted", revision: post.revision })
    expect(await publication(request, copyFor(before, stays.id).id)).toMatchObject({ state: "scheduled", dueAt: due, text: "Accepted" })
    expect(rowsOf(post.id)).toHaveLength(2)
  })
}

test("a save the database fails part way answers 500, not 409, and leaves the post and every copy as they were", async ({ request }) => {
  const [first, second] = [await connectFake(request, unique("fails")), await connectFake(request, unique("fails-too"))]
  const [due, moved] = [later(60), later(180)]
  const post = await createPost(request, "Before")
  const before = await schedule(request, post.id, [first.id, second.id], due)
  const name = `e2e_fail_save_${post.id}`
  // The save has written the post, its variants and the first copy when the second copy fails.
  localDb().sql(`CREATE TRIGGER ${name} BEFORE UPDATE ON publication WHEN OLD.id = '${copyFor(before, second.id).id}' BEGIN SELECT RAISE(ABORT, 'e2e: storage failure'); END`)
  const saveEdit = () => request.post(`/v1/posts/${post.id}/patch`, { data: { body: "After", variants: [{ channelId: second.id, body: "Its own" }], expectedRevision: post.revision } })

  try {
    expect((await saveEdit()).status()).toBe(500)
    expect((await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [first.id, second.id], dueAt: moved } })).status()).toBe(500)
  } finally {
    localDb().sql(`DROP TRIGGER ${name}`)
  }

  expect(await json(await request.get(`/v1/posts/${post.id}`), Post)).toEqual(before)
  // Nothing was committed, so the same save goes through as if it were the first.
  const saved = await json(await saveEdit(), Post)
  expect([first, second].map((c) => copyFor(saved, c.id))).toMatchObject([
    { id: copyFor(before, first.id).id, text: "After", dueAt: due },
    { id: copyFor(before, second.id).id, text: "Its own", dueAt: due },
  ])
})

for (const kind of ["tried", "new", "reconnected"] as const) {
  test(`a schedule whose ${{ tried: "account's copy was tried and", new: "account had no copy yet and", reconnected: "account was connected again after it" }[kind]} was disconnected meanwhile is refused whole`, async ({ request }) => {
    const [stays, leaves] = [await connectFake(request, unique("stays")), await connectFake(request, unique("leaves"))]
    const image = await uploadImage(request, SQUARE_JPG, "image/jpeg")
    const post = await createPost(request, "Accepted", [{ assetId: image.id, alt: "Alt" }])
    const due = later(60)
    await schedule(request, post.id, [stays.id, ...(kind === "reconnected" ? [leaves.id] : [])], due)

    if (kind === "tried") {
      await fakeFor(request, leaves.handle, { publish: "rate-limit", retryInMs: 90 * MINUTE })
      const { id } = (await schedule(request, post.id, [leaves.id])).publications.find((p) => p.channelId === leaves.id)!
      await expect.poll(() => publication(request, id)).toMatchObject({ state: "scheduled", attemptCount: 1 })
      await fakeFor(request, leaves.handle, { publish: "ok" })
    }

    forgetAlt(post.id, image.id)
    const before = rowsOf(post.id)

    const refused = await whileSaving(
      request,
      () => request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [stays.id, leaves.id], dueAt: later(240) } }),
      async () => {
        expect((await request.delete(`/v1/channels/${leaves.id}`)).ok()).toBe(true)

        if (kind === "reconnected") await connectFake(request, leaves.handle)
      },
    )

    expect(refused.status(), await refused.text()).toBe(409)
    // Only the disconnect changed anything: it cancelled the account's waiting copy, if it had one.
    expect(rowsOf(post.id).map((r) => [r.id, r.state, r.due_at])).toEqual(before.map((r) => [r.id, r.channel_id === leaves.id ? "cancelled" : "scheduled", r.due_at]))

    // Connected again before the time, the account sends nothing.
    await connectFake(request, leaves.handle)
    await tick(request, later(300))
    await expect.poll(() => fakePosts(request, stays.handle)).toHaveLength(1)
    expect(await fakePosts(request, leaves.handle)).toEqual([])
  })
}

for (const kind of ["create", "edit"] as const) {
  test(`${kind}: an account disconnected after it was checked and before the post commits refuses the save whole`, async ({ request }) => {
    const handle = unique("leaves")
    const stays = await connectFake(request, unique("stays"))
    const channelId = await connectVia(request, "tiktok", handle)
    const clip = await uploadVideo(request, CLIP_MP4, { width: 640, height: 360, durationMs: 3000 })
    const content = { body: "Checked", media: [{ assetId: clip.id, alt: "A clip" }], variants: [{ channelId, body: null, tiktok: { privacy: "SELF_ONLY" as const } }] }
    const draft = await json(await request.post("/v1/posts", { data: content }), Post)
    const id = kind === "edit" ? draft.id : clientId()
    const data = { ...content, body: "Half saved", schedule: { channelIds: [stays.id, channelId], dueAt: later(60) } }
    const hold = unique("creator")
    // PostJr asks TikTok about the account after it has read the accounts, so the save waits there.
    await fakeFor(request, handle, { readsHold: hold })

    try {
      const saving = kind === "edit" ? request.patch(`/v1/posts/${id}`, { data: { ...data, expectedRevision: draft.revision } }) : request.post("/v1/posts", { data: { ...data, id } })
      await readArrived(request, hold)
      expect((await request.delete(`/v1/channels/${channelId}`)).ok()).toBe(true)
      await releaseRead(request, hold)
      const refused = await saving
      expect(refused.status(), await refused.text()).toBe(409)
    } finally {
      await releaseRead(request, hold)
      await fakeFor(request, handle, { readsHold: "" })
    }

    expect(rowsOf(id)).toEqual([])
    const left = await request.get(`/v1/posts/${id}`)

    if (kind === "edit") expect(await json(left, Post)).toMatchObject({ body: "Checked", revision: draft.revision })
    else expect(left.status()).toBe(404)
  })
}

for (const by of ["the series' own cancel", "a schedule of its next occurrence"] as const) {
  test(`an occurrence being saved while ${by} stops the series stays cancelled`, async ({ request }) => {
    const channel = await connectFake(request, unique("stopped"))
    const image = await uploadImage(request, SQUARE_JPG, "image/jpeg")
    const at = Date.parse("2030-05-06T09:00:00Z")
    const repeat = { frequency: "daily", time: "09:00", timeZone: "UTC" } as const

    const post = await json(await request.post("/v1/posts", {
      data: { body: "Held", media: [{ assetId: image.id, alt: "Alt" }], needsApproval: true, schedule: { channelIds: [channel.id], dueAt: at, repeat } },
    }), Post)

    // Not approved in time, the first occurrence waits on while the series goes on to its second.
    await tick(request, at + MINUTE)
    const next = (await json(await request.get("/v1/series"), Schema.Array(Series))).find((s) => s.id === post.seriesId)!
    expect(next.postId).not.toBe(post.id)
    forgetAlt(post.id, image.id)

    const refused = await whileSaving(
      request,
      () => request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id], dueAt: at + 240 * MINUTE } }),
      async () => {
        const stopped = by === "the series' own cancel"
          ? await request.post(`/v1/series/${next.id}/cancel`)
          : await request.post(`/v1/posts/${next.postId}/schedule`, { data: { channelIds: [channel.id], dueAt: at + 300 * MINUTE, endSeries: next.id } })

        expect(stopped.ok(), await stopped.text()).toBe(true)
      },
    )

    expect(refused.status(), await refused.text()).toBe(409)
    expect(rowsOf(post.id).map((r) => [r.state, r.due_at])).toEqual([["cancelled", at]])
  })
}

test("a post taken out of its own series keeps its copy, moved to the new time", async ({ request }) => {
  const handle = unique("series")
  const channel = await connectFake(request, handle)
  const at = Date.parse("2030-03-04T09:00:00Z")
  const repeat = { frequency: "daily", time: "09:00", timeZone: "UTC" } as const
  const post = await json(await request.post("/v1/posts", { data: { body: "Daily", schedule: { channelIds: [channel.id], dueAt: at, repeat } } }), Post)
  const copy = post.publications[0]!
  const seriesOf = async (id: string) => json(await request.get(`/v1/series`), Schema.Array(Series)).then((all) => all.find((s) => s.id === id)!)

  // A new rule restarts the series from the same post, whose copy moves to the rule's first time.
  const [restarted] = (await edit(request, post.id, { body: "Daily, later", schedule: { channelIds: [channel.id], dueAt: at, repeat: { ...repeat, time: "10:00" } } })).publications
  expect(restarted).toMatchObject({ id: copy.id, state: "scheduled", dueAt: at + 60 * MINUTE })
  const current = await json(await request.get(`/v1/posts/${post.id}`), Post)
  expect(current.seriesId).not.toBe(post.seriesId)

  // What the composer sends when "repeat" is turned off.
  const once = await edit(request, post.id, { body: "Once", schedule: { channelIds: [channel.id], dueAt: at, endSeries: current.seriesId! } })
  expect(once.publications.map((p) => [p.id, p.state, p.dueAt, p.text])).toEqual([[copy.id, "scheduled", at, "Once"]])
  expect((await seriesOf(current.seriesId!)).state).toBe("cancelled")
  await tick(request, at)
  await untilState(request, copy.id, ["published"])
  await tick(request, at + 48 * 60 * MINUTE)
  expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual(["Once"])
})

test("one id answers across edits over REST, MCP and the CLI, and a wait on it ends when the edited copy publishes", async ({ request, baseURL }) => {
  const handle = unique("surface")
  const channel = await connectFake(request, handle)
  const due = later(60)
  const post = await createPost(request, "Zero")
  const { id } = (await schedule(request, post.id, [channel.id], due)).publications[0]!
  const { key } = await json(await request.post("/v1/api-keys", { data: { name: handle } }), CreatedKey)
  const client = new Client({ name: "e2e", version: "1" })
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key}` } } }))

  const mcp = async (name: string, args: NonNullable<Parameters<typeof client.callTool>[0]["arguments"]>) => {
    const answer = Schema.decodeUnknownSync(Schema.Struct({ content: Schema.Array(Schema.Struct({ text: Schema.String })) }))(await client.callTool({ name, arguments: args }))

    return JSON.parse(answer.content[0]!.text)
  }

  const cli = async (...args: Array<string>) => {
    const { code, stdout, stderr } = await runCli(args, { JPOST_URL: baseURL!, JPOST_API_KEY: key })
    expect(code, stderr).toBe(0)

    return JSON.parse(stdout)
  }

  const ids = (answer: { readonly publications: ReadonlyArray<{ readonly id: string; readonly state: string }> }) => answer.publications.map((p) => [p.id, p.state])
  const waiting = request.post("/v1/publications/wait", { data: { ids: [id], timeoutMs: 25_000 }, timeout: 40_000 })
  expect(ids(await edit(request, post.id, { body: "One" }))).toEqual([[id, "scheduled"]])
  expect(ids(await mcp("patch_post", { postId: post.id, body: "Two", expectedRevision: post.revision + 1 }))).toEqual([[id, "scheduled"]])
  expect(ids(await mcp("schedule_post", { postId: post.id, channelIds: [channel.id], dueAt: due + MINUTE }))).toEqual([[id, "scheduled"]])
  const { revision } = await json(await request.get(`/v1/posts/${post.id}`), Post)
  expect(ids(await cli("posts", "update", post.id, "Three", "--expected-revision", String(revision)))).toEqual([[id, "scheduled"]])
  expect(ids(await cli("posts", "schedule", post.id, "--channel", channel.id, "--at", new Date(due).toISOString()))).toEqual([[id, "scheduled"]])

  const rest = await json(await request.get(`/v1/publications?channelId=${channel.id}`), Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String, dueAt: Schema.Finite })))
  expect(rest).toEqual([{ id, text: "Three", dueAt: due }])
  expect((await mcp("list_publications", { channelId: channel.id })).map((p: { id: string; text: string }) => [p.id, p.text])).toEqual([[id, "Three"]])
  expect((await cli("publications", "list", "--channel", channel.id)).map((p: { id: string; text: string }) => [p.id, p.text])).toEqual([[id, "Three"]])

  await tick(request, due)
  expect(await (await waiting).json()).toMatchObject({ done: true, publications: [{ id, state: "published" }] })
  expect((await mcp("wait_for_publications", { ids: [id] })).publications).toMatchObject([{ id, state: "published" }])
  await client.close()
})

/** Registers a webhook endpoint and returns how to read the events it got. */
const listen = async (request: APIRequestContext) => {
  const name = unique("hook")
  const hook = await request.post("/v1/webhooks", { data: { url: `${FAKE()}/__webhook/${name}` } })
  expect(hook.ok(), await hook.text()).toBe(true)
  await json(hook, WebhookEndpoint)
  const Hits = Schema.Struct({ hits: Schema.Array(Schema.Struct({ body: Schema.String })) })

  return async () => (await json(await request.get(`${FAKE()}/__webhook-hits/${name}`), Hits)).hits.map((h) => JSON.parse(h.body))
}

test("post.scheduled names the same id again with its new time, and the publish event follows once", async ({ request }) => {
  const events = await listen(request)
  const channel = await connectFake(request, unique("hooked"))
  const post = await createPost(request, "Hooked")
  const [first, second] = [later(60), later(120)]
  const { id } = (await schedule(request, post.id, [channel.id], first)).publications[0]!
  await expect.poll(async () => (await events()).length).toBe(1)
  await schedule(request, post.id, [channel.id], second)
  await expect.poll(async () => (await events()).length).toBe(2)
  await tick(request, second)
  await expect.poll(async () => (await events()).map((e) => e.type)).toEqual(["post.scheduled", "post.scheduled", "publication.published"])
  const [one, two, published] = await events()
  expect([one, two].map((e) => e.data.publications.map((p: { id: string; dueAt: number }) => [p.id, p.dueAt]))).toEqual([[[id, first]], [[id, second]]])
  expect(one.id).not.toBe(two.id)
  expect(published.data.publicationId).toBe(id)
})

test("moves sent at once each get an event with their own time, and the events sort into the order the moves happened", async ({ request }) => {
  const events = await listen(request)
  const channel = await connectFake(request, unique("burst"))
  const post = await createPost(request, "Moved often")
  const times = Array.from({ length: 12 }, (_, i) => later(60 + i))

  const move = async (dueAt: number): Promise<void> => {
    const { status } = await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id], dueAt } }).then((r) => ({ status: r.status() }))

    if (status === 409) return move(dueAt)
    expect(status).toBe(200)
  }

  await Promise.all(times.map(move))
  await expect.poll(async () => (await events()).length).toBe(times.length)
  const sorted = (await events()).toSorted((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1)).map((e) => e.data.publications[0].dueAt)
  expect(sorted.toSorted((a, b) => a - b)).toEqual(times)
  expect(rowsOf(post.id).map((r) => r.due_at)).toEqual([sorted.at(-1)])
})

test("every save that committed says so, however closely another follows", async ({ request }) => {
  const channel = await connectFake(request, unique("close"))
  const post = await createPost(request, "Start")
  await schedule(request, post.id, [channel.id], later(60))

  const answers = await Promise.all(Array.from({ length: 24 }, async (_, i) => {
    await new Promise((resolve) => setTimeout(resolve, i * 10))

    return (await request.patch(`/v1/posts/${post.id}`, { data: { body: `Save ${i}` } })).status()
  }))

  expect(answers.filter((status) => status !== 200 && status !== 409)).toEqual([])
  const { revision } = await json(await request.get(`/v1/posts/${post.id}`), Post)
  expect(answers.filter((status) => status === 200)).toHaveLength(revision - post.revision)
})

test("History shows no cancelled copy after an edit and a reschedule", async ({ page, request }) => {
  const marker = unique("clean")
  const channel = await connectFake(request, marker)
  const post = await createPost(request, `Before ${marker}`)
  await schedule(request, post.id, [channel.id], later(60))
  await edit(request, post.id, { body: `After ${marker}` })
  await schedule(request, post.id, [channel.id])
  const [copy, ...left] = rowsOf(post.id)
  expect(left).toEqual([])
  await untilState(request, copy!.id, ["published"])
  await page.goto("/history")
  await page.getByRole("searchbox", { name: "Search history" }).fill(marker)
  await expect(page.getByTestId("publication")).toHaveCount(1)
  await expect(page.getByTestId("publication")).toHaveAttribute("data-state", "published")
  await expect(page.getByTestId("publication")).toContainText(`After ${marker}`)
  await expect(page.getByTestId("count-cancelled")).toHaveText("0")
})

test("a file an edit takes out of a waiting copy is collected, and the one it puts in is kept", async ({ request }) => {
  const channel = await connectFake(request, unique("media"))
  const facts = { width: 640, height: 360, durationMs: 3000 }
  const [out, kept] = [await uploadVideo(request, CLIP_MP4, facts), await uploadVideo(request, CLIP_MP4, facts)]
  const post = await createPost(request, "With a clip", [{ assetId: out.id, alt: "Old" }])
  await schedule(request, post.id, [channel.id], Date.now() + 60 * 24 * 60 * MINUTE)
  await edit(request, post.id, { media: [{ assetId: kept.id, alt: "New" }] })
  localDb().setSweep(null)
  await maintenance(request, Date.now() + 8 * 24 * 60 * MINUTE)
  const status = async (media: Media) => (await request.get(`/v1/media/${media.id}`)).status()
  await expect.poll(() => status(out), { timeout: 60_000 }).toBe(404)
  expect(await status(kept)).toBe(200)
})

test("an approved post that is edited waits for approval again, in the same copy", async ({ request }) => {
  const handle = unique("held")
  const channel = await connectFake(request, handle)
  const due = later(60)
  const post = await json(await request.post("/v1/posts", { data: { body: "Approved words", needsApproval: true } }), Post)
  const { id } = (await schedule(request, post.id, [channel.id], due)).publications[0]!
  localDb().sql(`UPDATE post SET review_state = 'approved' WHERE id = '${post.id}'`)
  const edited = await edit(request, post.id, { body: "New words" })
  expect(edited.publications.map((p) => p.id)).toEqual([id])
  await tick(request, due)
  expect((await publication(request, id)).state).toBe("scheduled")
  localDb().sql(`UPDATE post SET review_state = 'approved' WHERE id = '${post.id}'`)
  await tick(request, due)
  await untilState(request, id, ["published"])
  expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual(["New words"])
})

for (const [view, width, path, selector] of [["Calendar", 1440, "/calendar/week", "[data-testid=calendar-post]"], ["Agenda", 390, "/agenda", "[data-testid=agenda-row]"]] as const) {
  test(`an open ${view} at ${width} shows a moved post once in every frame`, async ({ page, request }) => {
    const handle = unique("frames")
    const channel = await connectFake(request, handle)
    const post = await createPost(request, `Moved ${handle}`)
    // Both times are later on one local day, so neither view drops the post for leaving its range.
    const noon = new Date()
    noon.setDate(noon.getDate() + 1)
    noon.setHours(12, 0, 0, 0)
    const { id } = (await schedule(request, post.id, [channel.id], noon.getTime())).publications[0]!
    await page.setViewportSize({ width, height: 900 })
    await page.goto(path)
    const shown = page.locator(selector).filter({ hasText: handle })

    // A Sunday's tomorrow is in the next week.
    if (view === "Calendar" && noon.getDay() === 1) await page.getByRole("button", { name: "Next" }).click()
    await expect(shown).toHaveCount(1)
    await expect(shown).toContainText("12:00")
    await page.screenshot({ path: test.info().outputPath(`${view}-${width}-before.png`) })

    await page.evaluate(([css, text]) => {
      const drawn: Window["__drawn"] = { frames: 0, counts: [] }
      window.__drawn = drawn

      // Every frame, because a card drawn twice or not at all for one frame is what this looks for. It ends with the page.
      const look = () => {
        const count = [...document.querySelectorAll(css!)].filter((el) => el.textContent.includes(text!)).length
        drawn.frames++

        if (!drawn.counts.includes(count)) drawn.counts.push(count)
        requestAnimationFrame(look)
      }

      look()
    }, [selector, handle])
    const moved = await schedule(request, post.id, [channel.id], noon.getTime() + 3 * 60 * MINUTE)
    expect(moved.publications.map((p) => p.id)).toEqual([id])
    await expect(shown).toContainText("15:00")
    await edit(request, post.id, { body: `Moved and edited ${handle}` })
    await expect(shown).toContainText("Moved and edited")
    await page.screenshot({ path: test.info().outputPath(`${view}-${width}-after.png`) })
    const drawn = await page.evaluate(() => window.__drawn)
    expect(drawn.frames).toBeGreaterThan(5)
    expect(drawn.counts).toEqual([1])
  })
}
