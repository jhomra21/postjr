/**
 * The Dialog (apps/web/src/ui/dialog.tsx) on the platform's <dialog>, where
 * the app used window.confirm(): Accounts > Disconnect.
 *
 * Failure modes, listed before the checks were written:
 * - Disconnect removes the account with no confirmation, or the confirmation is a window.confirm the page cannot style
 * - the dialog opens without focus inside it, so the first Tab lands on the page behind
 * - Tab leaves the dialog: the page behind is not inert, or Tab past the last control hands focus to the browser instead of the first control
 * - Escape does nothing, or disconnects the account instead of keeping it
 * - after the dialog closes, focus is lost to <body> instead of returning to the Disconnect button
 * - the dialog has no accessible name or description (title and sentence not linked by aria-labelledby and aria-describedby)
 * - Keep disconnects, or Disconnect keeps, or disconnecting leaves the account's scheduled copy in place
 */
import { Schema } from "effect"
import { Channel } from "../../packages/domain/src/api.ts"
import { connectFake, createPost, expect, json, later, publication, schedule, test, unique, type APIRequestContext } from "../support.ts"

const handles = async (request: APIRequestContext) => (await json(await request.get("/v1/channels"), Schema.Array(Channel))).map((c) => c.handle)

test("Disconnect asks in a dialog that traps focus, closes on Escape and gives focus back", async ({ page, request }) => {
  const handle = unique("dlg")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, "Cancelled with the account")
  const { publications } = await schedule(request, post.id, [channel.id], later())
  await page.goto("/accounts")
  const row = page.getByTestId("channel").filter({ hasText: handle })
  await row.getByRole("button", { name: `More actions for ${handle}` }).click()
  const trigger = row.getByRole("button", { name: "Disconnect" })
  await trigger.click()
  const dialog = page.getByRole("alertdialog", { name: `Disconnect ${handle} on Test network?` })
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAccessibleDescription("1 scheduled copy will be cancelled. J-Post forgets its sign-in.")

  // Focus starts on Keep and cycles through the two buttons: the page behind is inert.
  const focused = () => dialog.evaluate((el) => (el.contains(document.activeElement) ? document.activeElement?.textContent : `outside: ${document.activeElement?.tagName}`))
  expect(await focused()).toBe("Keep")

  for (const expected of ["Disconnect", "Keep", "Disconnect"]) {
    await page.keyboard.press("Tab")
    expect(await focused()).toBe(expected)
  }

  await page.keyboard.press("Shift+Tab")
  expect(await focused()).toBe("Keep")
  await page.screenshot({ path: test.info().outputPath("dialog-disconnect.png") })

  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  await expect(row).toBeVisible()

  await trigger.click()
  await dialog.getByRole("button", { name: "Keep" }).click()
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  expect(await handles(request)).toContain(handle)

  await trigger.click()
  await dialog.getByRole("button", { name: "Disconnect" }).click()
  await expect(row).toHaveCount(0)
  await expect.poll(() => handles(request)).not.toContain(handle)
  expect((await publication(request, publications[0]!.id)).state).toBe("cancelled")
})
