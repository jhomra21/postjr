# MCP authorization

Add your instance's URL to an MCP client:

```sh
claude mcp add --transport http postjr https://your-instance.example/mcp
```

The client discovers authorization from a 401, registers itself, and opens PostJr in a browser. Sign in and approve the named app's access to your workspace. The consent page also shows the callback host, since an app chooses its own display name. Deny returns `access_denied`. Settings lists connected agent apps beside API keys. Revoke stops both access and refresh tokens on the next call.

API keys keep their existing behavior. Cookies never authorize `/mcp`. OAuth tokens resolve through `caller.ts`, and tools still call the same in-process API as other clients. An agent cannot manage API keys or its own consent using a bearer token.

## Provider and specification

Checked against MCP's latest dated revision, [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), on 2026-11-10. Authorization uses OAuth 2.1 authorization code with S256 PKCE, RFC 8707 resource indicators, RFC 9207 issuer responses, RFC 9728 resource discovery, RFC 8414 server discovery, and RFC 7591 registration.

Better Auth 1.7.17 has no core `better-auth/plugins` MCP or OIDC provider export. The separate, exactly pinned `@better-auth/mcp@1.7.17` composes `@better-auth/oauth-provider@1.7.17`. Its installed source confirms code consumption, PKCE, signed consent requests, resource binding, hashed token storage, strict refresh rotation, and the schema. PostJr uses that implementation rather than building an authorization server.

The provider's supported `disableJwtPlugin` option issues opaque resource-bound tokens. PostJr checks their hashed database records directly, so revocation takes effect immediately without a JWKS request or a JWT revocation cache. No JWT plugin, signing-key migration, or external authorization service is needed.

The current MCP spec recommends Client ID Metadata Documents and retains DCR as a deprecated compatibility option. This instance supports DCR only and does not advertise CIMD support. Better Auth's CIMD plugin requires a DNS-pinned, special-use-address-filtered transport for metadata and JWKS fetches. Workers `fetch` cannot pin a resolved address to the connection. A plain HTTPS fetch would not satisfy that security contract.

## Endpoints

Paths below are relative to `APP_URL`. The issuer is `<APP_URL>/api/auth`, and the only resource is `<APP_URL>/mcp`.

| Purpose | Endpoint |
| --- | --- |
| Protected resource metadata | `/.well-known/oauth-protected-resource`, also `/.well-known/oauth-protected-resource/mcp` |
| Authorization server metadata | `/.well-known/oauth-authorization-server/api/auth`, also `/api/auth/.well-known/oauth-authorization-server` and the bare `/.well-known/oauth-authorization-server` |
| Registration | `POST /api/auth/oauth2/register` |
| Authorization | `GET /api/auth/oauth2/authorize` |
| Code exchange and refresh | `POST /api/auth/oauth2/token` |
| Token revocation | `POST /api/auth/oauth2/revoke` |
| Browser sign-in | `/agent-sign-in` |
| Browser consent | `/agent-consent`, verified details at `GET /api/agent-consent` |
| Consent decision | `POST /api/auth/oauth2/consent` |
| Connected apps | `GET /api/auth/oauth2/get-consents` |
| Revoke connected app | `POST /api/auth/oauth2/delete-consent` |

`/mcp` challenges include `resource_metadata` and `scope="mcp offline_access"`, and both metadata documents advertise both scopes. ChatGPT requests exactly the scopes the resource names; with `mcp` alone it got no refresh token and asked to reconnect every five minutes. Better Auth leaves `offline_access` out of the resource metadata, so the Worker adds it back. Clients should send the canonical resource in authorization, code exchange, and refresh requests; a request with no resource (Codex CLI sends none) is treated as asking for `/mcp`, the only resource, and any other value is refused. Registration allows HTTPS callbacks, or HTTP callbacks on exactly `localhost` or `127.0.0.1` with any registered port. Every callback must exactly match a registered string, including its port and path. Fragments, URL credentials, other cleartext hosts, and custom schemes are refused.

## Tokens and persistence

- Access tokens last 1 hour. They are opaque and looked up in D1 on every call, so a revoked one stops working at once.
- Refresh tokens last 30 days and rotate on every use. There is no overlap window. Reusing a consumed refresh token invalidates the client's token family.
- Authorization codes and signed browser requests last 120 seconds. Codes are single-use.
- Scopes are `mcp` and `offline_access`. The latter permits refresh while the browser is closed.
- SHA-256 hashes of opaque access tokens, refresh tokens, and authorization codes are stored in D1, never their plaintext. Refresh-response recovery is disabled.
- The daily maintenance run deletes access tokens a day after they expire, and refresh tokens once expired or 7 days after rotation (`apps/worker/src/oauth-token-cleanup.ts`). A consumed refresh token reused after its row is gone is refused, but no longer invalidates the family. Each grant's newest token of both kinds stays, since Settings reads the last use from it. One run deletes at most 15,000 rows per table.
- Consent and token records carry the workspace ID as `referenceId`. Each call checks owner membership, consent, token expiry and revocation, client status, scope, and the `/mcp` audience. Access tokens do not depend on the browser session remaining alive. Tokens for another audience are refused.

Migration `0020_mcp_oauth.sql` adds seven provider tables and their indexes. A consent-deletion trigger removes access and refresh tokens atomically. Insertion triggers prevent an in-flight refresh from rebuilding tokens after revocation. Password reset/change and revoke-all-sessions clear OAuth consent and credentials. The provider revokes session-bound access tokens on individual sign-out while preserving `offline_access` refresh tokens; account deletion cascades through provider user foreign keys.

## Registration limits

Registration allows at most 128 callback URLs (Factory Droid registers 110), each at most 2,048 characters. The serialized registration metadata must fit in 32 KiB. With the 1,000-client ceiling, registration metadata takes about 32 MiB at most, rather than allowing 1,000 arbitrarily large rows. Better Auth's database rate limiter allows ten registration requests per hour per Cloudflare connecting IP, including invalid requests. That permits reconnects and retries without allowing one address to register continuously.

An atomic D1 insertion trigger caps the whole instance at 1,000 client registrations, including concurrent requests from different IPs. This is a ceiling, not an estimate based on request rate. Registration reclaims clients older than 24 hours only if they have no consent or token records. Approved apps are never evicted to make room for strangers. A full instance responds with 429; the cap is intended for a personal publishing instance, not a public identity provider.

## Verification

`e2e/specs/mcp-oauth.spec.ts` lists the failure modes before its implementation. It uses the official MCP SDK's OAuth provider support and real browser sign-in and consent, then creates and publishes a post through MCP. It also checks refresh rotation and replay, Settings revocation, denied and forged consent, PKCE and redirect failures, resource binding, hashed storage, expiry, workspace isolation, registration limits, API key compatibility, and cookie refusal. Local storage checks have no production endpoint. Screenshots are written through `designShot` to `docs/design/round-2/built/mcp-oauth/`.

The instance owner still needs to deploy the code and migration when ready. No new OAuth app credentials or changes to GitHub, Google, or publishing-provider settings are required.

### Failure-mode coverage

All tests below are in `e2e/specs/mcp-oauth.spec.ts`; their full names begin with the text shown.

| Failure mode | Test |
| --- | --- |
| Missing discovery, unusable metadata, or a default client omitting refresh scope | `OAuth discovery, real consent, official SDK tools, refresh, and Settings revoke` |
| Unsafe redirects or unbounded anonymous registration | `OAuth registration accepts HTTPS...`; `OAuth registration enforces...`; `OAuth bounds DCR...` |
| Substituted redirect, missing/plain PKCE, or wrong authorization resource | `OAuth rejects redirect substitution...` |
| Lost sign-in request or misleading consent details | `OAuth signed-out clients resume...`; `OAuth discovery, real consent...` |
| Deny grants access, or a forged query bypasses approval | `OAuth rejects redirect substitution...`; `OAuth signed-out clients resume...` |
| Code exchange accepts a wrong verifier, redirect or resource, or code replay | `OAuth exchanges bind code...` |
| Token crosses workspaces/audiences, or tools cannot create and publish | `OAuth stores only hashes...`; `OAuth discovery, real consent...` |
| Refresh fails to rotate, permits replay or widens the resource | `OAuth exchanges bind code...` |
| Revoke leaves credentials usable, or late issuance rebuilds a connection | `OAuth discovery, real consent...`; `OAuth stores only hashes...` checks both insertion fences |
| API keys regress, cookies authorize MCP, or bearer tokens manage credentials | `OAuth discovery, real consent...`; existing `agents.spec.ts` and `api-keys.spec.ts` |
| Expired tokens work, or storage contains plaintext credentials | `OAuth stores only hashes...` |
| Daily cleanup removes a live token, reuse detection or an agent's last use, or leaves dead tokens | `OAuth daily cleanup deletes dead tokens...` |
