import type { Publication } from "@postjr/domain/api"
import { Show } from "solid-js"
import { Video } from "../ui/video.tsx"

const SIZES = {
  // Inside a container under 170px wide (a narrow week card) the words get the whole width.
  xs: { box: "size-7 @max-[170px]:hidden", px: "28" },
  sm: { box: "size-8", px: "32" },
  md: { box: "size-12", px: "48" },
  lg: { box: "size-14", px: "56" },
} as const

const frame = "shrink-0 rounded-lg border border-rule bg-muted object-cover"

/**
 * A picture of the post's first media: 48px for an agenda row or a phone's calendar card, 32px on a week card, 56px beside a History post.
 * The publication carries the media id, and the file's address follows from it, so a thumbnail costs no request beyond the file itself.
 * A post with no media draws nothing: no placeholder box.
 */
export const PostThumb = (props: { media: Publication["media"] | undefined; size?: keyof typeof SIZES }) => {
  const size = () => SIZES[props.size ?? "md"]

  return (
    <Show when={props.media}>
      {(media) => (
        <Show
          when={media().kind === "video"}
          fallback={<img class={`${frame} ${size().box}`} src={`/v1/media/${media().id}/file`} alt="" loading="lazy" width={size().px} height={size().px} />}
        >
          {/* The frame at 0.1s; a video's thumbnail is the browser's own. */}
          <Video class={`${frame} ${size().box}`} src={`/v1/media/${media().id}/file#t=0.1`} preload="metadata" muted playsinline aria-hidden="true" tabindex="-1" />
        </Show>
      )}
    </Show>
  )
}
