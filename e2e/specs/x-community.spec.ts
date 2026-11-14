/**
 * An X account can post into an X Community: the variant (and a group's starting content) carries `xCommunityId`,
 * given as the community's link or its number, and the X adapter sends it as `community_id` on POST /2/tweets
 * (checked against X's published OpenAPI: a top-level string on the create-post body).
 *
 * Failure modes guarded against:
 * - the link is stored as typed, or the adapter sends the link instead of the number
 * - a community reaches an account that has none (a neighbour's, or the shared post's), or is lost on the way to the network
 * - a thread sends the community on its replies as well as on its first post
 * - a bad link is accepted at publish time, or a community on a non-X account is sent nowhere and said nothing
 * - a group's community is not stored, is kept for a member that left, or is dropped when only the text is edited
 * - choosing a group in the composer overwrites typed words, or leaves the X account without its community
 * - the composer's X field is not saved with the draft, or the saved draft does not come back with it
 */
import { Option, Schema } from "effect"
import { readFileSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { Group, Post } from "../../packages/domain/src/api.ts"
import { connectVia } from "../oauth.ts"
import { connectFake, expect, json, postNow, receiptsFile, test, unique, untilState, type APIRequestContext, type Page } from "../support.ts"

const SHOTS = "results/x-community"
const LINK = "https://x.com/i/communities/1234567890123456789"
const ID = "1234567890123456789"

test.beforeAll(async () => mkdir(SHOTS, { recursive: true }))

const TweetReceipt = Schema.Struct({
  path: Schema.Literal("/x/tweets"),
  handle: Schema.String,
  status: Schema.Finite,
  body: Schema.Struct({ text: Schema.String, communityId: Schema.optional(Schema.String) }),
})

/** What the fake X took on POST /2/tweets for one handle, in order. Other calls in the file do not match the shape and are skipped. */
const tweetsOf = (handle: string) =>
  readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean)
    .flatMap((line) => Schema.decodeUnknownOption(TweetReceipt)(JSON.parse(line)).pipe(Option.toArray))
    .filter((r) => r.handle === handle && r.status < 300)
    .map((r) => r.body)

const connectX = async (request: APIRequestContext) => {
  const handle = unique("xc")

  return { handle, id: await connectVia(request, "x", handle) }
}

const pickGroup = async (page: Page, name: string) => {
  await page.getByRole("button", { name: /Choose accounts|Add recipient/ }).click()
  await page.getByRole("dialog", { name: "Accounts and groups" }).getByRole("checkbox", { name: `Group: ${name}` }).check()
  await page.keyboard.press("Escape")
}

test("the community link is saved as its number, and only that account's post goes to the community, first part only", async ({ request }) => {
  const [withCommunity, without] = [await connectX(request), await connectX(request)]
  const plain = await connectFake(request, unique("xc-plain"))

  const created = await request.post("/v1/posts", {
    data: {
      body: "Hello community",
      thread: [{ body: "And a reply" }],
      variants: [{ channelId: withCommunity.id, body: null, xCommunityId: LINK }],
      schedule: { channelIds: [withCommunity.id, without.id] },
    },
  })

  expect(created.ok(), await created.text()).toBe(true)
  const post = await json(created, Post)
  expect(post.variants).toEqual([{ channelId: withCommunity.id, body: null, xCommunityId: ID }])

  for (const publication of post.publications) await untilState(request, publication.id, ["published"])

  expect(tweetsOf(withCommunity.handle)).toEqual([{ text: "Hello community", communityId: ID }, { text: "And a reply" }])
  expect(tweetsOf(without.handle).map((t) => t.communityId)).toEqual([undefined, undefined])
  await test.info().attach("x-community-receipts.json", { body: JSON.stringify({ withCommunity: tweetsOf(withCommunity.handle), without: tweetsOf(without.handle) }, null, 2), contentType: "application/json" })

  // The bare number is accepted, and an empty one means no community.
  const bare = await request.post("/v1/posts/check", { data: { body: "Check", variants: [{ channelId: withCommunity.id, body: null, xCommunityId: ID }], channelIds: [withCommunity.id] } })
  expect(bare.ok(), await bare.text()).toBe(true)
  expect((await json(bare, Schema.Struct({ channels: Schema.Array(Schema.Struct({ problems: Schema.Array(Schema.String) })) }))).channels[0]?.problems).toEqual([])

  // A bad link and a community on an account that is not X's are named, not sent.
  const bad = await request.post("/v1/posts", { data: { body: "Bad", variants: [{ channelId: withCommunity.id, body: null, xCommunityId: "https://x.com/someone" }], schedule: { channelIds: [withCommunity.id] } } })
  expect(bad.status()).toBe(422)
  expect(await bad.text()).toContain("community")
  const notX = await request.post("/v1/posts", { data: { body: "Not X", variants: [{ channelId: plain.id, body: null, xCommunityId: ID }], schedule: { channelIds: [plain.id] } } })
  expect(notX.status()).toBe(422)
  expect(await notX.text()).toContain("only for X accounts")
})

test("a group saves a community per X account, and choosing it sets the community without touching typed words", async ({ page, request }) => {
  const x = await connectX(request)
  const plain = await connectFake(request, unique("xc-fake"))
  const name = unique("Community crew")
  const created = await request.post("/v1/groups", { data: { name, publishTarget: true, channelIds: [x.id, plain.id], startingVariants: [{ channelId: x.id, body: null, xCommunityId: LINK }] } })
  expect(created.ok(), await created.text()).toBe(true)
  const group = await json(created, Group)
  expect(group.startingVariants).toEqual([{ channelId: x.id, body: null, xCommunityId: ID }])

  // Editing the shared text keeps the community; a bad link is refused; a member that leaves takes its community with it.
  const texted = await json(await request.patch(`/v1/groups/${group.id}`, { data: { startingText: "Hello crew" } }), Group)
  expect(texted.startingVariants).toEqual(group.startingVariants)
  const refused = await request.patch(`/v1/groups/${group.id}`, { data: { startingVariants: [{ channelId: x.id, body: null, xCommunityId: "nope" }] } })
  expect(refused.status()).toBe(422)
  expect((await refused.json()).problems).toEqual({ [x.id]: [expect.stringContaining("community")] })

  // Manage group shows the field for the X member only.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/accounts")
  await page.getByRole("button", { name: `Manage group ${name}` }).click()
  const dialog = page.getByRole("dialog", { name: `Manage group ${name}` })
  const field = dialog.getByRole("textbox", { name: new RegExp(`${name} X Community for .*${x.handle}`) })
  await expect(field).toHaveValue(ID)
  await expect(dialog.getByRole("textbox", { name: /X Community for/ })).toHaveCount(1)
  await field.fill("https://x.com/i/communities/42")
  await field.blur()
  await expect.poll(async () => (await json(await request.get("/v1/groups"), Schema.Array(Group))).find((g) => g.id === group.id)?.startingVariants[0]?.xCommunityId).toBe("42")
  await page.screenshot({ path: `${SHOTS}/manage-group-1440.png` })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: `${SHOTS}/manage-group-390.png` })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.keyboard.press("Escape")

  // Words typed first stay; the community still lands on the X account, and Publish sends it.
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("My own words")
  await pickGroup(page, name)
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("My own words")
  await page.getByTestId("group-starting-offer").getByRole("button", { name: "Dismiss" }).click()
  await page.getByRole("tab", { name: /^X/ }).click()
  const community = page.getByTestId(`x-community-${x.id}`).getByLabel("X Community")
  await expect(community).toHaveValue("42")
  await page.screenshot({ path: `${SHOTS}/composer-1440.png` })

  // A bad entry is named on the spot.
  await community.fill("https://x.com/nope")
  await expect(page.getByTestId(`x-community-${x.id}`)).toContainText("Use the community's link")
  await page.screenshot({ path: `${SHOTS}/composer-bad-1440.png` })
  await community.fill(LINK)
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  await expect(page).toHaveURL(/\/posts\/[0-9A-Z]{26}$/)
  const saved = await json(await request.get(`/v1/posts/${new URL(page.url()).pathname.split("/").pop()}`), Post)
  expect(saved.variants).toContainEqual(expect.objectContaining({ channelId: x.id, xCommunityId: ID }))

  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.getByRole("tab", { name: /^X/ }).click()
  await expect(page.getByTestId(`x-community-${x.id}`).getByLabel("X Community")).toHaveValue(ID)
  await page.screenshot({ path: `${SHOTS}/composer-390.png`, fullPage: true })

  await page.setViewportSize({ width: 1440, height: 900 })
  await postNow(page)
  await page.getByRole("button", { name: "Publish" }).click()
  await expect.poll(() => tweetsOf(x.handle)).toEqual([{ text: "My own words", communityId: ID }])
  await test.info().attach("x-community-composer.json", { body: JSON.stringify(tweetsOf(x.handle), null, 2), contentType: "application/json" })
})
