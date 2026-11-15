# PostJr plugin for ChatGPT and Codex

The package OpenAI's plugin portal takes for a remote MCP server: `plugin.json` (listing text, review test cases), `mcp.json` (the server and its OAuth settings), one skill and the icon.

```
bun run plugin:chatgpt
```

This writes `plugins/chatgpt/dist/postjr-chatgpt-plugin.zip` (ignored by git). `README.md` stays out of the zip.

Rules the package follows, from [Submit and publish](https://developers.openai.com/plugins/deploy/submission):

- No test account, password or reviewer notes in `plugin.json`. They go in the portal's review details. See `docs/directories/chatgpt.md`.
- No hooks and no `.app.json`.
- One remote MCP server.
- Every URL is HTTPS.

Raise `version` for each new submission. Nothing here is submitted until the owner does it in the portal.
