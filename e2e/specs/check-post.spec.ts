/**
 * Failure modes:
 * - dry-run channel validation drifts from the validation used by a real schedule
 * - X weighted length, Instagram media requirements, or TikTok settings are missed
 * - attached notes are omitted from the checked/final text
 * - one invalid target hides another, or valid multi-channel text changes
 * - checking a post writes a post or publication, or a past schedule is accepted
 */
import { expect, test } from "../support.ts"
import { Schema } from "effect"
import { Invalid, Post } from "../../packages/domain/src/api.ts"
import { connectVia } from "../oauth.ts"
import { connectFake, json, unique } from "../support.ts"

/**
 * What a write would change, read so it does not depend on how many posts the shared workspace already holds (a capped
 * list stops growing once it is full): the newest post, and the copies headed to this test's own accounts.
 */
const counts = async (request: Parameters<typeof connectFake>[0], channelIds: ReadonlyArray<string>) => {
  const [newest] = await json(await request.get("/v1/posts?limit=1"), Schema.Array(Post))
  const publications = await json(await request.get("/v1/publications?limit=500"), Schema.Array(Schema.Struct({ channelId: Schema.String })))

  return [newest?.id ?? null, publications.filter((p) => channelIds.includes(p.channelId)).length] as const
}

const CheckResult = Schema.Struct({
  channels: Schema.Array(Schema.Struct({ channelId: Schema.String, problems: Schema.Array(Schema.String) })),
  problems: Schema.Record(Schema.String, Schema.Array(Schema.String)),
})

test("check_post matches scheduling validation without writing", async ({ request }) => {
  const fakeA = await connectFake(request, unique("check-a"))
  const fakeB = await connectFake(request, unique("check-b"))
  const xId = await connectVia(request, "x", unique("check-x"))
  const instagramId = await connectVia(request, "instagram", unique("check-ig"))
  const tiktokId = await connectVia(request, "tiktok", unique("check-tt"))
  const mine = [fakeA.id, fakeB.id, xId, instagramId, tiktokId]

  const cases = [
    { name: "X weighted limit", input: { body: "x".repeat(281), schedule: { channelIds: [xId] } }, field: xId },
    { name: "Instagram media requirement", input: { body: "Image post", schedule: { channelIds: [instagramId] } }, field: instagramId },
    { name: "TikTok settings", input: { body: "Video post", schedule: { channelIds: [tiktokId] } }, field: tiktokId },
    { name: "past schedule", input: { body: "Past", schedule: { channelIds: [fakeA.id], dueAt: Date.now() - 60_000 } }, field: "schedule" },
  ]

  for (const item of cases) {
    const before = await counts(request, mine)
    const checked = await request.post("/v1/posts/check", { data: item.input })
    expect(checked.ok(), await checked.text()).toBe(true)
    const result = await json(checked, CheckResult)
    const messages = result.problems[item.field]!
    expect(messages.length, item.name).toBeGreaterThan(0)

    if (item.field !== "schedule") expect(result.channels.find((channel) => channel.channelId === item.field)?.problems).toEqual(messages)

    const saved = await request.post("/v1/posts", { data: item.input })
    expect(saved.status(), item.name).toBe(422)
    const error = await json(saved, Invalid)
    expect(error.problems?.[item.field]).toEqual(messages)
    expect(await counts(request, mine)).toEqual(before)
  }

  const withNotes = {
    body: "Base",
    notes: [{ id: "n1", name: "Extra", text: "appendix" }],
    attachedNotes: ["n1"],
    schedule: { channelIds: [fakeA.id, fakeB.id] },
  }

  const before = await counts(request, mine)

  const valid = await json(await request.post("/v1/posts/check", { data: withNotes }), Schema.Struct({
    channels: Schema.Array(Schema.Struct({ channelId: Schema.String, network: Schema.String, text: Schema.String, length: Schema.Finite, limit: Schema.Finite, problems: Schema.Array(Schema.String) })),
    problems: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  }))

  expect(valid.channels.map((channel) => channel.text)).toEqual(["Base\n\nappendix", "Base\n\nappendix"])
  expect(valid.channels.map((channel) => channel.problems)).toEqual([[], []])
  expect(valid.problems).toEqual({})
  expect(await counts(request, mine)).toEqual(before)

  const posted = await json(await request.post("/v1/posts", { data: withNotes }), Post)
  expect(posted.publications.map((publication) => publication.text)).toEqual(["Base\n\nappendix", "Base\n\nappendix"])
  expect(await counts(request, mine)).toEqual([posted.id, before[1] + 2])
})
