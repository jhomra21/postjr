# J-Post and Postiz for AI agents

## Comparison

| | J-Post (this checkout) | Postiz (public reference) |
| --- | --- | --- |
| MCP surface | 24 tools over the `HttpApi` contract; tools call the API through its derived client | 13 MCP tools |
| Scheduling workflow | `schedule_post` accepts the API's schedule fields; `/v1/events` is an event signal | An agent must call `integrationSchema` for each platform before posting |
| Publication status | `/v1/events` notifies on changes; the API exposes publication reads | Agent polls for status |
| Media | Raw upload and `POST /v1/media/from-url`; MCP `upload_media_from_url`, CLI `media upload-url` | MCP can upload media from a URL |
| Post creation limits | No per-hour create limit found in this repo | Create-post is limited to 90-100 requests/hour |
| Client consistency | REST, MCP and CLI use `packages/domain/src/api.ts` and its derived client | Not verified here |

The API now provides a dry-run post check, an event-driven wait endpoint, and server-side URL media upload. Agent-efficiency work remains below.

## Work items and contracts

1. **`check_post`**: `POST /v1/posts/check`, accepts `CreatePostInput` (including optional schedule), returns top-level validation problems and per-channel final text, length, limit and problems. It is read-only and shares checks with create/update/schedule. MCP `check_post`; CLI `posts check --file`.
2. **`wait_for_publications`**: `POST /v1/publications/wait`, accepts at most 50 IDs and a timeout no longer than 25 seconds. Returns each current state, external URL and error, plus whether all reached terminal states. Waits for `/v1/events`, not repeated database reads. MCP `wait_for_publications`; CLI `publications wait`.
3. **URL media upload**: `POST /v1/media/from-url`, accepts `{ url, alt? }`; fetches and stores media using the same validation and storage path as upload. Enforce scheme, destination, redirect, byte and timeout limits. MCP `upload_media_from_url`; CLI `media upload-url`.
4. **Agent efficiency**: measure MCP tool-list and representative tasks; shorten MCP-only descriptions without changing OpenAPI contract text. Add optional `view: "brief"` to list/get/create/schedule endpoints and tools, returning only IDs, states, due times and URLs.

Each capability starts in the API contract, then gets a thin MCP tool and CLI command. Keep REST, MCP and CLI parity covered in `e2e/specs/parity.spec.ts`. Do not change authentication.

### URL upload safety

`POST /v1/media/from-url` accepts `{ "url": "https://example.com/image.jpg", "alt": "Description" }` and returns the same `Media` as raw upload. The optional alt text becomes the asset's description, used when a post has no explicit alt text. Images share decoding, location stripping and workspace SHA-256 dedupe with raw uploads. Videos share container checks, dimensions/duration limits, location stripping and storage; the server probes remote videos rather than trusting HTTP headers for their facts.

Only HTTPS, public destinations and default ports are accepted, without URL credentials. Host checks cover normalized IPv4, IPv6 and mapped IPv4 literals, private/reserved ranges, localhost and local/internal names. Workers `fetch` cannot reach the Cloudflare account's private network, but can reach public IPs. DNS rebinding beyond these URL/name checks is out of scope for Workers; no DNS pinning is claimed.

Redirects are manual, capped at three, with the same checks at each destination. One 20-second `AbortSignal.timeout` covers fetching headers, redirects and bodies. The image cap is 20 MiB and the video cap is 95,000,000 bytes. Declared oversize bodies are refused after the routing prefix; image streams are counted as they arrive. Remote videos require Content-Length and use the same native pipe to R2 as raw videos, with FixedLengthStream enforcing the exact declared size. Movie duration and video-track dimensions come from bounded MP4/QuickTime box range reads (the existing 16 MiB video-metadata budget), not a decoder dependency in the Worker. Compressed responses are refused. Neither URL suffixes nor response Content-Type select the stored media type, and errors never return the fetched body. URL alt text fills an empty asset description but never overwrites an existing one on deduplication.

The existing `FAKE_PROVIDER_URL` and `FAKE_PROVIDER_TIMEOUT_MS` settings are refused outside non-prod local `alchemy dev` by the deployment guard. Only the configured fake origin gains HTTP/private-host/non-default-port access. Its timeout can shorten the URL-fetch budget for e2e tests; it cannot lengthen the production deadline or be deployed.

## Benchmark method

`bun e2e/bench/agent-tokens.ts` will run against the e2e harness or a local instance and fake network. It measures MCP `tools/list` plus five tasks: publish text to three accounts and confirm; plan seven posts; correct an X over-limit post using `check_post`; attach URL media and publish; confirm a post went live. Record tool-call count, request and response bytes, approximate tokens (bytes divided by four), and wall time. Store repeatable output in `e2e/results/agent-bench.json` (do not commit results); copy the latest before/after numbers here.

## Benchmark results

Not measured yet.
