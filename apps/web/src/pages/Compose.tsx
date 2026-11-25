import { type ComposerHandle, type ComposerProps, createComposer } from "../compose/session.ts"
import { Composer } from "../components/compose/Composer.tsx"
import { PostActions, SaveState } from "../components/compose/PostActions.tsx"
import { isCanvasMedia, type MediaRef, type Post } from "@postjr/domain/api"
import { useNavigate, useParams } from "@solidjs/router"
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js"
import { api, ApiError, getMedia, getPost } from "../api.ts"
import { boundsOf } from "../canvas/camera.ts"
import { CanvasMedia } from "../components/canvas/CanvasMedia.tsx"
import { CanvasNote } from "../components/canvas/CanvasNote.tsx"
import { Stage } from "../components/canvas/Stage.tsx"
import type { JSX } from "@solidjs/web"
import { DraftsButton, DraftsRail, rememberDraft, savedLabel, useRailOpen } from "../components/DraftsRail.tsx"
import { PreviewColumn } from "../components/previews/PreviewColumn.tsx"
import { discardedHere, pendingSave } from "../compose/autosave.ts"
import { toDraft } from "../compose/draft.ts"
import { partsStatus, worstLabel } from "../format.ts"
import { useNarrow } from "../viewport.ts"
import { Video } from "../ui/video.tsx"

/** The previews column beside the editor: what the stage leaves after the editor's full 680px, between 240 and 360px, so the editor keeps the room its send row needs. */
const PREVIEWS_WIDTH = "clamp(240px, calc(100cqw - 680px - 4rem), 360px)"

/** The gutter between the editor, the previews and the canvas items (24px). */
const DOCK_GAP = 24

/** What Fit keeps around the media library; the free region starts this much closer to the editor so the library sits DOCK_GAP from it, and at the editor's 16px left edge. */
const STAGE_PADDING = 16

/** The editor's width: up to 680px, shrinking on a narrow stage so the previews column still fits beside it. */
const dockWidth = (previews: boolean) => previews ? `clamp(420px, calc(100cqw - ${PREVIEWS_WIDTH} - 4rem), 680px)` : "min(680px, calc(100cqw - 2rem))"

const Compose = (props: ComposerProps & {
  /** The phone's Drafts button, which folds the list open; empty on a desktop, where it sits at the screen's corner. */
  readonly drafts: () => JSX.Element
  /** On a phone the drafts list opens under the title row; empty on a desktop, where the rail is a column beside the page. */
  readonly rail: () => JSX.Element
}) => {
  const composer = createComposer(props)

  const {
    editNote, attachNote, draft, files, narrow, dropping, addFiles, setStage, inPost, moveItem, session,
    onCanvasDragAt, onCanvasDrop, addToPost, removeItem, selectedChannels, setOverride,
    ghost, keyboard, setTab, slashMenu,
  } = composer

  /** A preview's "Edit this version": the editor switches to that account's text. */
  const editVersion = (id: string) => {
    slashMenu.close()
    setTab(id)
  }

  /** `props.post` is any post opened by address, drafts included; a draft is still the post being made, so only one with copies on the networks (scheduled or published) is an edit. */
  const title = () => composer.everywhere() ? "Edit post" : props.post ? "Edit draft" : "New post"

  /** The editor and the previews column side by side; Fit leaves their box out. */
  let row: HTMLElement | undefined
  /** The column shows once an account is chosen. */
  const previewsShown = () => !narrow() && selectedChannels().length > 0

  /** What the editor and the previews leave of the stage: the larger of the strip beside them and the band below them. */
  const free = ({ width, height }: { width: number; height: number }) => {
    const right = (row?.offsetLeft ?? 0) + (row?.offsetWidth ?? 0) + DOCK_GAP - STAGE_PADDING
    const bottom = (row?.offsetTop ?? 0) + (row?.offsetHeight ?? 0) + DOCK_GAP - STAGE_PADDING
    const beside = { x: right, y: 0, width: width - right, height }
    const below = { x: 0, y: bottom, width, height: height - bottom }

    return beside.width * beside.height > below.width * below.height ? beside : below
  }

  // The clock DraftsRail's labels use: read when the post arrives, never on a timer.
  const now = createMemo(() => (props.post, new Date()))

  /** A copy of a thread with some parts out and the next one waiting: the post is publishing, not scheduled. */
  const partial = () => props.post?.publications.find((p) => p.betweenParts)

  /** Where the post stands: what its copies read as (scheduled, publishing, published, failed, deleted) once it has some, else how long ago the draft was saved. */
  const stateWord = () => (partial() ? "Publishing" : props.post ? (composer.everywhere() ? worstLabel(props.post.publications) : `Saved ${savedLabel(props.post.updatedAt, now())}`) : "Draft")

  /** The title row: the page title and the post's state at the left; Save draft, the "…" menu and, on a phone, Drafts at the right. It is as wide as the tray, and reads its own width. */
  const titleRow = (
    <div class="@container flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
      <div class="min-w-32 flex-1 basis-0">
        <h1 class="title">{title()}</h1>
        <div class="wave mt-1 mb-1.5 w-[84px] opacity-45" aria-hidden="true" />
        <p class="t-meta text-muted-foreground">
          <span data-testid="draft-state">{stateWord()}<Show when={partial()}>{(copy) => <span data-testid="parts-status"> · {partsStatus(copy())}</span>}</Show></span>
          <SaveState composer={composer} />
        </p>
      </div>
      <div class="pointer-events-auto flex shrink-0 items-center gap-2">
        <PostActions composer={composer} />
        {props.drafts()}
      </div>
    </div>
  )

  return (
    // From md up the page is the stage with the title over its top left corner and, under it, the editor and the previews column side by side, tops aligned. A phone has no stage: the title, then the editor in flow.
    // clip, not hidden: a hidden box still scrolls when a focused field deep in the tray is brought into view, which moved the whole stage up and left the canvas short of the bottom.
    <div class="relative md:@container min-w-0 md:h-dvh md:flex-1 md:overflow-clip">
      <Show when={!narrow()}>
        <Stage
          ref={setStage}
          items={draft.canvas}
          over={dropping() === "canvas"}
          onFiles={(dropped, at) => void addFiles(dropped, "canvas", at)}
          free={free}
          padding={STAGE_PADDING}
        >
          {(camera) => <>
            {/* Names the group above its top-left corner, drawn at reading size whatever the zoom. */}
            <Show when={boundsOf(draft.canvas.filter(isCanvasMedia))}>
              {(bounds) => <p class="pointer-events-none absolute w-max origin-top-left t-meta text-muted-foreground" style={{ left: `${bounds().x}px`, top: `${bounds().y - 4 / camera().z}px`, transform: `scale(${1 / camera().z}) translateY(-100%)` }}><span class="t-head text-foreground">Media library</span> · drag onto the post</p>}
            </Show>
            <For each={draft.canvas.filter(isCanvasMedia)}>
              {(item, index) => {
                // One asset can sit on the canvas twice: the item itself, not its asset, says which copy was touched.
                const itemIndex = () => draft.canvas.indexOf(item)

                return <CanvasMedia
                  item={item}
                  index={index()}
                  file={files[item.assetId]!}
                  inPost={inPost(item.assetId)}
                  zoom={() => camera().z}
                  onMove={(x, y) => moveItem(itemIndex(), x, y)}
                  onMoved={session.arrange}
                  onDragAt={onCanvasDragAt}
                  onDrop={(e) => onCanvasDrop(item.assetId, e)}
                  onAdd={() => void addToPost(item.assetId)}
                  onRemove={() => removeItem(itemIndex())}
                />
              }}
            </For>
            <For each={draft.canvas.filter((item) => "noteId" in item)}>
              {(item) => {
                const note = () => draft.notes.find((candidate) => candidate.id === item.noteId)!
                const itemIndex = () => draft.canvas.findIndex((canvasItem) => "noteId" in canvasItem && canvasItem.noteId === item.noteId)

                return <CanvasNote item={item} note={note()} inPost={draft.attachedNotes.includes(item.noteId)} zoom={() => camera().z}
                  onMove={(x, y) => moveItem(itemIndex(), x, y)}
                  onEdit={(text) => editNote(item.noteId, text)}
                  onAdd={() => attachNote(item.noteId)}
                  onRemove={() => removeItem(itemIndex())}
                  onMoved={session.arrange}
                  onDropToPost={() => attachNote(item.noteId)} />
              }}
            </For>
          </>}
        </Stage>
        {/* The row is the tray's width, so its actions end on the tray's right edge; its controls take the pointer, the rest leaves the canvas under it reachable. */}
        <div class="pointer-events-none absolute top-3 left-4 z-10" style={{ width: dockWidth(previewsShown()) }}>{titleRow}</div>
      </Show>
      <Show when={ghost()}>
        {(g) => (
          <div class="pointer-events-none fixed z-50 size-16 -translate-1/2 overflow-hidden rounded-field border border-border bg-card opacity-90 shadow-lg" style={{ left: `${g().x}px`, top: `${g().y}px` }} data-testid="drag-ghost" aria-hidden="true">
            <Show when={g().media.kind === "video"} fallback={<img src={g().media.url} alt="" class="size-full object-cover" />}>
              <Video src={g().media.url} preload="metadata" muted class="size-full object-cover" />
            </Show>
          </div>
        )}
      </Show>
      <Show when={narrow()}>
        <div class="w-full px-5 pt-4 pb-1">{titleRow}</div>
        {props.rail()}
      </Show>
      {/* From md up the editor starts under the title row, left-aligned with the title, the previews column beside it with the same top. Each grows to the window's foot and scrolls inside; the editor's send zone sits under its scroller, so the scroll bar stops above the zone's divider. */}
      <div ref={(el) => (row = el)} class="px-5 pt-3 md:pointer-events-none md:absolute md:top-24 md:left-4 md:flex md:items-start md:gap-6 md:p-0" style={{ "padding-bottom": narrow() ? `calc(1.75rem + ${keyboard()}px)` : undefined }}>
        <div
          class="md:pointer-events-auto md:flex md:max-h-[calc(100dvh-8rem)] md:flex-col md:overflow-clip md:rounded-card md:border md:border-border md:bg-background md:shadow-[0_1px_2px_rgba(31,42,55,.05),0_8px_24px_rgba(31,42,55,.06)]"
          style={{ width: narrow() ? undefined : dockWidth(previewsShown()) }}
          data-composer
        >
          <Composer composer={composer} />
        </div>
        <Show when={previewsShown()}>
          {/* The heading hangs above the column (PreviewColumn), so the first card's top is the editor card's top. The scroller is not positioned, so the heading is not clipped by it. */}
          <aside class="pointer-events-auto relative" style={{ width: PREVIEWS_WIDTH }} aria-label="Previews">
            <div class="max-h-[calc(100dvh-8rem)] overflow-y-auto">
              <PreviewColumn layout="column" channels={selectedChannels()} draft={draft} copyId={composer.copyId} onText={setOverride} onEdit={editVersion} onAddMedia={composer.addMediaFor} onShareMedia={composer.shareOwnMedia} onTikTok={composer.setTikTok} onYouTube={composer.setYouTube} onPinterest={composer.setPinterest} />
            </div>
          </aside>
        </Show>
      </div>
    </div>
  )
}

/**
 * Keyed on the post id, not the fetched object: live updates refetch the post,
 * and remounting the composer on each refetch would throw away unsaved edits.
 * Each attachment's facts load once, for the network rules; the canvas items'
 * assets load the same way.
 */
const EditPost = (props: { id: string; ref: (handle: ComposerHandle) => void; drafts: () => JSX.Element; rail: () => JSX.Element; onCreated: (id: string) => void; onDiscarded: (id: string) => void }) => {
  let last: Post | null = null

  /** Null once the post is gone: deleted in another tab, or by an agent. A live refetch then 404s. A draft this composer emptied and deleted keeps its composer, as it is. */
  const post = createMemo(async () => {
    try {
      return (last = await getPost(props.id))
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return discardedHere(props.id) ? last : null
      throw e
    }
  })

  const id = createMemo(() => post()?.id)

  return (
    <Show
      when={id()}
      keyed
      fallback={<p class="t-body p-7 text-muted-foreground">This post was deleted. <a class="link" href="/agenda">Back to the agenda</a></p>}
    >
      {(postId) => {
        const loaded = createMemo(async () => {
          const cached = untrack(post)!
          // A save its last composer sent as it closed may still be landing: open at the revision it writes.
          const pending = pendingSave(postId)
          await pending
          // The cached copy predates the save that was landing; read the newer one, or the next save is refused as edited elsewhere.
          const initial = pending ? await api.post(postId) : cached

          const draftMedia = (refs: ReadonlyArray<MediaRef>) => Promise.all(refs.map(async (ref) => toDraft(await getMedia(ref.assetId), ref.alt ?? "")))

          const [media, assets, variantMedia, threadMedia] = await Promise.all([
            draftMedia(initial.media),
            Promise.all([...new Set(initial.canvas.filter(isCanvasMedia).map((c) => c.assetId))].map((assetId) => getMedia(assetId))),
            Promise.all(initial.variants.flatMap((v) => (v.media ? [draftMedia(v.media).then((list) => [v.channelId, list] as const)] : []))).then(Object.fromEntries),
            Promise.all(initial.thread.map((part) => draftMedia(part.media))),
          ])

          return { initial, media, assets, variantMedia, threadMedia }
        })

        return <Show when={loaded()}>{(ready) => <Compose post={untrack(ready).initial} media={untrack(ready).media} variantMedia={untrack(ready).variantMedia} threadMedia={untrack(ready).threadMedia} assets={untrack(ready).assets} ref={props.ref} drafts={props.drafts} rail={props.rail} onCreated={props.onCreated} onDiscarded={props.onDiscarded} />}</Show>
      }}
    </Show>
  )
}

/**
 * One page for /compose and /posts/:id, so a new draft can take its id in the
 * URL after its first autosave without remounting: the route is the same, only
 * the param changes. Any other change of the param opens that post, or a
 * fresh composer when it is gone. The drafts rail sits beside the composer;
 * opening a draft from it waits for a pending save, so nothing typed is lost.
 */
export const ComposePage = () => {
  const params = useParams<{ id?: string }>()
  const navigate = useNavigate()
  const narrow = useNarrow()
  const [railOpen, toggleRail] = useRailOpen()
  /** The new draft this page created; its id arriving in the URL is not a new post to open. */
  const [created, setCreated] = createSignal<string>()
  /** A draft emptied and deleted while on screen: the URL goes back to /compose, and the composer stays, focus and all. */
  const [discarded, setDiscarded] = createSignal<string>()
  let composer: ComposerHandle | undefined
  /** What the page shows: a post to edit, or a fresh composer. A new object on each change, so the keyed Show remounts. */
  const [view, setView] = createSignal<{ readonly id?: string }>({ id: params.id })
  createEffect(
    () => params.id,
    (id) => {
      if (created() !== undefined && id === created()) return

      if (id === undefined && discarded() !== undefined) return

      if (created() === undefined && id === view().id) return
      setCreated(undefined)
      setDiscarded(undefined)
      setView({ id })
    },
  )
  /** The draft on screen: the one opened, or the one this composer created; none while its emptied row is gone. */
  const current = () => (discarded() !== undefined ? undefined : view().id ?? created())

  const onCreated = (id: string) => {
    setDiscarded(undefined)
    setCreated(id)
    navigate(`/posts/${id}`, { replace: true })
  }

  const onDiscarded = (id: string) => {
    setDiscarded(id)
    setCreated(undefined)
    navigate("/compose", { replace: true })
  }

  createEffect(current, (id) => {
    if (id) rememberDraft(id)
  })

  const open = async (id: string) => {
    if (id === current()) return

    if (composer && !(await composer.settle())) return
    navigate(`/posts/${id}`)
  }

  /** On a phone the title row holds the button that folds the list open. A desktop draws it at the screen's top-right corner instead, below. */
  const drafts = () => <Show when={narrow()}><DraftsButton open={railOpen()} onToggle={toggleRail} /></Show>
  const rail = () => <DraftsRail current={current()} open={railOpen()} narrow={narrow()} onToggle={toggleRail} onOpen={(id) => void open(id)} />

  return (
    <div class={narrow() ? "" : "relative md:flex md:h-dvh"}>
      <Show when={view()} keyed>
        {(v) =>
          v.id ? (
            <EditPost id={v.id} ref={(h) => (composer = h)} drafts={drafts} rail={rail} onCreated={onCreated} onDiscarded={onDiscarded} />
          ) : (
            <Compose drafts={drafts} rail={rail} ref={(h) => (composer = h)} onCreated={onCreated} onDiscarded={onDiscarded} />
          )}
      </Show>
      <Show when={!narrow()}>{rail()}</Show>
      {/* A closed rail leaves its button where the rail opens: the screen's top-right corner, level with the rail's own header. */}
      <Show when={!narrow() && !railOpen()}>
        <div class="absolute top-2 right-3 z-10"><DraftsButton onToggle={toggleRail} /></div>
      </Show>
    </div>
  )
}
