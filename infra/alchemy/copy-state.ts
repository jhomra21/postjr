/**
 * Copies one stage's deploy state from this machine's `.alchemy/state` into
 * the Cloudflare state store, so deploys can run from somewhere else.
 *
 *   ALCHEMY_STATE=cloudflare bun copy-state.ts [stage]      default: prod
 *
 * Alchemy 2.0.0-beta.85's `alchemy state migrate` cannot fill that store (it
 * has no migration), so this does it through Alchemy's own state API. It only
 * writes: the local copy stays as it is, other stacks and stages in the store
 * are not touched, and it refuses a stage the store already holds. Every
 * record is read back and compared. To go back, unset ALCHEMY_STATE.
 */
import * as Alchemist from "alchemy/Alchemist"
import { encodeState, type StateService } from "alchemy/State"
import { Effect } from "effect"
import { isDeepStrictEqual } from "node:util"

const STACK = "JPost"
const stage = Bun.argv[2] ?? "prod"

const fail = (message: string) => Effect.die(new Error(message))

const at = { stack: STACK, stage }

const copyStage = (from: StateService, fqns: ReadonlyArray<string>, to: StateService) =>
  Effect.gen(function* () {
    if ((yield* to.list(at)).length > 0) return yield* fail(`The store already holds ${STACK}/${stage}; nothing was copied.`)
    const records = yield* Effect.forEach(fqns, (fqn) => Effect.map(from.get({ ...at, fqn }), (value) => ({ fqn, value })))
    for (const { fqn, value } of records) if (value) yield* to.set({ ...at, fqn, value })
    const output = yield* from.getOutput(at)
    if (output !== undefined) yield* to.setOutput({ ...at, value: output })

    for (const { fqn, value } of records) {
      if (!isDeepStrictEqual(encodeState(yield* to.get({ ...at, fqn })), encodeState(value))) return yield* fail(`${fqn} reads back different from the local copy.`)
    }
    if (!isDeepStrictEqual(encodeState(yield* to.getOutput(at)), encodeState(output))) return yield* fail("The stack output reads back different from the local copy.")
    return records.length
  })

const program = Effect.gen(function* () {
  if (process.env.ALCHEMY_STATE !== "cloudflare") return yield* fail("Set ALCHEMY_STATE=cloudflare, the store this copies into.")
  const local = yield* Alchemist.State.store({ type: "local" })
  // Checked before the Cloudflare store is opened, since opening it can deploy the store.
  const fqns = yield* local.list(at)
  if (fqns.length === 0) return yield* fail(`No local state for ${STACK}/${stage} in ${process.cwd()}/.alchemy/state.`)
  const store = yield* Alchemist.State.store({ type: "configured", stage, entrypoint: "alchemy.run.ts", envFile: "../../.env.prod" })
  if (store.id === local.id) return yield* fail(`alchemy.run.ts configures the ${store.id} store, not the Cloudflare one.`)
  const copied = yield* copyStage(local, fqns, store)
  yield* Effect.log(`Copied ${copied} records of ${STACK}/${stage} into the ${store.id} store.`)
})

await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(Alchemist.layer())))
