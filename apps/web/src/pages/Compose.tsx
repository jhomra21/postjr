import { type ComposerHandle, type ComposerProps, createComposer } from "../compose/session.ts"
import { Composer } from "../components/compose/Composer.tsx"
import { isCanvasMedia } from "@j-post/domain/api"
import { useNavigate, useParams } from "@solidjs/router"
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js"
import { api, ApiError, getMedia, getPost } from "../api.ts"
import { CanvasMedia } from "../components/canvas/CanvasMedia.tsx"
import { CanvasNote } from "../components/canvas/CanvasNote.tsx"
import { Stage } from "../components/canvas/Stage.tsx"
import type { JSX } from "@solidjs/web"
import { DraftsButton, DraftsRail, rememberDraft, savedLabel, useRailOpen } from "../components/DraftsRail.tsx"
import { type ComposeMode, ModeSwitch } from "../components/compose/ModeSwitch.tsx"
import { Preview } from "../components/previews/Preview.tsx"
import { PreviewColumn } from "../components/previews/PreviewColumn.tsx"
import { readStored, writeStored } from "../storage.ts"
import { pendingSave } from "../compose/autosave.ts"
import { toDraft } from "../compose/draft.ts"
import { useNarrow } from "../viewport.ts"

const MODE_KEY = "j-post.compose-mode"

const Compose = (props: ComposerProps & {
  /** The button that reopens a closed drafts rail; empty while the rail is open or on a phone. */
  readonly drafts: () => JSX.Element
  /** On a phone the drafts list opens under the title row; empty on a desktop, where the rail is a column beside the page. */
  readonly rail: () => JSX.Element
}) => {
  const composer = createComposer(props)

  const {
    editNote, attachNote, draft, files, narrow, dropping, addFiles, setStage, inPost, moveItem, session,
    onCanvasDragAt, onCanvasDrop, addToPost, removeItem, selectedChannels, dockHeight, byChannel, setOverride,
    ghost, keyboard, setDock, setTab, slashMenu,
  } = composer

  /** A preview's "Edit this version": the editor switches to that account's text. */
  const editVersion = (id: string) => {
    slashMenu.close()
    setTab(id)
  }

  let previewsRow: HTMLDivElement | undefined

  const [mode, setMode] = createSignal<ComposeMode>(readStored(MODE_KEY) === "canvas" ? "canvas" : "write")

  const chooseMode = (next: ComposeMode) => {
    setMode(next)
    writeStored(MODE_KEY, next)
  }

  const canvas = () => !narrow() && mode() === "canvas"

  return (
    // From md up the page is the editor with its previews beside it; in Canvas mode it is the stage with the editor docked over its bottom edge and the previews above it. A phone gets the editor alone, in flow.
    <div class={`relative min-w-0 md:h-dvh md:flex-1 ${canvas() ? "md:overflow-hidden" : "md:overflow-y-auto"}`}>
      <Show when={canvas()}>
        <Stage
          ref={setStage}
          toolbar={<>{props.drafts()}<ModeSwitch mode={mode()} onMode={chooseMode} /></>}
          items={draft.canvas}
          over={dropping() === "canvas"}
          onFiles={(dropped, at) => void addFiles(dropped, "canvas", at)}
          covered={() => composer.dock().offsetHeight + (previewsRow?.offsetHeight ?? 0)}
        >
          {(camera) => <>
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
                  onMoved={(now) => (now ? session.now() : session.soon())}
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
                  onMoved={(now) => (now ? session.now() : session.soon())}
                  onDropToPost={() => attachNote(item.noteId)} />
              }}
            </For>
          </>}
        </Stage>
      </Show>
      <Show when={selectedChannels().length > 0 && canvas()}>
        <div class="pointer-events-none absolute inset-x-0 top-0 flex min-h-0 flex-col items-center justify-end overflow-hidden" style={{ bottom: `${dockHeight()}px` }}>
          {/* Only the cards take the pointer; the row's empty space leaves the canvas under it reachable. */}
          <div ref={(el) => (previewsRow = el)} class="*:pointer-events-auto flex min-h-0 max-h-[min(40dvh,100%)] max-w-full items-end gap-3 overflow-x-auto overflow-y-auto px-7 pt-3 pb-2" data-testid="previews">
            {/* Keyed by id: a channels refetch returns new objects, and remounting a card would drop its focus and open state. */}
              <For each={selectedChannels()} keyed={byChannel}>{(c) => <Preview channel={c()} draft={draft} onText={(text) => setOverride(c().id, text)} onEdit={() => editVersion(c().id)} />}</For>
          </div>
        </div>
      </Show>
      <Show when={ghost()}>
        {(g) => (
          <div class="pointer-events-none fixed z-50 size-16 -translate-1/2 overflow-hidden rounded-field border border-border bg-card opacity-90 shadow-lg" style={{ left: `${g().x}px`, top: `${g().y}px` }} data-testid="drag-ghost" aria-hidden="true">
            <Show when={g().media.kind === "video"} fallback={<img src={g().media.url} alt="" class="size-full object-cover" />}>
              <video src={g().media.url} preload="metadata" muted class="size-full object-cover" />
            </Show>
          </div>
        )}
      </Show>
      {/* In Write mode this column is the heading over the editor (at least 560px, taking what the previews leave) with the previews in a 400px column to its right, which fold under it in a narrower window; in Canvas mode it does not lay anything out, and the dock below sits over the stage. */}
      <div class={canvas() ? "contents" : "md:mx-auto md:flex md:max-w-[1120px] md:flex-wrap md:items-start md:gap-x-8 md:px-8 md:pt-6"}>
        <Show when={!canvas()}>
          <div class="flex w-full items-start justify-between gap-4 px-5 pt-4 pb-1 md:px-0 md:pt-0 md:pb-4">
            <div class="min-w-0">
              {/* `props.post` is any post opened by address, drafts included; a draft is still the post being made, so only one with copies on the networks (scheduled or published) is an edit. */}
              <h1 class="title">{composer.everywhere() ? "Edit post" : props.post ? "Edit draft" : "New post"}</h1>
              <div class="wave mt-1 mb-1.5 w-[84px] opacity-45" aria-hidden="true" />
              <p class="t-meta text-muted-foreground" data-testid="draft-state">{composer.everywhere() ? "Scheduled" : props.post ? `Saved ${savedLabel(props.post.updatedAt, new Date())}` : "Draft"}</p>
            </div>
            <div class="flex items-center gap-2">{props.drafts()}<Show when={!narrow()}><ModeSwitch mode={mode()} onMode={chooseMode} /></Show></div>
          </div>
          <Show when={narrow()}>{props.rail()}</Show>
        </Show>
        {/* The dock spans the width for its scroll; beside the column the stage still takes the pointer. */}
        <div
          ref={setDock}
          class={canvas()
            ? "px-5 pt-5 pb-7 [&>div]:mx-auto [&>div]:max-w-[680px] md:pointer-events-none md:absolute md:inset-x-0 md:bottom-0 md:max-h-[78dvh] md:overflow-y-auto md:px-7 md:pb-5"
            : "min-w-0 px-5 pt-3 pb-7 max-md:[&>div]:mx-auto max-md:[&>div]:max-w-[680px] md:flex-1 md:basis-[560px] md:px-0 md:pt-0 md:pb-10"}
          style={{ "padding-bottom": narrow() && keyboard() > 0 ? `calc(1.75rem + ${keyboard()}px)` : undefined }}
          data-composer
        >
          <Composer composer={composer} strip={narrow() || (!canvas() && draft.canvas.length > 0)} />
        </div>
        <Show when={!narrow() && !canvas()}>
          <PreviewColumn channels={selectedChannels()} draft={draft} copyId={composer.copyId} onText={setOverride} onEdit={editVersion} />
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
const EditPost = (props: { id: string; ref: (handle: ComposerHandle) => void; drafts: () => JSX.Element; rail: () => JSX.Element }) => {
  /** Null once the post is gone: deleted here, in another tab, or by an agent. A live refetch then 404s. */
  const post = createMemo(async () => {
    try {
      return await getPost(props.id)
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null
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

          const [media, assets] = await Promise.all([
            Promise.all(initial.media.map(async (ref) => toDraft(await getMedia(ref.assetId), ref.alt ?? ""))),
            Promise.all([...new Set(initial.canvas.filter(isCanvasMedia).map((c) => c.assetId))].map((assetId) => getMedia(assetId))),
          ])

          return { initial, media, assets }
        })

        return <Show when={loaded()}>{(ready) => <Compose post={untrack(ready).initial} media={untrack(ready).media} assets={untrack(ready).assets} ref={props.ref} drafts={props.drafts} rail={props.rail} />}</Show>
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
  let composer: ComposerHandle | undefined
  /** What the page shows: a post to edit, or a fresh composer. A new object on each change, so the keyed Show remounts. */
  const [view, setView] = createSignal<{ readonly id?: string }>({ id: params.id })
  createEffect(
    () => params.id,
    (id) => {
      if (created() !== undefined && id === created()) return

      if (created() === undefined && id === view().id) return
      setCreated(undefined)
      setView({ id })
    },
  )
  /** The draft on screen: the one opened, or the one this composer created. */
  const current = () => view().id ?? created()
  createEffect(current, (id) => {
    if (id) rememberDraft(id)
  })

  const open = async (id: string) => {
    if (id === current()) return

    if (composer && !(await composer.settle())) return
    navigate(`/posts/${id}`)
  }

  /** A desktop shows the button only once the rail is closed; a phone always, as the control that opens its list. */
  const drafts = () => <Show when={narrow() || !railOpen()}><DraftsButton open={narrow() && railOpen()} onToggle={toggleRail} /></Show>
  const rail = () => <DraftsRail current={current()} open={railOpen()} narrow={narrow()} onToggle={toggleRail} onOpen={(id) => void open(id)} />

  return (
    <div class={narrow() ? "" : "md:flex md:h-dvh"}>
      <Show when={!narrow()}>{rail()}</Show>
      <Show when={view()} keyed>
        {(v) =>
          v.id ? (
            <EditPost id={v.id} ref={(h) => (composer = h)} drafts={drafts} rail={rail} />
          ) : (
            <Compose
              drafts={drafts}
              rail={rail}
              ref={(h) => (composer = h)}
              onCreated={(id) => {
                setCreated(id)
                navigate(`/posts/${id}`, { replace: true })
              }}
            />
          )}
      </Show>
    </div>
  )
}
