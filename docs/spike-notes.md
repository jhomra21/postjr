# Milestone 0 spike notes

Checked on 4 November 2026 with the versions pinned in docs/implementation-plan.md.

## Local runtime

`alchemy dev` runs the whole stack locally with no Cloudflare login:

- D1 applies `apps/worker/migrations/*.sql` on start and records them in `__alchemy_migrations`.
- R2, the Images binding (backed by Sharp) and the publish queue with its consumer all work.
- The cron fires every minute on its own. `GET /cdn-cgi/handler/scheduled?cron=*+*+*+*+*&time=<ms>` fires it on demand, and `time` becomes `controller.scheduledTime`.
- A local Worker can `fetch` a server on 127.0.0.1, which is how the e2e suite reaches the fake network.
- State lives in `.alchemy/local/` under the directory `alchemy dev` runs in. The e2e suite runs it from `e2e/.state` so tests never touch dev data.
- The Worker answers HTTP about half a second before the queue consumer registers, and the local queue broker drops messages sent in that gap. The e2e suite waits for the `Done:` log line before sending anything. Real Cloudflare Queues keep such messages.
- Two `alchemy dev` processes with the same stage share local queue names and steal each other's messages. Each instance needs its own stage.

wrangler is not used. One stack file serves dev, e2e and deploy.

## Worker shape

- Alchemy's async Worker form (`main`, `env`, `crons`, `assets`) keeps application code free of Alchemy imports. Bindings are typed by hand in `apps/worker/src/env.ts` and read through `import { env } from "cloudflare:workers"`.
- `compatibility.date` 2026-10-01 already includes `nodejs_compat`; adding the flag again is rejected.
- Static assets with `notFoundHandling: "single-page-application"` and `runWorkerFirst: ["/api/*", "/v1/*", "/mcp"]` serve the SPA and route API calls and OAuth callbacks to the Worker.

## Effect 4

- `HttpRouter.toWebHandler(HttpApiBuilder.layer(Api).pipe(..., Layer.provide(HttpServer.layerServices)))` built at module scope serves the API in workerd.
- Services are read with `yield*`; there is no `.asEffect()`. Errors are `Schema.TaggedError` classes with an `httpApiStatus` annotation. Handlers can return a raw `HttpServerResponse`, which the OAuth callback uses for its redirect.

## Better Auth

- `betterAuth({ database: env.DB })` works with no adapter package. The schema in `migrations/0001_auth.sql` comes from `bun run --cwd apps/worker auth:schema`.
- Registration is open. Every account gets a private workspace. Better Auth 1.7.17 refuses implicit social linking to an unverified local account with `account_not_linked`. J-Post sends no verification mail, so password accounts remain unverified.
- The first deploy's password hash used 112–121 ms of CPU against the Free plan's 10 ms budget. Password clients now derive a 256-bit PBKDF2-HMAC-SHA256 key with 600,000 iterations in WebCrypto. The Worker stores a `jp1$` HMAC under an HKDF-derived pepper. The browser and API test helpers share the derivation module. Production sign-in CPU after the change: 34 ms on a fresh isolate, 14 ms warm.
- Workerd exposes `crypto.subtle.timingSafeEqual` without `nodejs_compat`, as documented at https://developers.cloudflare.com/workers/runtime-apis/web-crypto/#timingsafeequal. The Worker uses it for password verification. The combined Bun/DOM TypeScript globals omit the extension, so the call has a narrow type assertion.
- Better Auth 1.7.17's `dist/api/routes/sign-up.mjs` hashes before creating a user and lets an `APIError` retain its status and message. `dist/api/routes/sign-in.mjs` hashes for missing accounts and returns 401 on a false verification result. A before hook rejects malformed sign-ins uniformly before either branch; malformed sign-ups return a readable 400. The hash callback independently refuses malformed keys.
- `@better-auth/passkey` 1.7.17 matches Better Auth. Its peers require Better Auth/core `^1.7.17`, better-call `1.4.5`, better-fetch `1.3.3`, nanostores `^1.0.1` and Better Auth utils `^0.4.2 || ^0.5.0`; Bun resolves them with the existing auth dependencies. The installed plugin types confirm `rpID`, `rpName` and `origin`. The auth CLI generated a temporary SQLite schema; only its passkey table and two indexes went into `0004_passkey.sql`. `0001_auth.sql` is unchanged.
- The client-derived key is replayable and must be treated as a password. HTTPS and rate limits remain required. A database-only leak lacks the pepper; a database-plus-pepper leak still requires PBKDF2 to guess passwords. The browser enforces the raw eight-character minimum because the Worker cannot inspect it. Keep the origin and Better Auth secret stable, since both affect password sign-in.
- Better Auth's current documentation was checked on 4 November 2026 at https://better-auth.com/docs/authentication/email-password, https://better-auth.com/docs/reference/options#emailandpassword and https://better-auth.com/docs/reference/security#password-hashing. It documents `emailAndPassword.password.hash(password)` and `verify({ hash, password })`, defaults to server-side scrypt, and shows server-side Argon2id as a custom example. Browser PBKDF2 plus server HMAC is J-Post's choice, not a Better Auth recommendation. The installed 1.7.17 `dist/context/create-context.mjs` lines 182–187 confirm the callbacks replace the defaults and use the configured length limits.
- `better-auth/solid` targets Solid 1. The web app reads the framework-neutral session atom instead (`apps/web/src/session.ts`).

## Solid 2 RC

- JSX types come from `@solidjs/web`; `solid-js` has no `JSX` export.
- The router takes routes as config and the root layout as a render-prop child of the router instance. Links are plain `<a>` elements.
- `<img alt="">` has no `img` role, which matters for test locators.
- Tailwind 4 custom classes must be declared with `@utility` to be usable in `@apply`.

## MCP

The first version hand-wrote the protocol, on the assumption that the official SDK's ajv validator (which compiles code with `new Function`) could not run on Workers. That was wrong for the current SDK: `@modelcontextprotocol/server` 2.4.0 picks a validator built on `@cfworker/json-schema` under the `workerd` export condition, which generates no code. The hand-written server also broke the official v2 client: Effect turns `Schema.Struct({})` into `{"not":{"type":"null"}}`, which the client rejects, and it had no `server/discover`.

`apps/worker/src/mcp.ts` now uses Cloudflare's `createMcpHandler` from `agents/mcp/server` (agents 0.33.0), stateless with no Durable Object. The caller resolved from the API key reaches tools as `authInfo.extra.caller`. Effect Schemas work as tool inputs through `Schema.toStandardJSONSchemaV1(Schema.toStandardSchemaV1(schema))`. The bundle grows by about 62 KB gzipped.

## Concurrency and live updates

- Effect 4.1.2 has no keyed semaphore; `PartitionedSemaphore` shares permits fairly across keys and does not serialize one key. An in-memory semaphore covers one isolate only. A lease row in D1 is the cross-isolate lock.
- The local queue broker dispatches one batch at a time; production Queues runs batches concurrently. Specs keep their assertions within what one local batch can show.
- A Durable Object with hibernating WebSockets delivered an RPC notify from the queue consumer to open sockets in 1 to 3 ms locally, kept sockets across hibernation, and answered pings without waking. Server-Sent Events also worked but keep the object awake.
- `alchemy dev` leaves `workerd` running when it is stopped with SIGTERM or SIGINT. The e2e start script stops the whole process tree.
- Better Auth rate-limits email sign-in to 3 attempts per 10 seconds, so repeating the sign-in spec quickly returns 429. That is the limiter working.

## Not checked yet

These need real accounts or a Cloudflare login:

- Deploying with `bun run deploy`.
- Publishing to real Bluesky and Mastodon accounts (`bun run live bluesky|mastodon`).
- Mastodon's one-hour `Idempotency-Key` replay, which reconciliation relies on inside that window.
