# Effect CPU cost on Cloudflare Workers

**Scope:** `effect@4.1.2`, the version in this checkout. The Worker runs on the Free plan. Effect is required for API and backend code.

## How Effect runs on Workers

| Pattern | Evidence and fit for J-Post |
| --- | --- |
| Build the HTTP handler once at module scope. | The Effect v4.1.2 `HttpRouter.toWebHandler` documentation includes this exact pattern. Its implementation calls `toWebHandlerLayerWith`, which starts one `Effect.runPromise` to build the layer and caches the handler; later requests reuse it. [HttpRouter docs/source](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/http/HttpRouter.ts) and [HttpEffect implementation](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/http/HttpEffect.ts). J-Post already does this in `apps/worker/src/http.ts`: `apiHandler` is module-scoped. Its layers and route handlers are not rebuilt for each fetch. |
| Reuse a runtime and memoized layers. | Effect v4 docs say `ManagedRuntime` builds its layer once on first use and retains a build failure. `HttpRouter.toWebHandler` retains a scope and layer context for the handler lifetime. A reusable runtime is relevant when repeatedly running effects with services; it is not automatically cheaper than `runPromise` for effects that require no services. [Effect v4 Runtime](https://effect.website/docs/v4/runtime/), [ManagedRuntime v4.1.2 source](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/ManagedRuntime.ts). |
| Build runtime at the Worker boundary, not a fresh layer on every request. | `effect-cf`'s current Worker integration uses `ManagedRuntime` and has a `makeFetchHandler` variant that caches a Worker instance in a `WeakMap` keyed by `env`. Its documentation warns that request-bound services belong in an event layer, not the cached base layer. This is Effect v4.1 compatible: the repository records an upgrade to Effect 4.1. [effect-cf README](https://github.com/danieljvdm/effect-cf), [Worker implementation](https://github.com/danieljvdm/effect-cf/blob/main/packages/effect-cf/src/Worker.ts), [runtime performance notes](https://github.com/danieljvdm/effect-cf/blob/main/docs/runtime-performance.md). |
| Use Effect execution helpers at event entrypoints. | A Worker entrypoint calls `runtime.runPromise(Effect.provide(effect, context))` for fetch. Its exact Effect version was not verified, so it is a usage example, not a v4 compatibility proof. The separate `effect-cf` integration routes events through a persistent `ManagedRuntime` and documents an Effect 4.1 upgrade. J-Post's queue and cron do not provide service layers, so their `Effect.runPromise` calls do not rebuild an application layer. [effect-cloudflare Worker entrypoint](https://github.com/dmmulroy/effect-cloudflare/blob/main/src/internal/worker.ts), [effect-cf Worker implementation](https://github.com/danieljvdm/effect-cf/blob/main/packages/effect-cf/src/Worker.ts). |
| Use `HttpApiMiddleware` for request-scoped work. | A Cloudflare Worker example builds its router/runtime once and runs middleware effects per request. Its older package versions are not a reliable Effect v4 compatibility reference, but the lifecycle distinction still matches Effect's `HttpApiMiddleware` model. [effect-worker example](https://github.com/backpine/effect-worker). |
| `HttpRouter.toWebHandler` versus `ManagedRuntime`. | In v4.1.2, `toWebHandler` already owns a module-lifetime layer scope and a cached handler. Wrapping the same application layer in a second runtime is not supported by measurement here and risks duplicated lifecycle ownership. The handler builder's own implementation is the relevant source, not v3 `@effect/platform` guidance. |
| Schema decoder and encoder reuse. | In v4.1.2, `Schema.decodeUnknownSync(schema)` returns a parser function. The schema compiler also caches compiled parsers by schema AST. Hoisting the returned function avoids a small wrapper allocation, but does not precompile the whole API, nor skip validation. [Schema source](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/Schema.ts), [schema compiler registry](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/internal/schema/compilerRegistry.ts). |
| Tracing and logging. | `References.TracerEnabled` defaults to `true` in v4.1.2, but that is not evidence that each effect creates a span: spans are added by traced operations such as `Effect.fn` or `Effect.withSpan`. J-Post passes `disableLogger: true` to its HTTP handler, which disables the HTTP request logger. No metrics exporter or runtime metrics layer is installed in the Worker source. Do not disable tracing globally without measuring the spans actually emitted. [Tracer reference source](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/internal/references.ts), [HttpRouter source](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/http/HttpRouter.ts). |
| Avoid shared fibers and timers as a CPU shortcut. | Effect's v4.1.2 Worker notes explain that request-owned scheduler timers can be discarded, and that the sync scheduler does not yield during CPU-heavy work. It can delay other requests and does not solve request-owned timers. J-Post does not use a custom shared scheduler. [Effect PR documenting Worker limitations](https://github.com/Effect-TS/effect/pull/9033), [Scheduler source](https://github.com/Effect-TS/effect/blob/v4.1.2/packages/effect/src/Scheduler.ts). |

The v3 issue about memoized Worker handlers is explicitly tagged `effect@3.21.2` and `@effect/platform@0.96.1`. Do not apply its conclusions to v4 without checking v4 source. [Issue #6319](https://github.com/Effect-TS/effect/issues/6319).

## CPU measurements

### Limits and measurement method

Cloudflare lists a **10 ms CPU limit** per HTTP request and Cron Trigger on Workers Free. Queue consumers also execute Worker code, but the cited plan table does not state a separate queue CPU number. Cloudflare says network and database waiting do not count as CPU. Global-scope code has a **1 second startup limit**, separate from request CPU. The documented startup limit is not a statement that module evaluation is free of CPU; it is a separate budget. [Cloudflare limits](https://developers.cloudflare.com/workers/platform/limits/).

Cloudflare freezes `performance.now()` and `Date.now()` between I/O operations in deployed Workers, so they cannot time CPU-only code there. Local Workers runtime timers do advance during CPU work. Cloudflare recommends production CPU profiles for deployed work. Bun's `performance.now()` was used here, with a CPU profile, on a Windows host. Those results are local V8/Bun timings, **not Workers CPU measurements**. [Cloudflare Performance and timers](https://developers.cloudflare.com/workers/runtime-apis/performance/), [CPU profiling](https://developers.cloudflare.com/workers/observability/dev-tools/cpu-usage/).

Local harness measures `Effect.runPromise` and a representative J-Post `Post` Schema. Warm timings are the median of 51 samples, each with 5,000 iterations. “Cold” means the first call in a fresh process, measured in 21 fresh Bun processes for the median. This is not a cold Worker isolate and excludes module-load time. It does not import the actual Worker module.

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

The measurements below are microbenchmarks, not end-to-end request savings. No change is proven to save the stated amount on a J-Post Worker invocation. The appropriate production change list is therefore **none until those entrypoints are profiled on workerd or Cloudflare**.

| Rank | Candidate and exact code | Local before → after | Risk and files |
| --- | --- | --- | --- |
| 1 | For synchronous code only, use `Effect.runSync(Effect.succeed(1))` rather than `Effect.runPromise(Effect.succeed(1))`. | 0.00011 ms → 0.000028 ms; about **0.000086 ms saved** for this trivial effect. | Not applicable to fetch, DB, provider, or queue handlers, all of which are async. Do not alter `index.ts`'s async execution. No application file changes recommended. |
| 2 | If a call site repeatedly constructs a schema parser, hoist it: `const decodePost = Schema.decodeUnknownSync(Post)` then `decodePost(value)`, instead of calling `Schema.decodeUnknownSync(Post)(value)` each time. | Decode 0.00080 ms → 0.00071 ms; about **0.000086 ms saved**. Encode equivalent: 0.00077 ms → 0.00070 ms; about **0.000074 ms saved**. | Low risk only if schema and parse options stay constant. We found no such repeated inline Post decoder or encoder in `apps/worker/src`; the HTTP API uses its schema codecs. Do not add dead hoisted helpers. No application file changes recommended. |
| 3 | Replace a one-yield generator with the direct effect: `const one = Effect.gen(function* () { return yield* Effect.succeed(1) })` becomes `const one = Effect.succeed(1)`. | Reconstructing and running the generator measured 0.00049 ms; reconstructing and running `Effect.succeed(1)` measured 0.00011 ms. Difference: about **0.00038 ms** for this trivial operation. | Equivalent only when the generator adds no behavior. It does not justify rewriting meaningful multi-step work. `consumeBatch` was not measured. No application file changes recommended. |

The J-Post handler is already built once at module scope. `HttpEffect.toWebHandlerLayerWith` builds the layer once during handler creation and caches the resulting handler. Replacing the current `apiHandler` with another module-scoped `ManagedRuntime` is not a measured optimization. Note: the layer build itself runs through `Effect.runPromise` when `toWebHandler` is called, and this version documents that the layer is built immediately. The first request may still bear any deferred work inside request handling, but it does not rebuild the router layer.

### What did not help or was not proven

- **A prebuilt runtime for trivial `runPromise`:** no services or layers are involved, so it has no application layer to memoize. The warm runner cost was about 0.00011 ms.
- **Inlining versus hoisting the Post parser:** hoisting saved only about 0.000086 ms per decode on this Bun microbenchmark. Effect already caches parser compilation by schema AST. This does not justify touching API schemas.
- **Skipping schema decode or encode:** not tested as an optimization because it changes validation behavior. It is not an acceptable way to reduce CPU for untrusted API input.
- **Disabling tracing:** not measured against real spans or route behavior. J-Post's handler has request logging disabled already. The default tracer-enabled reference does not mean every effect emits a span.
- **Disabling metrics:** no metrics exporter or metrics layer is configured in this Worker. There is no active metrics setup identified to remove.
- **Layer provisioning per call:** J-Post does not call `Layer.provide` in its handlers. The API layer composition happens once as `ApiLive` during module initialization.
- **OpenAPI generation:** not tested for timing or allocation. `HttpApiBuilder.layer` receives `openapiPath`; no evidence here shows the OpenAPI document is generated on every request. Do not remove the route based on assumption.
- **Warming schemas/router in module scope:** the handler layer is already created at module scope. `toWebHandler` builds its layer immediately. Artificially sending a request during module initialization was not tested and could run request logic or binding I/O; do not do it.
- **`Effect.runSync` for real Worker paths:** invalid for D1, crypto promises, fetch, and queue work. The tiny synthetic delta does not transfer.
- **`Effect.gen` elimination in `consumeBatch`:** only a trivial one-yield synthetic generator was compared. The real function does database calls, timeouts, provider interaction, and per-message recovery. Its cost was not profiled.

## Cloudflare-specific details

- The pinned Alchemy Worker compatibility date is `2026-10-01`. Cloudflare docs say dates on or after `2026-08-04` enable Node.js compatibility behavior by default. Current docs describe built-in Node APIs and Wrangler-injected shims; they do not publish a numeric per-invocation CPU cost for `nodejs_compat`. J-Post's main path uses Web APIs and Effect, and the local benchmark gives no evidence to attribute its CPU to Node compatibility. [Cloudflare Node.js compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/).
- Do not use `performance.now()` to time CPU-only code in a deployed Worker. Timers only advance after I/O. Use local `workerd` for local CPU profiling, or Cloudflare production profiles/log CPU records.
- Module-scope work is not subject to the per-event 10 ms CPU budget; it has its own 1 second startup limit. Cloudflare specifically warns that large schema generation or consumption at global scope can exceed that startup limit. Avoid moving large work to startup without measuring bundle startup.
- `effect-cf`'s runtime benchmark guidance also cautions that local response timing does not establish hosted CPU savings and that platform CPU records are integer-millisecond measurements. [Runtime performance notes](https://github.com/danieljvdm/effect-cf/blob/main/docs/runtime-performance.md).

## Open questions

1. What are cold and warm CPU profiles for the exact `GET /v1/posts` route with D1 and API-key authentication on `workerd` and a deployed isolate? A Bun attempt to import the actual handler failed because Bun's `cloudflare:workers` module lacks the `DurableObject` export used by J-Post. No fake D1 harness result is claimed.
2. What CPU is attributable to `consumeBatch` itself versus fake-provider fetch, WebCrypto, serialization, and D1? No fake provider/D1 Worker fixture was run. Production measurements supplied for this task show the combined cost only.
3. Can a fully local Worker harness run without any of the occupied dev ports? `bun run dev` and `bun run e2e` were intentionally not run. No Cloudflare credentials or remote resources were used.
4. Do current production traces emit any Effect spans on these routes? The code disables the HTTP logger, but an on-platform trace profile is needed to establish end-to-end instrumentation costs.

No scratch harness is retained. The transient harness used `bun --cpu-prof --cpu-prof-md --cpu-prof-dir=scratch/effect-cpu --cpu-prof-name=profile.md run scratch/effect-cpu/bench.ts`, plus 21 separate `bun run scratch/effect-cpu/cold.ts` processes for first-use medians. It was removed after measuring.

## Verified notes (2026-11-05)

Checked against the installed source and primary docs after the research above.

- `HttpRouter.toWebHandler` builds the layer once. `node_modules/.bun/effect@4.1.2/node_modules/effect/dist/http/HttpEffect.js`, `toWebHandlerLayerWith`, starts `Layer.buildWithScope` in one `Effect.runPromise` when the handler is created and caches the handler for later requests. Its doc comment says: "The layer is built immediately, so the cost is paid when the handler is created rather than on the first request."
- J-Post creates no spans of its own: `apps/worker/src`, `packages/providers/src` and `packages/domain/src` have no `Effect.fn` or `Effect.withSpan`, and 87 `Effect.gen` calls. Effect's bundled guide (`effect/AGENTS.md`) recommends `Effect.fnUntraced` over `Effect.fn("name")` for reusable functions on hot paths, because `Effect.fn` adds a span per call. Keep that in mind for new code. Spans that `HttpApi` or `HttpRouter` add per request are not checked.
- Cloudflare's limits page lists 10 ms CPU per invocation on Free and a separate 1 second Worker startup time limit.
- The one lead worth measuring is first-use cost. In a fresh Bun process the first decode of one `Post` schema took about 0.66 ms and the first `Effect.runPromise` about 0.35 ms, against microseconds when warm. A cold invocation touches many schemas and code paths for the first time. If that work dominates a cold profile, running it during module evaluation (the startup budget) would take it out of the 10 ms. This is unmeasured on workerd.
