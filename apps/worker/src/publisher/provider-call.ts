import { Ambiguous, type Credentials, type PublishError, Unauthorized, type Adapter } from "@postjr/providers/adapter"
import { Effect, Result } from "effect"
import { channelById, type Fresh, freshCredentials } from "../channels.ts"

/** One provider interaction (publish, resume or a read) may take this long before it counts as ambiguous. */
const PROVIDER_BUDGET_MS = 60_000

/** Bounds one provider interaction; a hung provider becomes Ambiguous and goes through reconciliation. */
export const bounded = <A>(effect: Effect.Effect<A, PublishError>) =>
  Effect.timeoutOrElse(effect, {
    duration: PROVIDER_BUDGET_MS,
    orElse: () => Effect.fail(new Ambiguous({ message: `The provider did not answer within ${PROVIDER_BUDGET_MS / 1000} seconds.` })),
  })

/**
 * Runs one provider call. An expired token means the provider did nothing, so
 * on Unauthorized the credentials are refreshed once and the call repeated.
 * The version is that of the credentials the answer came from, which a verdict
 * on the channel must name.
 */
export const withTokenRetry = <A>(adapter: Adapter, channelId: string, lease: string, fresh: Fresh, call: (c: Credentials) => Effect.Effect<A, PublishError>) =>
  Effect.gen(function* () {
    const result = yield* Effect.result(call(fresh.credentials))

    if (Result.isSuccess(result) || !(result.failure instanceof Unauthorized) || !adapter.refresh) return { result, version: fresh.version }
    const retried = yield* freshCredentials(adapter, (yield* channelById(channelId))!, lease, true)

    return Result.isSuccess(retried)
      ? { result: yield* Effect.result(call(retried.success.credentials)), version: retried.success.version }
      : { result, version: fresh.version }
  })
