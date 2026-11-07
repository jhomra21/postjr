/**
 * The composer's schedule time. The shared client checks a save against the
 * contract before sending it, so the composer catches a missing time itself.
 *
 * Failure modes guarded against:
 * - a cleared date sends nothing and shows the contract's wording ("Expected a finite number") instead of a plain request to choose a time
 * - a cleared date publishes now
 */
import { connectFake, expect, fakePosts, test, unique } from "../support.ts"

test("scheduling with the date cleared asks for a time and sends nothing", async ({ page, request }) => {
  const handle = unique("when")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Needs a time")
  await page.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await page.getByRole("radio", { name: "Schedule" }).check()
  await page.getByLabel("Publish at").fill("")
  const writes: Array<string> = []
  page.on("request", (r) => { if (["POST", "PATCH"].includes(r.method()) && new URL(r.url()).pathname.startsWith("/v1/posts")) writes.push(r.url()) })
  await page.getByRole("button", { name: "Schedule", exact: true }).click()
  await expect(page.getByRole("alert")).toHaveText("Choose a date and time to publish.")
  expect(writes).toEqual([])
  expect(await fakePosts(request, handle)).toHaveLength(0)
})
