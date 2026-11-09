/**
 * What a network answers with HTTP 200 is read through the schema of the
 * documented answer; a body that does not fit is the adapter's declared error.
 *
 * Failure modes guarded against:
 * - a 200 whose body is `null` crashes the adapter (TypeError reading `did`), so the owner sees a 500 and no reason
 * - a 200 whose body lacks the tokens is taken for a session: a channel with undefined credentials is stored
 * - the failure names no network answer, so the owner cannot tell a broken server from a wrong password
 */
import { ConnectFailed } from "../../packages/domain/src/api.ts"
import { expect, FAKE, json, test } from "../support.ts"

for (const identifier of ["null-session", "partial-session"]) {
  test(`Bluesky connect refuses a 200 that is no session (${identifier})`, async ({ request }) => {
    const before = await (await request.get("/v1/channels")).json()
    const response = await request.post("/v1/channels/bluesky", { data: { identifier, appPassword: "app-password", service: FAKE() } })
    expect(response.status(), await response.text()).toBe(400)
    expect((await json(response, ConnectFailed)).message).toContain("Unreadable response from provider (200)")
    expect(await (await request.get("/v1/channels")).json()).toEqual(before)
  })
}
