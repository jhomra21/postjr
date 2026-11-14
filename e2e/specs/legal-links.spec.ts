/**
 * The public pages' links: Privacy, Terms and Deleting your data link to each other, and PostJr goes home.
 *
 * Failure modes guarded against:
 * - a link changes the address but the page stays the same (the app read the address only once, at load)
 * - signed in or not, a link from a public page leaves the person on the old page
 * - the PostJr link on a public page does not reach the app
 */
import { expect, ownerState, test } from "../support.ts"

for (const signedIn of [false, true]) {
  test(`the links on the public pages open each page, ${signedIn ? "signed in" : "signed out"}`, async ({ browser, baseURL }) => {
    const context = signedIn ? await browser.newContext({ baseURL, storageState: ownerState() }) : await browser.newContext({ baseURL })
    const page = await context.newPage()
    await page.goto("/terms")
    await expect(page.getByRole("heading", { level: 1, name: "Terms" })).toBeVisible()

    for (const [link, title, path] of [["Privacy", "Privacy", "/privacy"], ["Deleting your data", "Deleting your data", "/data-deletion"], ["Terms", "Terms", "/terms"]] as const) {
      await page.getByRole("link", { name: link, exact: true }).last().click()
      await expect(page).toHaveURL(new RegExp(`${path}$`))
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible()
    }

    await page.getByRole("link", { name: "PostJr", exact: true }).click()
    await expect(page.getByRole("heading", { level: 1, name: "Terms" })).toHaveCount(0)
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible()
    await context.close()
  })
}
