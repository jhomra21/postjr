import { Invalid } from "@postjr/domain/api"
import { Effect } from "effect"
import { run } from "./db.ts"
import { storeUpload } from "./media-upload.ts"
import { checkedUrl, fetchPublic, outboundSignal, refused } from "./outbound.ts"

export const mediaFromUrl = (workspaceId: string, input: { readonly url: string; readonly alt?: string }) =>
  Effect.gen(function* () {
    const url = yield* Effect.try({ try: () => checkedUrl(input.url, "media"), catch: () => refused("media") })
    const signal = outboundSignal()

    const downloaded = yield* Effect.tryPromise({
      try: async () => {
        const { response, url: target } = await fetchPublic(url, "media", signal, { accept: "image/*, video/mp4, video/quicktime", "accept-encoding": "identity" })

        if (!response.ok || (response.headers.get("content-encoding") && response.headers.get("content-encoding") !== "identity")) {
          await response.body?.cancel()
          throw new Invalid({ message: `Could not fetch media from ${target.hostname}.` })
        }

        return { response, url: target.href }
      },
      catch: (cause) => cause instanceof Invalid ? cause : new Invalid({ message: `Could not fetch media from ${url.hostname}.` }),
    })

    const asset = yield* storeUpload(workspaceId, downloaded.response, { url: downloaded.url, signal }).pipe(
      Effect.mapError((error) => error.message === "Could not read the remote video." ? new Invalid({ message: `Could not fetch media from ${url.hostname}.` }) : error),
      Effect.catchDefect(() => Effect.fail(new Invalid({ message: `Could not fetch media from ${url.hostname}.` }))),
    )

    if (input.alt !== undefined) yield* run("UPDATE media_asset SET description = ?1 WHERE id = ?2 AND workspace_id = ?3 AND (description IS NULL OR description = '')", input.alt, asset.id, workspaceId)

    return asset
  })
