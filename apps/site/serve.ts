// Serves the built site (apps/site/dist) on http://127.0.0.1:$SITE_PORT (default 4321). Run `bun run build` first.
import { fileURLToPath } from "node:url"
import type { AddressInfo } from "node:net"
import { serveDist } from "./src/serve.ts"

process.env.SITE_PORT ??= "4321"

const server = await serveDist(fileURLToPath(new URL("dist/", import.meta.url)))

// SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
console.log(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
