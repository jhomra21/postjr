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
          // fetch works out Content-Length from the body itself.
          HttpClientRequest.setBody(request, HttpBody.raw(body, { contentType: facts.contentType })),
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

/**
 * POST /v1/media/:id/describe. A video sends one frame as the raw body (an
 * image is read from storage), and the answer is written in `language`. Built
 * like `upload`, so the answer and errors decode as the contract declares.
 */
export const describe =
  <E, R>(http: HttpClient.HttpClient.With<E, R>, baseUrl: string) =>
  (id: string, options: { readonly frame?: Blob | undefined; readonly language: string }) =>
    Effect.flatMap(
      HttpApiClient.endpoint(Api, {
        group: "media",
        endpoint: "describe",
        baseUrl,
        httpClient: HttpClient.mapRequest(http, (request) => {
          const withLanguage = HttpClientRequest.setHeader(request, "accept-language", options.language)

          return options.frame ? HttpClientRequest.setBody(withLanguage, HttpBody.raw(options.frame, { contentType: options.frame.type || "application/octet-stream" })) : withLanguage
        }),
      }),
      (call) => call({ params: { id } }),
    )

/**
 * GET /v1/media/:id/file: the stored bytes, which the contract cannot describe
 * as a schema, so this is a plain GET to the contract's own URL. An error
 * status fails as an HttpClientError that toProblem reads like any other.
 */
export const download =
  <E, R>(http: HttpClient.HttpClient.With<E, R>, baseUrl: string) =>
  (id: string) =>
    Effect.flatMap(HttpClient.filterStatusOk(http).get(HttpApiClient.urlBuilder(Api, { baseUrl }).media.file({ params: { id } })), (response) => response.arrayBuffer)
