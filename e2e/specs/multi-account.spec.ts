/**
 * Several accounts on one network in one workspace, through the fake network
 * and J-Post's real X adapter against the fake X (e2e/fake/x.ts), whose
 * consent page signs in whichever handle is typed, as a browser signed in to
 * another account would.
 *
 * Failure modes guarded against:
 * - a second account on a network replaces the first instead of becoming a second channel
 * - one post to two accounts on a network publishes to one of them, or twice to one
 * - a reconnect that signs in as another account silently adds it as a new channel, or overwrites the channel's account
 * - reconnecting the same account creates a duplicate instead of restoring the channel in place
 * - the Channels page cannot tell two accounts on a network apart, or does not say which account came back
 * - TikTok's consent screen, where Switch account is, is skipped for a returning owner
 */
import { expect, test, type APIRequestContext } from "../support.ts"
import { chooseNetwork, connectFake, createPost, fakePosts, schedule, tick, unique, untilState } from "../support.ts"

interface ChannelView {
  readonly id: string
  readonly network: string
  readonly handle: string
  readonly status: string
}

const channels = async (request: APIRequestContext) => (await (await request.get("/v1/channels")).json()) as Array<ChannelView>

/** Follows a consent URL with the fake's quick approval as `handle`, then J-Post's callback; answers where J-Post sent the browser. */
const approveAs = async (request: APIRequestContext, consentUrl: string, handle: string) => {
  const consent = new URL(consentUrl)
  consent.searchParams.set("__handle", handle)
  const approved = await request.get(consent.toString(), { maxRedirects: 0 })
  expect(approved.status()).toBe(302)
  const callback = new URL(approved.headers().location!)
  const done = await request.get(callback.pathname + callback.search, { maxRedirects: 0 })

  return new URL(done.headers().location!, "http://x").searchParams
}

const connectX = async (request: APIRequestContext, handle: string) => {
  const start = await request.post("/v1/channels/oauth/x/connect")
  expect(start.ok(), await start.text()).toBe(true)
  const back = await approveAs(request, ((await start.json()) as { url: string }).url, handle)
  expect(back.get("error")).toBeNull()

  return back.get("connected")!
}

const reconnectUrl = async (request: APIRequestContext, channelId: string) => {
  const start = await request.post(`/v1/channels/${channelId}/reconnect`)
  expect(start.ok(), await start.text()).toBe(true)

  return ((await start.json()) as { url: string }).url
}

test("two accounts on one network are two channels, and one post publishes once to each", async ({ request }) => {
  const [fa, fb, xa, xb] = [unique("fa"), unique("fb"), unique("xa"), unique("xb")]
  const fakeIds = [(await connectFake(request, fa)).id, (await connectFake(request, fb)).id]
  const xIds = [await connectX(request, xa), await connectX(request, xb)]
  const ids = [...fakeIds, ...xIds]
  expect(new Set(ids).size).toBe(4)
  const listed = await channels(request)
  expect(listed.filter((c) => xIds.includes(c.id)).map((c) => c.handle).sort()).toEqual([`@${xa}`, `@${xb}`].sort())

  const text = `One post, four accounts ${fa}`
  const post = await createPost(request, text)
  const due = Date.now() + 60 * 60_000
  const { publications } = await schedule(request, post.id, ids, due)
  expect(publications.map((p) => p.channelId).sort()).toEqual([...ids].sort())
  await tick(request, due)

  for (const p of publications) await untilState(request, p.id, ["published"])

  for (const handle of [fa, fb, xa, xb]) expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual([text])
})

test("a reconnect that signs in as another account changes nothing; the same account reconnects in place", async ({ request }) => {
  const [mine, other] = [unique("xmine"), unique("xother")]
  const id = await connectX(request, mine)
  const ours = async () => (await channels(request)).filter((c) => c.handle === `@${mine}` || c.handle === `@${other}`)
  const before = await ours()
  expect(before.map((c) => c.id)).toEqual([id])

  const wrong = await approveAs(request, await reconnectUrl(request, id), other)
  expect(wrong.get("error")).toBe(
    `You signed in to X as @${other}, not @${mine}. Nothing changed. X connects the account signed in on x.com in this browser. For another account, switch accounts or sign out on x.com first.`,
  )
  expect(wrong.get("reconnected")).toBeNull()
  expect(await ours()).toEqual(before)

  // The channel still holds its own account: a post goes to @mine, never to @other.
  const post = await createPost(request, `Still mine ${mine}`)
  const due = Date.now() + 60 * 60_000
  const publicationId = (await schedule(request, post.id, [id], due)).publications[0]!.id
  await tick(request, due)
  await untilState(request, publicationId, ["published"])
  expect(await fakePosts(request, mine)).toHaveLength(1)
  expect(await fakePosts(request, other)).toHaveLength(0)

  const same = await approveAs(request, await reconnectUrl(request, id), mine)
  expect(same.get("error")).toBeNull()
  expect(same.get("reconnected")).toBe(id)
  expect((await channels(request)).filter((c) => c.network === "x" && c.handle === `@${mine}`).map((c) => c.id)).toEqual([id])
})

test("the Channels page tells two accounts apart and says which account came back", async ({ page, request }) => {
  const [first, second] = [unique("xpage1"), unique("xpage2")]
  await connectX(request, first)
  await connectX(request, second)
  await page.goto("/channels")
  const row = (handle: string) => page.getByTestId("channel").filter({ hasText: `@${handle}` })
  await expect(page.getByTestId("channel").filter({ hasText: /@xpage/ })).toHaveCount(2)
  await chooseNetwork(page, "X")
  await expect(page.getByText("X connects the account signed in on x.com in this browser.")).toBeVisible()
  await page.keyboard.press("Escape")

  // A healthy account reconnects from its More menu; only a broken one gets the button on the card.
  const reconnect = async (handle: string) => {
    await row(handle).getByRole("button", { name: `More actions for @${handle}` }).click()
    await row(handle).getByRole("button", { name: "Reconnect" }).click()
  }

  // Reconnecting the first while the "browser" is signed in as the second.
  await reconnect(first)
  await page.getByLabel("X handle").fill(second)
  await page.getByRole("button", { name: "Approve" }).click()
  await expect(page.getByRole("alert")).toContainText(`You signed in to X as @${second}, not @${first}. Nothing changed.`)
  await expect(page.getByTestId("channel").filter({ hasText: `@${second}` })).toHaveCount(1)

  await reconnect(first)
  await page.getByLabel("X handle").fill(first)
  await page.getByRole("button", { name: "Approve" }).click()
  await expect(page.getByRole("status").filter({ hasText: "Reconnected" })).toHaveText(`Reconnected @${first} on X.`)
  await page.screenshot({ path: test.info().outputPath("two-x-accounts.png"), fullPage: true })
})

test("TikTok always shows its consent screen, where Switch account is", async ({ request }) => {
  const start = await request.post("/v1/channels/oauth/tiktok/connect")
  expect(start.ok(), await start.text()).toBe(true)
  expect(new URL(((await start.json()) as { url: string }).url).searchParams.get("disable_auto_auth")).toBe("1")
})
