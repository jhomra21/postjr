import solid from "@solidjs/vite-plugin"
import tailwind from "@tailwindcss/vite"
import { defineConfig } from "vite"

// `bun run dev` serves the SPA on 5173 and forwards API calls to the Worker on 1337.
export default defineConfig(({ command }) => {
  // Dev has no build id: a tab without one never reloads.
  const buildId = command === "build" ? Date.now().toString(36) : ""

  return {
    plugins: [
      solid(),
      tailwind(),
      // The deploy reads this file (infra/alchemy/alchemy.run.ts) so the Worker names the same build as this bundle.
      { name: "build-id", generateBundle() { this.emitFile({ type: "asset", fileName: "build-id.txt", source: buildId }) } },
    ],
    define: { __BUILD_ID__: JSON.stringify(buildId) },
    server: {
      proxy: {
        "/api": "http://localhost:1337",
        "/v1": "http://localhost:1337",
        "/mcp": "http://localhost:1337",
        "^/l/": "http://localhost:1337",
      },
    },
    build: { target: "es2023", sourcemap: process.env.VITE_SOURCEMAP === "true" },
  }
})
