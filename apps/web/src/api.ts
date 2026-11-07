import type {
  ApiKey, Channel, CreatePostInput, DeleteFromNetworksInput, DeleteFromNetworksResult, DeletePostsResult, Me, Media, OAuthNetwork, Post, PostInput as PostSchema,
  Publication, PublicationDetail, TikTokCreator, UpdatePostInput,
} from "@j-post/domain/api"
import { query, revalidate } from "@solidjs/router"

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Per-field or per-channel problems from a 422. */
    readonly problems: Record<string, ReadonlyArray<string>> = {},
  ) {
    super(message)
  }
}

export class NetworkError extends Error {}

const request = async <T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}, keepalive = false): Promise<T> => {
  const init: RequestInit = { method, headers }
  if (body instanceof Blob) {
    init.body = body
    init.headers = { ...headers, "content-type": body.type || "application/octet-stream" }
  } else if (body !== undefined) {
    init.body = JSON.stringify(body)
    init.keepalive = keepalive && new TextEncoder().encode(init.body).byteLength < 60_000
    init.headers = { ...headers, "content-type": "application/json" }
  }
  const response = await fetch(path, init).catch((error: unknown) => {
    throw new NetworkError(error instanceof Error ? error.message : String(error))
  })
  if (response.status === 204) return undefined as T
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(response.status, data?.message ?? `Request failed (${response.status})`, data?.problems)
  return data as T
}

export interface Health {
  readonly ok: boolean
  readonly signIn: { readonly github: boolean; readonly google: boolean }
  /** This instance can send mail: password reset and email verification. */
  readonly mail: boolean
  /** Networks that need the owner's developer app, and whether this instance has it. */
  readonly networks: { readonly threads: boolean; readonly instagram: boolean; readonly tiktok: boolean; readonly x: boolean }
  readonly testNetwork: boolean
}

/** Display size after rotation, and duration: the API stores video without decoding it. */
export interface VideoFacts {
  readonly width: number
  readonly height: number
  readonly durationMs: number
}

export type PostInput = typeof PostSchema.Type

export const getHealth = query(() => request<Health>("GET", "/v1/health"), "health")
export const getMe = query(() => request<Me>("GET", "/v1/me"), "me")
export const getChannels = query(() => request<Array<Channel>>("GET", "/v1/channels"), "channels")
export const getPost = query((id: string) => request<Post>("GET", `/v1/posts/${id}`), "post")
export const getMedia = query((id: string) => request<Media>("GET", `/v1/media/${id}`), "media")
export const getPublications = query(
  (states: string) => request<Array<Publication>>("GET", `/v1/publications?state=${encodeURIComponent(states)}&limit=200`),
  "publications",
)
/** A TikTok channel's posting options, read from TikTok each time the composer shows them, as TikTok requires. */
export const getTikTokCreator = query((channelId: string) => request<typeof TikTokCreator.Type>("GET", `/v1/channels/${channelId}/tiktok`), "tiktok-creator")
export const getApiKeys = query(() => request<Array<ApiKey>>("GET", "/v1/api-keys"), "api-keys")
export const getPosts = query(() => request<Array<Post>>("GET", "/v1/posts?limit=200"), "posts")

const mutate = async <T>(keys: ReadonlyArray<string>, run: () => Promise<T>) => {
  const result = await run()
  // revalidate starts the refetches and returns at once.
  revalidate([...keys])
  return result
}

const CONTENT = ["publications", "post", "posts"]

export const api = {
  createPost: (input: typeof CreatePostInput.Type) => mutate(CONTENT, () => request<Post>("POST", "/v1/posts", input, {}, !!input.schedule)),
  updatePost: (id: string, input: typeof UpdatePostInput.Type) => mutate(CONTENT, () => request<Post>("PATCH", `/v1/posts/${id}`, input, {}, !!input.schedule)),
  schedule: (id: string, channelIds: ReadonlyArray<string>, dueAt?: number) =>
    mutate(CONTENT, () => request<Post>("POST", `/v1/posts/${id}/schedule`, { channelIds, dueAt })),
  cancel: (id: string) => mutate(CONTENT, () => request<Post>("POST", `/v1/posts/${id}/cancel`)),
  /**
   * Returns once the server has deleted the post, without waiting for lists to
   * refresh: the editor that deleted it navigates away first, and refetching
   * the deleted post under it would hang on its 404.
   */
  deletePost: async (id: string) => {
    await request<void>("DELETE", `/v1/posts/${id}`)
    revalidate(["publications", "posts"])
  },
  resolve: (id: string, resolution: { url: string } | { retry: true } | { cancel: true }) =>
    mutate(CONTENT, () => request<PublicationDetail>("POST", `/v1/publications/${id}/resolve`, resolution)),
  deletePublication: (id: string) => mutate(CONTENT, () => request<PublicationDetail>("POST", `/v1/publications/${id}/delete`)),
  markDeleted: (id: string) => mutate(CONTENT, () => request<PublicationDetail>("POST", `/v1/publications/${id}/mark-deleted`)),
  deleteFromNetworks: (input: typeof DeleteFromNetworksInput.Type) =>
    mutate(CONTENT, () => request<typeof DeleteFromNetworksResult.Type>("POST", "/v1/publications/delete", input)),
  /** Like deletePost, does not wait for lists to refresh, so an editor can leave first. */
  deletePosts: async (postIds: ReadonlyArray<string>, fromNetworks = false) => {
    const result = await request<typeof DeletePostsResult.Type>("POST", "/v1/posts/delete", { postIds, fromNetworks })
    revalidate(["publications", "posts"])
    return result
  },
  upload: (file: Blob, video?: VideoFacts) =>
    request<Media>(
      "POST",
      "/v1/media",
      file,
      video && {
        "x-media-width": String(video.width),
        "x-media-height": String(video.height),
        "x-media-duration-ms": String(video.durationMs),
      },
    ),
  describe: (id: string, frame?: Blob, language = navigator.language) =>
    request<{ alt: string }>("POST", `/v1/media/${id}/describe`, frame, { "accept-language": language }),
  connectFake: (handle: string) => mutate(["channels"], () => request<Channel>("POST", "/v1/channels/fake", { handle })),
  connectBluesky: (identifier: string, appPassword: string, service?: string, channelId?: string) =>
    mutate(["channels"], () => request<Channel>("POST", "/v1/channels/bluesky", { identifier, appPassword, service: service || undefined, channelId })),
  startMastodon: (instance: string) => request<{ url: string }>("POST", "/v1/channels/mastodon/connect", { instance }),
  startOAuth: (network: typeof OAuthNetwork.Type) => request<{ url: string }>("POST", `/v1/channels/oauth/${network}/connect`),
  /** Where to send the browser to sign the channel's account in again. */
  reconnect: (id: string) => request<{ url: string }>("POST", `/v1/channels/${id}/reconnect`),
  checkChannel: (id: string) => mutate(["channels"], () => request<Channel>("POST", `/v1/channels/${id}/check`)),
  disconnect: (id: string) => mutate(["channels", ...CONTENT], () => request<void>("DELETE", `/v1/channels/${id}`)),
  createKey: (name: string) => mutate(["api-keys"], () => request<ApiKey & { key: string }>("POST", "/v1/api-keys", { name })),
  revokeKey: (id: string) => mutate(["api-keys"], () => request<void>("DELETE", `/v1/api-keys/${id}`)),
}
