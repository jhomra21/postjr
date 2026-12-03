# AI image generation (images only)

Status: plan approved 2026-12-02; build after the TikTok fixes. Requested 2026-12-02 through the MACROS thread.

Goal: a creator makes a whole TikTok slideshow in PostJr. Type a prompt, pick a model, generate; the image lands in the post's media like an uploaded file.

## Facts checked (2026-12-02)

- PostJr has **no Gemini key**. `apps/worker/src/env.ts`, `infra/` and the `.env` files name none. Gemini needs a new secret, `GEMINI_API_KEY`, from an AI Studio project with billing: Gemini's image models have no free tier.
- PostJr already binds Workers AI (`env.AI`, wrapped by `meter.ts`, used by `describe.ts`).
- Workers AI: 10,000 free neurons a day for the whole Cloudflare account (not per user), then $0.011 per 1,000.
- TikTok already sends `is_aigc` from `settings.aiGenerated` (`tiktok.ts:509,558`).

Cost of one 9:16 image near 768x1344 (six 512px tiles):

| Model | Where | Cost per image | Free images a day (whole account) |
| --- | --- | --- | --- |
| FLUX.1 schnell | Workers AI | about $0.0007 | about 150 |
| FLUX.2 klein 4B | Workers AI | about $0.0017 | about 60 |
| FLUX.2 klein 9B | Workers AI | about $0.015 | 7 |
| Leonardo Lucid Origin | Workers AI | about $0.04 | 2 |
| Nano Banana 2 Lite (gemini-3.1-flash-lite-image) | Gemini | $0.034 | none |
| Nano Banana 2.1 | Gemini | $0.034 (1K) | none |

"Free" models are not free past the shared 10,000 neurons; they are cheap.

## Proposal

- **Models shown:** FLUX.1 schnell ("Fast"), FLUX.2 klein 4B ("Better"), and Nano Banana 2 Lite ("Gemini", best text in images) only when `GEMINI_API_KEY` is set. Ids live in one table in the domain package so adding one is a row.
- **Size and format, never asked:** chosen from the post's accounts. Any TikTok account: 9:16. Otherwise 4:5, which Instagram, Threads, Facebook, X and LinkedIn all show uncropped in feed. Every generated image is stored as JPEG at a size inside every chosen network's limits, so the PNG problem never reaches it.
- **Path:** one function `generateImage(workspaceId, { prompt, model, aspect })` calls the model, then the existing `storeUpload`, so the file gets the same sniffing, caps and media row as an upload. The media row records `generated: { model, prompt }`.
- **API and agents:** `POST /v1/media/generate { prompt, model, postId? }` returns `Media`; CLI `media generate`. Not over MCP: Anthropic's connector review rejects connectors that generate images, so `generate_image` and `list_image_models` were removed from the tools on 2026-12-03. The model list comes from `GET /v1/media/models` (only the ones this install can run). Rows in `SURFACES`.
- **Web:** "Generate image" beside Attach media in a writing card opens a small dialog: prompt, model select, Generate. The tile shows a spinner in place while it runs (no layout shift), then becomes a normal media tile.
- **Limits:** per workspace per day, counted in D1: free plan 10 images, paid plans 100; Gemini images count 5 each. Prompt up to 2,048 characters. A global daily neuron guard in `meter.ts` stops Workers AI generation before the account pays more than a set amount. The answer when a cap is hit says when it resets.
- **Self-hosted:** Workers AI comes with any Cloudflare deploy; without `GEMINI_API_KEY` the Gemini model is not listed, and asking for it answers "not available on this install".
- **Safety:** the FLUX models have no filter of their own. Check each prompt with `@cf/meta/llama-guard-3-8b` (a fraction of a cent) and refuse unsafe ones; Gemini filters itself.
- **AI label:** when a post's media includes a generated image, TikTok's "AI-generated content" setting turns on by default and the TikTok options show it on; the person can turn it off. TikTok's rules require the label on realistic AI content. Other networks' publishing APIs have no image label PostJr can set (unverified per network; checked before building).

## Tests (e2e, written first, each failing before the change)

A fake image model behind `FAKE_PROVIDER_URL`, like the fake networks, returns a fixed PNG so tests never call Workers AI or Gemini.

1. REST `POST /v1/media/generate` with a TikTok post (MCP lists no image tool): media is `image/jpeg`, 9:16, `generated.model` set, attached to the post.
2. Web: the dialog generates into the card; screenshot of the dialog and the tile; no layout shift.
3. The 11th image on a free workspace is refused with the reset time.
4. Without `GEMINI_API_KEY`, the model list omits Gemini and asking for it is refused.
5. A slideshow of 3 generated images publishes to the fake TikTok with `is_aigc: true`.
6. A prompt the guard flags is refused and stores nothing.

## Owner decisions (2026-12-02)

- Gemini: the owner gave PostJr its own key. It is stored as `GEMINI_API_KEY` in `.env.prod` (git-ignored) and is not deployed yet. It lists `gemini-3.1-flash-lite-image`, the model this plan uses. Gemini shows on paid workspaces only (the recommended option; the owner answered with the key, not this choice).
- Caps: 10 images a day on the free plan, 100 on paid plans; a Gemini image counts as 5.
- TikTok AI label: on by default when a generated image is attached; the person can turn it off.
- Safety: no prompt check. Test 6 and the Llama Guard step are dropped.
- Order: built after the TikTok fixes land, because both change `media.ts` and the media upload path.
