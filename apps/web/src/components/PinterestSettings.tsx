import type { Channel } from "@postjr/domain/api"
import { pinterestProblems, type PinterestSettings } from "@postjr/domain/networks"
import { createMemo, For, Loading, Show } from "solid-js"
import { getPinterestBoards, messageOf } from "../api.ts"

/**
 * Where a Pin goes: one of the account's boards, and optionally a section of it. There is no default board, because a
 * default would pin to a board the person never chose. Only the ids are kept; Pinterest's developer guidelines forbid
 * keeping what its API returns, so the names are read from Pinterest each time the card is shown.
 */
export interface PinterestDraft {
  /** Empty until the person chooses. */
  readonly boardId: string
  /** Empty for no section. */
  readonly boardSectionId: string
}

export const pinterestDraft = (s?: PinterestSettings): PinterestDraft => ({ boardId: s?.boardId ?? "", boardSectionId: s?.boardSectionId ?? "" })

/** The settings to send: undefined until a board is chosen. */
export const pinterestSettings = (d: PinterestDraft | undefined): PinterestSettings | undefined =>
  d?.boardId ? { boardId: d.boardId, ...(d.boardSectionId !== "" && { boardSectionId: d.boardSectionId }) } : undefined

/** What keeps the post from being sent: no board chosen yet. */
export const pinterestIssues = (d: PinterestDraft | undefined) => pinterestProblems(pinterestSettings(d))

const CONTROL = "t-control h-8 max-w-48 rounded-field border border-control bg-card px-2 [@media(pointer:coarse)]:h-11"

/** One read of Pinterest: the boards, and the sections of `boardId` when one is chosen. A failure is kept as its message. */
const readOf = (channelId: () => string, boardId: () => string) =>
  createMemo(async () => {
    try {
      return { ok: true as const, ...(await getPinterestBoards(channelId(), boardId())) }
    } catch (e) {
      return { ok: false as const, error: messageOf(e) }
    }
  })

/** The board, and its section when it has any, chosen where the Pin is previewed. Pinterest's answer to a failed read is shown in place of the selects. */
export const PinterestBoardsInline = (props: { channel: Channel; draft: PinterestDraft; onChange: (patch: Partial<PinterestDraft>) => void }) => {
  const read = readOf(() => props.channel.id, () => props.draft.boardId)

  return (
    <Loading fallback={null}>
      <Show when={read()} keyed>
        {(r) =>
          r.ok ? (
            <>
              <label class="inline-flex items-center gap-1.5">
                Board
                <select
                  class={CONTROL}
                  aria-label="Board for this Pin"
                  value={props.draft.boardId}
                  onChange={(e) => props.onChange({ boardId: e.currentTarget.value, boardSectionId: "" })}
                >
                  <option value="" disabled>Choose…</option>
                  <For each={r.boards}>{(board) => <option value={board.id}>{board.privacy === "SECRET" ? `${board.name} (secret)` : board.name}</option>}</For>
                </select>
              </label>
              <Show when={r.sections.length > 0}>
                <label class="inline-flex items-center gap-1.5">
                  Section
                  <select class={CONTROL} aria-label="Board section for this Pin" value={props.draft.boardSectionId} onChange={(e) => props.onChange({ boardSectionId: e.currentTarget.value })}>
                    <option value="">None</option>
                    <For each={r.sections}>{(section) => <option value={section.id}>{section.name}</option>}</For>
                  </select>
                </label>
              </Show>
            </>
          ) : (
            <span class="text-rust-ink" role="alert">{r.error}</span>
          )
        }
      </Show>
    </Loading>
  )
}
