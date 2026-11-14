# PostJr and Postiz for AI agents

## Comparison

Postiz facts are verified against its source at `e0991b2` and its docs on 2026-11-10; evidence and the reasons behind its limits are in [research/postiz-verified.md](research/postiz-verified.md). Postiz is AGPL-3.0: read for behaviour only.

| | PostJr | Postiz |
| --- | --- | --- |
| MCP tools | 46, each a thin adapter over one `HttpApi` endpoint | 22 in the source registry (docs list 13), filtered by what is enabled; includes delete and upload from a URL; no analytics tool |
| Retrying a create | A client ULID `id` makes it safe: the same body replays with no writes, a different body gets 409 | No idempotency key or client id; a retry can post twice |
| API, MCP and CLI agree | One contract; `parity.spec.ts` checks the three return the same bodies | MCP and REST share `PostsService` but map and validate separately, so they can differ |
| Network rules | Checked per account before saving; `check_post` is a dry run using the same function | Checked before creating (MCP and REST); `integrationSchema` is advised, not required |
| Learning the outcome | `wait_for_publications`: one call that returns when posts finish (up to 25 s), driven by workspace events | Best-effort post-published webhooks set up in the app; agents otherwise read posts |
| Lost results | `unconfirmed` state, `resolve_publication` | `posts:missing` and `posts:connect`, a manual reconcile |
| Media from a URL | `upload_media_from_url`, same storage path as upload | `uploadFromUrlTool` |
| Rate limits | None per hour; 20 posts per bulk call; images up to 20 MiB; each network's own limits | 90 requests per hour by default (`API_LIMIT`), on the public create-post and comment routes only, per organisation (per IP if unsigned); MCP and the web app are not throttled |
| Sign-in for agents | Browser OAuth for MCP, with workspace consent and revocation in Settings; API keys still work | OAuth for MCP, device flow for the CLI |
| Networks | 6 | 27 listed in the API docs |
| Analytics, AI media | Not built | Per-channel and per-post analytics in the CLI; image and video generation, clipping |

What PostJr can say it does better: safe retries, one contract with a parity test, and one call that waits for the outcome. What it should not say: that Postiz has no delete, no URL upload, no recovery, or a global hourly cap.

## Work items and contracts

1. **`check_post`**: `POST /v1/posts/check`, accepts `CreatePostInput` (including optional schedule), returns top-level validation problems and per-channel final text, length, limit and problems. It is read-only and shares checks with create/update/schedule. MCP `check_post`; CLI `posts check --file`.
2. **`wait_for_publications`**: `POST /v1/publications/wait`, accepts at most 50 IDs and a timeout no longer than 25 seconds. Returns each current state, external URL and error, plus whether all reached terminal states. Waits for `/v1/events`, not repeated database reads. MCP `wait_for_publications`; CLI `publications wait`.
3. **URL media upload**: `POST /v1/media/from-url`, accepts `{ url, alt? }`; fetches and stores media using the same validation and storage path as upload. Enforce scheme, destination, redirect, byte and timeout limits. MCP `upload_media_from_url`; CLI `media upload-url`.
4. **Agent efficiency**: MCP has concise per-tool summaries that replace the OpenAPI description only in MCP. REST OpenAPI text is unchanged. The JSON Schema exposed by MCP omits field descriptions, while the original Standard Schema validator remains in place. Add optional `view: "brief"` to posts create, bulk, schedule, get and list, plus publications list, get and wait. REST and CLI use a `view` query parameter for GETs and a `view` payload field for writes; MCP uses the same argument. Full answers remain the default.

Each capability starts in the API contract, then gets a thin MCP tool and CLI command. Keep REST, MCP and CLI parity covered in `e2e/specs/parity.spec.ts`. Do not change authentication.

### URL upload safety

`POST /v1/media/from-url` accepts `{ "url": "https://example.com/image.jpg", "alt": "Description" }` and returns the same `Media` as raw upload. The optional alt text becomes the asset's description, used when a post has no explicit alt text. Images share decoding, location stripping and workspace SHA-256 dedupe with raw uploads. Videos share container checks, dimensions/duration limits, location stripping and storage; the server probes remote videos rather than trusting HTTP headers for their facts.

Only HTTPS, public destinations and default ports are accepted, without URL credentials. Host checks cover normalized IPv4, IPv6 and mapped IPv4 literals, private/reserved ranges, localhost and local/internal names. Workers `fetch` cannot reach the Cloudflare account's private network, but can reach public IPs. DNS rebinding beyond these URL/name checks is out of scope for Workers; no DNS pinning is claimed.

Redirects are manual, capped at three, with the same checks at each destination. One 20-second `AbortSignal.timeout` covers fetching headers, redirects and bodies. The image cap is 20 MiB and the video cap is 95,000,000 bytes. Declared oversize bodies are refused after the routing prefix; image streams are counted as they arrive. Remote videos require Content-Length and use the same native pipe to R2 as raw videos, with FixedLengthStream enforcing the exact declared size. Movie duration and video-track dimensions come from bounded MP4/QuickTime box range reads (the existing 16 MiB video-metadata budget), not a decoder dependency in the Worker. Compressed responses are refused. Neither URL suffixes nor response Content-Type select the stored media type, and errors never return the fetched body. URL alt text fills an empty asset description but never overwrites an existing one on deduplication.

The existing `FAKE_PROVIDER_URL` and `FAKE_PROVIDER_TIMEOUT_MS` settings are refused outside non-prod local `alchemy dev` by the deployment guard. Only the configured fake origin gains HTTP/private-host/non-default-port access. Its timeout can shorten the URL-fetch budget for e2e tests; it cannot lengthen the production deadline or be deployed.

## Benchmark

The Playwright benchmark runs against its local Worker and fake provider, using the official MCP client; request and response sizes are the UTF-8 HTTP bodies, excluding setup and `tools/list` from task totals. Approximate tokens are total task bytes divided by four; wall time is measured around each scenario and varies with local scheduling.

Before is measured at `4136075` (tool-list baseline before the benchmark commit); after is measured with the summaries and brief responses. The overlong-post scenario uses an X-like 280-character rule against the fake channel because the fake channel is not an X integration; `check_post` supplies the measured length, then the agent shortens before saving.

| MCP `tools/list` | Before | After | Change |
| --- | ---: | ---: | ---: |
| Bytes (24 tools) | 30,807 | 23,102 | -25.0% |
| Approx. tokens | 7,702 | 5,776 | -25.0% |

| Task | Before: calls / req B / resp B / approx tokens / ms | After: calls / req B / resp B / approx tokens / ms | Token change | Wall change |
| --- | --- | --- | ---: | ---: |
| Publish text to three accounts | 3 / 556 / 3,803 / 1,090 / 1,073 | 3 / 586 / 3,039 / 906 / 1,075 | -16.9% | +0.2% |
| Plan seven posts | 1 / 1,146 / 5,160 / 1,577 / 64 | 1 / 1,161 / 2,486 / 912 / 64 | -42.2% | 0% |
| Fix overlong post | 2 / 815 / 1,355 / 543 / 21 | 2 / 830 / 1,100 / 483 / 21 | -11.0% | 0% |
| Attach URL image and publish | 3 / 550 / 1,550 / 525 / 1,096 | 3 / 600 / 1,094 / 424 / 1,080 | -19.2% | -1.5% |
| Confirm a post went live | 1 / 124 / 1,796 / 480 / 7 | 1 / 139 / 1,020 / 290 / 8 | -39.6% | +14.3% |
| **Totals** | **10 / 3,191 / 13,664 / 4,215 / 2,261** | **10 / 3,316 / 8,739 / 3,015 / 2,248** | **-28.5%** | **-0.6%** |

The MCP tool summaries and compact JSON Schemas reduced `tools/list` by 7,705 bytes overall. Removing field descriptions from MCP JSON Schemas saved 2,545 bytes in a matched intermediate comparison; concise MCP-only summaries account for the rest of the list reduction. Brief answers reduced task response bytes by 4,925 overall; request bytes rose by 125 because each brief call explicitly sends `view` and the unique fake-media URL. Wall time was nearly flat overall, with per-task changes dominated by local scheduling noise.

Reproduce with `bun run --cwd e2e test --grep "measure representative agent work over MCP"`. The test writes and attaches `e2e/results/agent-bench.json`; results are generated locally and are not committed.
