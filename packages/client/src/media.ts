import { Api } from "@j-post/domain/api"
import { Effect } from "effect"
import { HttpBody, HttpClient, HttpClientRequest } from "effect/http"
import { HttpApiClient } from "effect/http-api"

/** What the upload endpoint needs beside the bytes: the type, and a video's size and length. */
export interface UploadFacts {
  readonly contentType: string
  readonly width?: number | undefined
  readonly height?: number | undefined
  readonly durationMs?: number | undefined
}

/**
 * POST /v1/media. The file is the raw body, which a derived call cannot send,
 * so each upload builds the contract's own call for that endpoint over a
 * client that attaches the body: success and errors still decode as the
 * contract declares them (Media, Invalid, TooLarge).
 */
export const upload =
  <E, R>(http: HttpClient.HttpClient.With<E, R>, baseUrl: string) =>
  (body: Blob | Uint8Array, facts: UploadFacts) =>
    Effect.flatMap(
      HttpApiClient.endpoint(Api, {
        group: "media",
        endpoint: "upload",
        baseUrl,
        httpClient: HttpClient.mapRequest(http, (request) =>
          HttpClientRequest.setBody(request, HttpBody.raw(body, { contentType: facts.contentType, contentLength: body instanceof Blob ? body.size : body.byteLength })),
        ),
      }),
      (call) =>
        call({
          headers: {
            "x-media-width": facts.width === undefined ? undefined : String(facts.width),
            "x-media-height": facts.height === undefined ? undefined : String(facts.height),
            "x-media-duration-ms": facts.durationMs === undefined ? undefined : String(facts.durationMs),
          },
        }),
    )
