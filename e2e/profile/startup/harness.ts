// Times the evaluation of the real Worker module. Workerd freezes the clock while it evaluates a
// module at startup, so the harness imports the Worker inside a request, where local timers advance.
export default {
  async fetch() {
    const start = performance.now()
    await import("../../../apps/worker/src/index.ts")

    return Response.json({ evaluationMs: performance.now() - start })
  },
}
