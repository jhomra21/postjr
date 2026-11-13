import solid from "@solidjs/vite-plugin"
import tailwind from "@tailwindcss/vite"
import { defineConfig } from "vite"

// `bun run dev` serves the SPA on 5173 and forwards API calls to the Worker on 1337.
export default defineConfig({
  plugins: [solid(), tailwind()],
  server: {
    proxy: {
      "/api": "http://localhost:1337",
      "/v1": "http://localhost:1337",
      "/mcp": "http://localhost:1337",
      "^/l/": "http://localhost:1337",
    },
  },
  build: { target: "es2023" },
})
