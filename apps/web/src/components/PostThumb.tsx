import { createMemo, Loading, Show } from "solid-js"
import { getMedia, getPosts } from "../api.ts"

const frame = "size-12 shrink-0 rounded-lg border border-rule bg-muted object-cover"

const Thumb = (props: { assetId: string }) => {
  const media = createMemo(() => getMedia(props.assetId))

  return (
    <Show
      when={media().kind === "video"}
      fallback={<img class={frame} src={media().url} alt="" loading="lazy" width="48" height="48" />}
    >
      {/* The first frame; a video's thumbnail is the browser's own. */}
      <video class={frame} src={`${media().url}#t=0.1`} preload="metadata" muted playsinline aria-hidden="true" tabindex="-1" />
    </Show>
  )
}

/**
 * A 48px picture of the post's first media, for an agenda row or a phone's calendar card. A post with no media, or one outside the posts
 * the list has loaded, draws nothing: no placeholder box.
 */
export const PostThumb = (props: { postId: string }) => {
  const posts = createMemo(() => getPosts())
  const assetId = createMemo(() => posts().find((post) => post.id === props.postId)?.media[0]?.assetId)

  return (
    <Loading fallback={null}>
      <Show when={assetId()}>{(id) => <Thumb assetId={id()} />}</Show>
    </Loading>
  )
}
