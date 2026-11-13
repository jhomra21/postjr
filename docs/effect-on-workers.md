# Effect CPU cost on Cloudflare Workers

**Scope:** `effect@4.1.2`, the version in this checkout. The Worker runs on the Free plan. Effect is required for API and backend code.

## How Effect runs on Workers

| Pattern | Evidence and fit for PostJr |
| --- | --- |
| Build the HTTP handler once at module scope. | The Effect v4.1.2 `HttpRouter.toWebHandler` documentation includes this exact pattern. Its implementation calls `toWebHandlerLayerWith`, which starts one `Effect.runPromise` to build the layer and caches the handler; later requests reuse it. [HttpRouter docs/source](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/http/HttpRouter.ts) and [HttpEffect implementation](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/http/HttpEffect.ts). PostJr already does this in `apps/worker/src/http.ts`: `apiHandler` is module-scoped. Its layers and route handlers are not rebuilt for each fetch. |
| Reuse a runtime and memoized layers. | Effect v4 docs say `ManagedRuntime` builds its layer once on first use and retains a build failure. `HttpRouter.toWebHandler` retains a scope and layer context for the handler lifetime. A reusable runtime is relevant when repeatedly running effects with services; it is not automatically cheaper than `runPromise` for effects that require no services. [Effect v4 Runtime](https://effect.website/docs/v4/runtime/), [ManagedRuntime v4.1.2 source](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/ManagedRuntime.ts). |
| Build runtime at the Worker boundary, not a fresh layer on every request. | `effect-cf`'s current Worker integration uses `ManagedRuntime` and has a `makeFetchHandler` variant that caches a Worker instance in a `WeakMap` keyed by `env`. Its documentation warns that request-bound services belong in an event layer, not the cached base layer. This is Effect v4.1 compatible: the repository records an upgrade to Effect 4.1. [effect-cf README](https://github.com/danieljvdm/effect-cf), [Worker implementation](https://github.com/danieljvdm/effect-cf/blob/main/packages/effect-cf/src/Worker.ts), [runtime performance notes](https://github.com/danieljvdm/effect-cf/blob/main/docs/runtime-performance.md). |
| Use Effect execution helpers at event entrypoints. | A Worker entrypoint calls `runtime.runPromise(Effect.provide(effect, context))` for fetch. Its exact Effect version was not verified, so it is a usage example, not a v4 compatibility proof. The separate `effect-cf` integration routes events through a persistent `ManagedRuntime` and documents an Effect 4.1 upgrade. PostJr's queue and cron do not provide service layers, so their `Effect.runPromise` calls do not rebuild an application layer. [effect-cloudflare Worker entrypoint](https://github.com/dmmulroy/effect-cloudflare/blob/main/src/internal/worker.ts), [effect-cf Worker implementation](https://github.com/danieljvdm/effect-cf/blob/main/packages/effect-cf/src/Worker.ts). |
| Use `HttpApiMiddleware` for request-scoped work. | A Cloudflare Worker example builds its router/runtime once and runs middleware effects per request. Its older package versions are not a reliable Effect v4 compatibility reference, but the lifecycle distinction still matches Effect's `HttpApiMiddleware` model. [effect-worker example](https://github.com/backpine/effect-worker). |
| `HttpRouter.toWebHandler` versus `ManagedRuntime`. | In v4.1.2, `toWebHandler` already owns a module-lifetime layer scope and a cached handler. Wrapping the same application layer in a second runtime is not supported by measurement here and risks duplicated lifecycle ownership. The handler builder's own implementation is the relevant source, not v3 `@effect/platform` guidance. |
| Schema decoder and encoder reuse. | In v4.1.2, `Schema.decodeUnknownSync(schema)` returns a parser function. The schema compiler also caches compiled parsers by schema AST. Hoisting the returned function avoids a small wrapper allocation, but does not precompile the whole API, nor skip validation. [Schema source](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/Schema.ts), [schema compiler registry](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/internal/schema/compilerRegistry.ts). |
| Tracing and logging. | `References.TracerEnabled` defaults to `true` in v4.1.2, but that is not evidence that each effect creates a span: spans are added by traced operations such as `Effect.fn` or `Effect.withSpan`. PostJr passes `disableLogger: true` to its HTTP handler, which disables the HTTP request logger. No metrics exporter or runtime metrics layer is installed in the Worker source. Do not disable tracing globally without measuring the spans actually emitted. [Tracer reference source](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/internal/references.ts), [HttpRouter source](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/http/HttpRouter.ts). |
| Avoid shared fibers and timers as a CPU shortcut. | Effect's v4.1.2 Worker notes explain that request-owned scheduler timers can be discarded, and that the sync scheduler does not yield during CPU-heavy work. It can delay other requests and does not solve request-owned timers. PostJr does not use a custom shared scheduler. [Effect PR documenting Worker limitations](https://github.com/Effect-TS/effect/pull/9033), [Scheduler source](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/Scheduler.ts). |

The v3 issue about memoized Worker handlers is explicitly tagged `effect@3.21.2` and `@effect/platform@0.96.1`. Do not apply its conclusions to v4 without checking v4 source. [Issue #6319](https://github.com/Effect-TS/effect/issues/6319).

## CPU measurements

### Limits and measurement method

Cloudflare lists a **10 ms CPU limit** per HTTP request and Cron Trigger on Workers Free. Queue consumers also execute Worker code, but the cited plan table does not state a separate queue CPU number. Cloudflare says network and database waiting do not count as CPU. Global-scope code has a **1 second startup limit**, separate from request CPU. The documented startup limit is not a statement that module evaluation is free of CPU; it is a separate budget. [Cloudflare limits](https://developers.cloudflare.com/workers/platform/limits/).

Cloudflare freezes `performance.now()` and `Date.now()` between I/O operations in deployed Workers, so they cannot time CPU-only code there. Local Workers runtime timers do advance during CPU work. Cloudflare recommends production CPU profiles for deployed work. Bun's `performance.now()` was used here, with a CPU profile, on a Windows host. Those results are local V8/Bun timings, **not Workers CPU measurements**. [Cloudflare Performance and timers](https://developers.cloudflare.com/workers/runtime-apis/performance/), [CPU profiling](https://developers.cloudflare.com/workers/observability/dev-tools/cpu-usage/).

Local harness measures `Effect.runPromise` and a representative PostJr `Post` Schema. Warm timings are the median of 51 samples, each with 5,000 iterations. “Cold” means the first call in a fresh process, measured in 21 fresh Bun processes for the median. This is not a cold Worker isolate and excludes module-load time. It does not import the actual Worker module.

| Scenario | Cold ms | Warm ms | Top self-time functions |
| --- | ---: | ---: | --- |
| First `GET /v1/posts` through `apiHandler` | Not measured | Not measured | Not measured |
| One `consumeBatch` text-post message with fake provider | Not measured | Not measured | Not measured |
| `Post` schema decode, first decode in fresh Bun process | 0.656 median | 0.00071 | Cold has parser/compiler initialization; warm profile dominated by schema AST parser and `assignProperty` |
| `Post` schema encode | Not measured | 0.00070 | Schema AST parser / record mapping, from combined profile |
| `Effect.runPromise(Effect.succeed(1))`, first run in fresh Bun process | 0.350 median | 0.00011 | `runLoop`, `evaluate`, `FiberImpl`; profile mostly native/Bun overhead |

Cold process sample ranges were 0.329–0.543 ms for the first `runPromise` and 0.619–0.919 ms for the first `Post` decode. The warm measurements were generated separately from the cold-process measurements. The cold schema input used the same representative fields as the warm schema input.

The CPU profile covered mixed repeated decode, encode, and trivial Effect cases, not a real request. Top self times were `(unknown)` native code (71.4%); `assignProperty` in `internal/record.js` (5.7%); schema AST functions (3.8%, 2.9%, 2.4%, 1.6%); and `evaluate` in `internal/effect.js` (1.1%). These percentages describe this synthetic profile only.

User-provided production observations, not independently reproduced: cold queue text post 17.3 ms in an earlier Effect run versus 9.3 ms in a plain-async rewrite; image-post messages 14–27 ms; four images to two channels in one batch 59 ms; first session request 14–17 ms before Better Auth context was moved to module initialization. The latter is an application-level shift out of invocation CPU; module evaluation remains subject to startup limits.

### Findings and candidate changes, ranked by local measured delta

The measurements below are microbenchmarks, not end-to-end request savings. No change is proven to save the stated amount on a PostJr Worker invocation. The appropriate production change list is therefore **none until those entrypoints are profiled on workerd or Cloudflare**.

| Rank | Candidate and exact code | Local before → after | Risk and files |
| --- | --- | --- | --- |
| 1 | For synchronous code only, use `Effect.runSync(Effect.succeed(1))` rather than `Effect.runPromise(Effect.succeed(1))`. | 0.00011 ms → 0.000028 ms; about **0.000086 ms saved** for this trivial effect. | Not applicable to fetch, DB, provider, or queue handlers, all of which are async. Do not alter `index.ts`'s async execution. No application file changes recommended. |
| 2 | If a call site repeatedly constructs a schema parser, hoist it: `const decodePost = Schema.decodeUnknownSync(Post)` then `decodePost(value)`, instead of calling `Schema.decodeUnknownSync(Post)(value)` each time. | Decode 0.00080 ms → 0.00071 ms; about **0.000086 ms saved**. Encode equivalent: 0.00077 ms → 0.00070 ms; about **0.000074 ms saved**. | Low risk only if schema and parse options stay constant. We found no such repeated inline Post decoder or encoder in `apps/worker/src`; the HTTP API uses its schema codecs. Do not add dead hoisted helpers. No application file changes recommended. |
| 3 | Replace a one-yield generator with the direct effect: `const one = Effect.gen(function* () { return yield* Effect.succeed(1) })` becomes `const one = Effect.succeed(1)`. | Reconstructing and running the generator measured 0.00049 ms; reconstructing and running `Effect.succeed(1)` measured 0.00011 ms. Difference: about **0.00038 ms** for this trivial operation. | Equivalent only when the generator adds no behavior. It does not justify rewriting meaningful multi-step work. `consumeBatch` was not measured. No application file changes recommended. |

The PostJr handler is already built once at module scope. `HttpEffect.toWebHandlerLayerWith` builds the layer once during handler creation and caches the resulting handler. Replacing the current `apiHandler` with another module-scoped `ManagedRuntime` is not a measured optimization. Note: the layer build itself runs through `Effect.runPromise` when `toWebHandler` is called, and this version documents that the layer is built immediately. The first request may still bear any deferred work inside request handling, but it does not rebuild the router layer.

### What did not help or was not proven

- **A prebuilt runtime for trivial `runPromise`:** no services or layers are involved, so it has no application layer to memoize. The warm runner cost was about 0.00011 ms.
- **Inlining versus hoisting the Post parser:** hoisting saved only about 0.000086 ms per decode on this Bun microbenchmark. Effect already caches parser compilation by schema AST. This does not justify touching API schemas.
- **Skipping schema decode or encode:** not tested as an optimization because it changes validation behavior. It is not an acceptable way to reduce CPU for untrusted API input.
- **Disabling tracing:** not measured against real spans or route behavior. PostJr's handler has request logging disabled already. The default tracer-enabled reference does not mean every effect emits a span.
- **Disabling metrics:** no metrics exporter or metrics layer is configured in this Worker. There is no active metrics setup identified to remove.
- **Layer provisioning per call:** PostJr does not call `Layer.provide` in its handlers. The API layer composition happens once as `ApiLive` during module initialization.
- **OpenAPI generation:** not tested for timing or allocation. `HttpApiBuilder.layer` receives `openapiPath`; no evidence here shows the OpenAPI document is generated on every request. Do not remove the route based on assumption.
- **Warming schemas/router in module scope:** the handler layer is already created at module scope. `toWebHandler` builds its layer immediately, and the build finishes during startup. A request into the router at module scope does not: tested on 2026-11-07, `apiHandler.handler` never settles during workerd's startup, even for `GET /v1/health`, so the top-level await fails startup. Workerd also refuses reading a request or response body there. What does work at startup is code that never leaves the isolate: the MCP adapter builds its client, runs its hot calls through a client whose `fetch` answers by itself, and runs the SDK's `tools/list` and `tools/call` paths over an in-memory transport (`docs/one-api-many-clients.md`, section 10).
- **`Effect.runSync` for real Worker paths:** invalid for D1, crypto promises, fetch, and queue work. The tiny synthetic delta does not transfer.
- **`Effect.gen` elimination in `consumeBatch`:** only a trivial one-yield synthetic generator was compared. The real function does database calls, timeouts, provider interaction, and per-message recovery. Its cost was not profiled.

## Cloudflare-specific details

- The pinned Alchemy Worker compatibility date is `2026-10-01`. Cloudflare docs say dates on or after `2026-08-04` enable Node.js compatibility behavior by default. Current docs describe built-in Node APIs and Wrangler-injected shims; they do not publish a numeric per-invocation CPU cost for `nodejs_compat`. PostJr's main path uses Web APIs and Effect, and the local benchmark gives no evidence to attribute its CPU to Node compatibility. [Cloudflare Node.js compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/).
- Do not use `performance.now()` to time CPU-only code in a deployed Worker. Timers only advance after I/O. Use local `workerd` for local CPU profiling, or Cloudflare production profiles/log CPU records.
- Module-scope work is not subject to the per-event 10 ms CPU budget; it has its own 1 second startup limit. Cloudflare specifically warns that large schema generation or consumption at global scope can exceed that startup limit. Avoid moving large work to startup without measuring bundle startup.
- `effect-cf`'s runtime benchmark guidance also cautions that local response timing does not establish hosted CPU savings and that platform CPU records are integer-millisecond measurements. [Runtime performance notes](https://github.com/danieljvdm/effect-cf/blob/main/docs/runtime-performance.md).

## Open questions

1. What are cold and warm CPU profiles for the exact `GET /v1/posts` route with D1 and API-key authentication on `workerd` and a deployed isolate? A Bun attempt to import the actual handler failed because Bun's `cloudflare:workers` module lacks the `DurableObject` export used by PostJr. No fake D1 harness result is claimed.
2. What CPU is attributable to `consumeBatch` itself versus fake-provider fetch, WebCrypto, serialization, and D1? No fake provider/D1 Worker fixture was run. Production measurements supplied for this task show the combined cost only.
3. Can a fully local Worker harness run without any of the occupied dev ports? `bun run dev` and `bun run e2e` were intentionally not run. No Cloudflare credentials or remote resources were used.
4. Do current production traces emit any Effect spans on these routes? The code disables the HTTP logger, but an on-platform trace profile is needed to establish end-to-end instrumentation costs.

No scratch harness is retained. The transient harness used `bun --cpu-prof --cpu-prof-md --cpu-prof-dir=scratch/effect-cpu --cpu-prof-name=profile.md run scratch/effect-cpu/bench.ts`, plus 21 separate `bun run scratch/effect-cpu/cold.ts` processes for first-use medians. It was removed after measuring.

## Verified notes (2026-11-05)

Checked against the installed source and primary docs after the research above.

- `HttpRouter.toWebHandler` builds the layer once. `node_modules/.bun/effect@4.1.2/node_modules/effect/dist/http/HttpEffect.js`, `toWebHandlerLayerWith`, starts `Layer.buildWithScope` in one `Effect.runPromise` when the handler is created and caches the handler for later requests. Its doc comment says: "The layer is built immediately, so the cost is paid when the handler is created rather than on the first request."
- PostJr creates no spans of its own: `apps/worker/src`, `packages/providers/src` and `packages/domain/src` have no `Effect.fn` or `Effect.withSpan`, and 87 `Effect.gen` calls. Effect's bundled guide (`effect/AGENTS.md`) recommends `Effect.fnUntraced` over `Effect.fn("name")` for reusable functions on hot paths, because `Effect.fn` adds a span per call. Keep that in mind for new code. Spans that `HttpApi` or `HttpRouter` add per request are not checked.
- Cloudflare's limits page lists 10 ms CPU per invocation on Free and a separate 1 second Worker startup time limit.
- The one lead worth measuring is first-use cost. In a fresh Bun process the first decode of one `Post` schema took about 0.66 ms and the first `Effect.runPromise` about 0.35 ms, against microseconds when warm. A cold invocation touches many schemas and code paths for the first time. If that work dominates a cold profile, running it during module evaluation (the startup budget) would take it out of the 10 ms. This is unmeasured on workerd.

## workerd CPU profile (2026-11-05)

This section answers open questions 1 and 2 above with measurements from workerd. The numbers come from a Windows development machine, not from Cloudflare's CPU meter. Read them as a ranking of where first-use work goes, not as production billing.

### Method

`alchemy dev` gives no way to profile. In `@alchemy.run/cloudflare-runtime@2.0.0-beta.85`, `Runtime.mjs` starts workerd with `--debug-port` only. `Workerd.mjs` can pass `--inspector-addr`, but nothing sets it, and `dev.workerd` in the Worker resource accepts only `path`, `v8Flags` and `env`. A wrapper binary for `ALCHEMY_WORKERD_PATH` would have to forward the control file descriptor that alchemy reads, which is not reliable on Windows.

So this uses fallback (a): `wrangler dev` 4.157.0 with local D1, R2, Queues, Images and a Durable Object, running the real entry `apps/worker/src/index.ts`. Differences from `alchemy dev`: wrangler ships workerd 1.20261103.1 (alchemy has 1.20261026.1), there is no AI binding and no static assets, and the cron is not scheduled. Bindings and the Durable Object run inside the same workerd process, so their cost is not billed apart as it would be in production.

- `e2e/profile/wrangler.jsonc` is the Worker. `e2e/profile/producer` is a front door Worker that forwards every request to it and has `POST /__send`, which puts a queue message on the queue without invoking the main Worker. That makes a queue message the main Worker's first invocation.
- Every cold sample is a fresh `wrangler dev` (a new workerd). Cold means the first invocation after that start. Warm samples are the next three invocations in the same process.
- `profile.ts` finds workerd's inspector port, attaches over the Chrome DevTools protocol, and runs `Profiler.start` and `Profiler.stop` around each invocation. Workerd closes the first inspector connection at once; the script reconnects. Bun is only the client; the numbers are measured inside workerd.
- Workerd ignores `Profiler.setSamplingInterval`. The sampler ticks about every 0.55 ms on this machine and does not tick while the isolate waits. "Estimated CPU" is the sum of sample gaps, each capped at 0.6 ms. The resolution is about 0.5 ms, and time spent in other workerd threads (SQLite for D1, for example) is not included.
- A is one queue message that publishes a text post to one fake channel. B is `GET /v1/posts?limit=20` with a session cookie. C is A with one 168 KB PNG attached. Posts are created and scheduled two hours ahead, then set to `claimed` in D1 while workerd is stopped, which is the state the cron leaves them in.
- Module evaluation time comes from `e2e/profile/startup/harness.ts`. Workerd freezes the clock while it evaluates a module at startup (`performance.now()` reads 0), so the harness imports the real Worker inside a request, where local timers advance. The first request after a fresh start measures one evaluation.

Reproduce, from the repository root (ports 4411, 8890 and 9339 must be free):

```powershell
bun install
mkdir e2e/.state-profile/tools
'{"name":"profile-tools","private":true}' | Set-Content e2e/.state-profile/tools/package.json
cd e2e/.state-profile/tools; bun add wrangler@4.157.0 --exact; cd ../../..
bun e2e/profile/profile.ts prep 40          # account, fake channel, 40 claimed posts each for A and C
bun e2e/profile/profile.ts run base A 10 3  # label, scenario, cold samples, warm samples per cold
bun e2e/profile/profile.ts run base B 10 3
bun e2e/profile/profile.ts run base C 10 3
bun e2e/profile/profile.ts startup 10       # module evaluation
bun e2e/profile/profile.ts report base      # tables, also saved in e2e/.state-profile/results/base/report.md
```

Raw `.cpuprofile` files are in `e2e/.state-profile/results/<label>`. They open in Chrome DevTools.

### Results before the warm-up change

Estimated CPU in ms. Cold: 10 fresh workerd starts. Warm: 30 invocations.

| Scenario | Cold median | Cold range | Warm median | Warm range |
| --- | ---: | ---: | ---: | ---: |
| A: queue message, text post | 16.08 | 11.84-19.71 | 3.50 | 1.80-5.88 |
| B: `GET /v1/posts` | 13.10 | 11.62-14.78 | 3.00 | 1.76-4.67 |
| C: queue message, one image | 16.50 | 14.45-35.79 | 3.78 | 2.40-10.33 |

Mean ms per invocation by source:

| Source | A cold | B cold | C cold | A warm | B warm | C warm |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| our code (apps/worker, packages) | 8.05 | 0.53 | 10.37 | 0.44 | 0.18 | 0.79 |
| effect internals | 3.12 | 2.35 | 3.01 | 0.61 | 0.57 | 0.93 |
| schema | 0 | 1.92 | 0 | 0 | 0.18 | 0 |
| better-auth | 0 | 5.19 | 0 | 0 | 0.72 | 0 |
| Web APIs and native (fetch, crypto, D1 binding) | 3.61 | 2.53 | 4.13 | 2.11 | 1.27 | 2.62 |
| runtime (program, gc) | 0.53 | 0.23 | 0.88 | 0.12 | 0.12 | 0.12 |
| other (ulid, zod, workerd shims) | 0.52 | 0.27 | 0.68 | 0.16 | 0.06 | 0.12 |

Top 15 self-time functions, mean ms per invocation. `(anonymous)` rows are named by file only.

A cold:

| Function (file) | ms |
| --- | ---: |
| (anonymous) `apps/worker/src/events.ts` | 7.02 |
| (anonymous) `effect/dist/internal/effect.js` | 1.36 |
| (anonymous) `apps/worker/src/publisher/consume.ts` | 0.68 |
| fetch (native) | 0.51 |
| (program) | 0.48 |
| (anonymous) `cloudflare-internal:d1-api` | 0.41 |
| enterSpan (native) | 0.40 |
| makePrimitiveProto `effect/dist/internal/effect.js` | 0.36 |
| _send `cloudflare-internal:d1-api` | 0.34 |
| (anonymous) `effect/dist/Duration.js` | 0.30 |
| (anonymous) `__mf_do_wrapper.js` | 0.29 |
| batch `cloudflare-internal:d1-api` | 0.24 |
| toJson `cloudflare-internal:d1-api` | 0.24 |
| evaluate `effect/dist/internal/effect.js` | 0.23 |
| runLoop `effect/dist/internal/effect.js` | 0.23 |

B cold:

| Function (file) | ms |
| --- | ---: |
| (anonymous) `@better-auth/core/dist/db/adapter/factory.mjs` | 1.14 |
| (anonymous) `effect/dist/SchemaAST.js` | 1.09 |
| (anonymous) `effect/dist/internal/effect.js` | 0.58 |
| _send `cloudflare-internal:d1-api` | 0.47 |
| (anonymous) `cloudflare-internal:d1-api` | 0.46 |
| (anonymous) `better-auth/dist/api/dispatch.mjs` | 0.44 |
| compile `effect/dist/internal/schema/interpreter.js` | 0.35 |
| fetch (native) | 0.33 |
| (anonymous) `effect/dist/http/HttpEffect.js` | 0.29 |
| (anonymous) `better-call/dist/context.mjs` | 0.28 |
| (anonymous) `effect/dist/http/HttpRouter.js` | 0.28 |
| makePrimitiveProto `effect/dist/internal/effect.js` | 0.23 |
| (program) | 0.23 |
| run (native) | 0.23 |
| (anonymous) `kysely/dist/operation-node/operation-node-visitor.js` | 0.22 |

C cold:

| Function (file) | ms |
| --- | ---: |
| (anonymous) `apps/worker/src/events.ts` | 8.30 |
| (anonymous) `effect/dist/internal/effect.js` | 1.36 |
| (program) | 0.83 |
| fetch (native) | 0.72 |
| (anonymous) `apps/worker/src/publisher/consume.ts` | 0.63 |
| (anonymous) `cloudflare-internal:d1-api` | 0.59 |
| makePrimitiveProto `effect/dist/internal/effect.js` | 0.34 |
| get (native) | 0.29 |
| (anonymous) `apps/worker/src/media.ts` | 0.29 |
| runLoop `effect/dist/internal/effect.js` | 0.28 |
| (anonymous) `packages/providers/src/fake.ts` | 0.24 |
| enterSpan (native) | 0.23 |
| (anonymous) `packages/image/src/metadata.ts` | 0.23 |
| evaluate `effect/dist/internal/effect.js` | 0.23 |
| makePrimitive `effect/dist/internal/effect.js` | 0.18 |

A warm:

| Function (file) | ms |
| --- | ---: |
| fetch (native) | 0.52 |
| (anonymous) `cloudflare-internal:d1-api` | 0.22 |
| (anonymous) `apps/worker/src/events.ts` | 0.18 |
| (anonymous) `effect/dist/internal/effect.js` | 0.18 |
| enterSpan (native) | 0.18 |
| setAttributes (native) | 0.14 |
| set (native) | 0.14 |
| _send `cloudflare-internal:d1-api` | 0.14 |
| (program) | 0.12 |
| __name `index.js` | 0.10 |
| runLoop `effect/dist/internal/effect.js` | 0.08 |
| Headers (native) | 0.08 |
| runInAsyncScope (native) | 0.08 |
| URL (native) | 0.08 |
| (anonymous) `effect/dist/internal/core.js` | 0.08 |

B warm:

| Function (file) | ms |
| --- | ---: |
| fetch (native) | 0.20 |
| _send `cloudflare-internal:d1-api` | 0.14 |
| (anonymous) `effect/dist/SchemaAST.js` | 0.12 |
| (anonymous) `@better-auth/core/dist/db/adapter/factory.mjs` | 0.12 |
| (anonymous) `cloudflare-internal:d1-api` | 0.12 |
| enterSpan (native) | 0.12 |
| (program) | 0.12 |
| setAttributes (native) | 0.10 |
| (anonymous) `effect/dist/http/HttpEffect.js` | 0.10 |
| toJson `cloudflare-internal:d1-api` | 0.08 |
| text (native) | 0.08 |
| (anonymous) `apps/worker/src/http.ts` | 0.08 |
| set (native) | 0.08 |
| Headers (native) | 0.08 |
| (anonymous) `kysely/dist/operation-node/operation-node-visitor.js` | 0.08 |

C warm:

| Function (file) | ms |
| --- | ---: |
| fetch (native) | 0.67 |
| (anonymous) `effect/dist/internal/effect.js` | 0.33 |
| (anonymous) `apps/worker/src/events.ts` | 0.32 |
| get (native) | 0.22 |
| (anonymous) `apps/worker/src/publisher/consume.ts` | 0.22 |
| (anonymous) `cloudflare-internal:d1-api` | 0.20 |
| toJson `cloudflare-internal:d1-api` | 0.18 |
| makePrimitiveProto `effect/dist/internal/effect.js` | 0.16 |
| (program) | 0.12 |
| setAttributes (native) | 0.12 |
| _send `cloudflare-internal:d1-api` | 0.12 |
| enterSpan (native) | 0.11 |
| evaluate `effect/dist/internal/effect.js` | 0.10 |
| (anonymous) (native) | 0.10 |
| runInAsyncScope (native) | 0.10 |

What the rows mean:

- The `events.ts` row in A and C is one line: `env.EVENTS.getByName(workspaceId).notify(...)` inside `announce`. It is the first call to the workspace Durable Object after a start, including the object's activation. Here the object runs in the same isolate and thread, so its cost lands in the Worker's profile. In production Cloudflare bills the object's own work separately, so the real share of the Worker's CPU is unknown. The warm cost of the same line is 0.18-0.32 ms.
- `enterSpan`, `setAttributes` and `set` are workerd's own tracing hooks on binding calls. They are not Effect spans.
- Schema work only appears in B (1.92 ms cold). Queue messages are plain TypeScript types and are not decoded through a schema, so the first-use schema cost found with Bun (0.66 ms per schema) does not multiply across the queue path.

### Warm-up change

Commit `perf(worker): warm Better Auth and the Post parser at startup` adds two statements at module scope. Better Auth's `auth.api.getSession` runs with empty headers in `caller.ts`; it returns null before any database call. `Schema.encodeUnknownSync(Schema.Array(Post))([])` runs in `http.ts` and builds the Post parser. No request is made and no binding is touched.

Two other variants did not earn a place. An empty `Effect.runPromise(consumeBatch([]))` in `index.ts` changed neither A nor B cold, so it was removed.

Estimated CPU in ms, median of 10 cold and 30 warm invocations; module evaluation is the median of 10 fresh starts.

| Scenario | Cold before | Cold after | Warm before | Warm after |
| --- | ---: | ---: | ---: | ---: |
| A: queue message, text post | 16.08 | 14.53 | 3.50 | 3.60 |
| B: `GET /v1/posts` | 13.10 | 10.48 | 3.00 | 3.45 |
| C: queue message, one image | 16.50 | 15.31 | 3.78 | 3.60 |
| Module evaluation | 95 | 96 | | |

B cold ranges: 11.62-14.78 before, 9.14-12.72 after. A cold ranges overlap (11.84-19.71 before, 12.44-20.69 after), as do C's, so the A and C gains are within noise. By source, B cold went from better-auth 5.19, schema 1.92, effect 2.35 to 4.50, 1.35 and 1.67 ms. Module evaluation stays near 95 ms, far under the 1 s startup limit. `bun run typecheck` passes.

### Conclusions

- The profile reproduces production in size: cold queue messages are 16-17 ms here, against about 17 ms (text) and 14-27 ms (image) measured in production, and warm invocations are 3-4 ms. Cold costs 10-13 ms more than warm in every path.
- Top three cold cost sources: (1) the first Durable Object call in `announce`, 7-8 ms of every cold queue message and about half of it; (2) Better Auth's first session lookup, about 5 ms of a cold request, mostly its D1 adapter and Kysely query building, which needs the database binding; (3) Effect's first-use work, 2.3-3.1 ms in every path, spread over many small functions (`makePrimitiveProto`, `evaluate`, `runLoop`) with no single hot spot. Schema first-use is a fourth, 1.9 ms, and only on requests.
- Moving first-use work to startup cut cold `GET /v1/posts` by 2.6 ms (20%) for free. It does not fix the queue path, because the largest cost there needs a binding, and Workers do not allow I/O in global scope. Whether a cold queue message fits 10 ms on the Free plan is still not shown; locally it does not.
- Not tested: removing or deferring the `announce` call when no browser is connected (it is the largest single cost, but changes product behaviour), and whether production bills the object's activation to the Worker. The next measurement to take is a production CPU log with `announce` disabled for one deploy.
- Limits of these numbers: one Windows machine, an attached profiler, 0.5 ms resolution, workerd 1.20261103.1 through wrangler instead of alchemy's 1.20261026.1, and the Durable Object in the same isolate. Compare runs of this harness with each other, not with Cloudflare's meter.

### Parent check (2026-11-05)

- The profiling config no longer holds a master key. `profile.ts` generates a random key once per state directory (`e2e/.state-profile/.master-key`, like `e2e/start-worker.ts`) and writes it to wrangler's `.dev.vars` beside each config; `e2e/.gitignore` ignores those files and wrangler's `.wrangler` build folders. Run `prep` again after this change, because prep stores credentials encrypted with the key.
- A fresh `prep 3` and one cold and one warm sample of A and B reproduced the shape above: A cold 18.96 ms, of which 9.74 ms is self time attributed to `events.ts`.
- `WorkspaceEvents.notify` itself only serializes the events and sends them to open sockets, so that time is the first RPC call to the object (stub, JS RPC setup and the object's activation), not PostJr code. Locally the object shares the Worker's isolate. In production it runs in its own isolate, so whether the caller pays this cost is the open question. Measure it in Workers Logs: a cold queue message's `cpuTimeMs` for the Worker, next to the `WorkspaceEvents` invocation's.

### Linux re-run with the Durable Object in its own isolate (2026-11-06)

The harness now runs on Linux too (`lsof` finds workerd's inspector), and `PROFILE_SPLIT=1` serves `WorkspaceEvents` from a second Worker (`e2e/profile/events/wrangler.jsonc`, bound through `script_name`), so the object runs in its own isolate as in production and the main Worker's profile holds only the caller's side. All rows below come from one Linux cloud container, 8 cold starts and 24 warm messages each. This machine is about three times slower than the Windows one for warm work, so compare the rows with each other, not with the tables above.

| Code | Object | A cold median (range) | A warm median | C cold median | C warm median |
| --- | --- | ---: | ---: | ---: | ---: |
| `e274217` (the code profiled above) | same isolate | 20.64 (18.61-31.81) | 10.56 | not run | not run |
| `0523bef` (alarms, arm-before-commit, all networks) | same isolate | 22.32 (19.11-25.48) | 12.12 | 25.34 | 13.52 |
| `0523bef` | own isolate | 20.39 (19.77-22.21) | 11.07 | 24.71 | 13.03 |

- The scheduling work since `e274217` (the alarm and the arm-before-commit call) costs a text message about 1.5 ms, cold and warm, with the object in the same isolate.
- Giving the object its own isolate takes about 2 ms off a cold text message and 0.5-1 ms off the others. That is the object's own activation, which production bills to the object rather than to the queue consumer. The caller's side of the calls (`events.ts` self time) is 0.5-1.5 ms.
- What remains is spread out. In a cold image message with the object apart: Web APIs and native code (fetch, D1 serialization) 9.0 ms, Effect internals 6.5 ms, PostJr's own code 5.5 ms, runtime 2.9 ms. No single change halves it.
- So whether a cold queue message fits 10 ms on the Free plan still needs Cloudflare's meter. After the next deploy, read `cpuTimeMs` for queue invocations in Workers Logs (a cold one is the first after a deploy or a quiet spell) and record it in `docs/local-verification.md`.

Reproduce with `PROFILE_SPLIT=1 bun e2e/profile/profile.ts run <label> A 8 3`; the old row ran the current `e2e/profile` in a worktree at `e274217`.
