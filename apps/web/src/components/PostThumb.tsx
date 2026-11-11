import type { Publication } from "@j-post/domain/api"
import { Show } from "solid-js"

const frame = "size-12 shrink-0 rounded-lg border border-rule bg-muted object-cover"

/**
 * A 48px picture of the post's first media, for an agenda row or a phone's calendar card. The publication carries the media id, and the
 * file's address follows from it, so a thumbnail costs no request beyond the file itself. A post with no media draws nothing: no placeholder box.
 */
export const PostThumb = (props: { media: Publication["media"] | undefined }) => (
  <Show when={props.media}>
    {(media) => (
      <Show
        when={media().kind === "video"}
        fallback={<img class={frame} src={`/v1/media/${media().id}/file`} alt="" loading="lazy" width="48" height="48" />}
      >
        {/* The first frame; a video's thumbnail is the browser's own. */}
        <video class={frame} src={`/v1/media/${media().id}/file#t=0.1`} preload="metadata" muted playsinline aria-hidden="true" tabindex="-1" />
      </Show>
    )}
  </Show>
)
