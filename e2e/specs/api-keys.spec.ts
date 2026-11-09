/**
 * API keys are managed only by a person signed in (the owner's rule): a key
 * cannot list, create or revoke keys, so a leaked key cannot mint more keys or
 * keep itself alive.
 *
 * Failure modes guarded against:
 * - an API key lists the workspace's keys, creates a key, or revokes one (its own included)
 * - the refusal is a 401 (which reads as a bad key) instead of 403 Forbidden
 * - the rule also locks out a signed-in session
 */
import { Schema } from "effect"
import { ApiKey, Forbidden } from "../../packages/domain/src/api.ts"
import { CreatedKey, expect, json, SIGNED_OUT, test, unique } from "../support.ts"

test("an API key gets 403 on listing, creating and revoking keys; a session manages them", async ({ playwright, request, baseURL }) => {
  const created = await json(await request.post("/v1/api-keys", { data: { name: unique("keyed") } }), CreatedKey)
  const keyed = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { authorization: `Bearer ${created.key}` } })

  try {
    for (const response of [
      await keyed.get("/v1/api-keys"),
      await keyed.post("/v1/api-keys", { data: { name: "minted by a key" } }),
      await keyed.delete(`/v1/api-keys/${created.id}`),
    ]) {
      expect(response.status()).toBe(403)
      expect((await json(response, Forbidden)).message).toBe("Manage API keys while signed in to J-Post, not with an API key.")
    }

    // The key still works for everything else, and nothing was minted or revoked.
    expect((await keyed.get("/v1/me")).ok()).toBe(true)
    const keys = await json(await request.get("/v1/api-keys"), Schema.Array(ApiKey))
    expect(keys.map((k) => k.name)).not.toContain("minted by a key")
    expect(keys.map((k) => k.id)).toContain(created.id)
    // A signed-in session still revokes it.
    expect((await request.delete(`/v1/api-keys/${created.id}`)).ok()).toBe(true)
    expect((await keyed.get("/v1/me")).status()).toBe(401)
  } finally {
    await keyed.dispose()
  }
})
