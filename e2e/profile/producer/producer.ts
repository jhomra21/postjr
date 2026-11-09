interface Env {
  readonly PUBLISH_QUEUE: { send(body: unknown): Promise<void> }
  readonly MAIN: Fetcher
}

export default {
  async fetch(request: Request, env: Env) {
    const { pathname } = new URL(request.url)

    if (pathname === "/__ping") return new Response("pong")

    if (pathname === "/__send") {
      await env.PUBLISH_QUEUE.send(await request.json())

      return new Response("sent")
    }

    return env.MAIN.fetch(request)
  },
}
