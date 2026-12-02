/** Facts the features page, the agents page and llms.txt all state, kept once so the three cannot disagree. */

export const PRODUCT_DESCRIPTION = "A social media scheduler for creators and small businesses"

/** PostJr's listing in ChatGPT's plugin directory (published 2026-12-01). */
export const CHATGPT_PLUGIN = "https://chatgpt.com/plugins/plugin_asdk_app_6afa38bd175c8191a62e09581cf534df"

/** What PostJr does not do. The features page lists them; llms.txt says "not yet" with the same lines. */
export const NOT_YET: ReadonlyArray<string> = [
  "No post numbers from LinkedIn yet.",
  "No inbox for comments and messages.",
  "No AI post writing or image generation.",
  "No team seats. One person owns a workspace.",
  "No Facebook.",
  "No LinkedIn Company Pages, only personal profiles.",
]

/** What an agent connected to PostJr cannot do. Each line is true of the tool list in apps/worker/src/mcp.ts. */
export const AGENT_CANNOT: ReadonlyArray<string> = [
  "Make or remove API keys, or approve or revoke connected agent apps. Only you can, signed in, in Settings.",
  "Connect a new account. You connect each network yourself. An agent can list your accounts, check a connection and disconnect one.",
  "Change your plan or billing. An agent can read your billing status only.",
  "Delete a published post from TikTok or Instagram. Those networks do not let apps do it, so PostJr marks the copy deleted and gives you the link to delete it there.",
]
