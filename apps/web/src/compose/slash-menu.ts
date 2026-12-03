import type { Channel, GenerateImageInput, ImageModels, Note } from "@postjr/domain/api"
import { IMAGE_MODEL_IDS, IMAGE_MODELS, IMAGE_PROMPT_MAX } from "@postjr/domain/images"
import { ulid } from "ulid"
import { createMemo, createSignal, flush } from "solid-js"
import type { SlashOption } from "../components/compose/SlashMenu.tsx"
import { NETWORK_LABELS, toLocalInput } from "../format.ts"
import type { Draft } from "./draft.ts"
import { preferredImageModel } from "./image-model.ts"
import { commands, isSlashCommand, matches, slashAt, type SlashCommand } from "./slash.ts"
import type { SaveMode } from "./session.ts"
import { parseWhen } from "./when.ts"

type SlashState = NonNullable<ReturnType<typeof slashAt>>

/** The writing card a command is typed in: 0 is the post, 1 its first reply. */
type Field = { readonly element: HTMLTextAreaElement; readonly part: number }

type Target = { readonly group: { readonly id: string; readonly name: string }; readonly members: ReadonlyArray<string> }

export const createSlashMenu = (deps: {
  readonly channels: () => ReadonlyArray<Channel>
  readonly targets: () => ReadonlyArray<Target>
  readonly selectedChannels: () => ReadonlyArray<Channel>
  readonly draft: () => Draft
  readonly setDraft: (update: (draft: Draft) => void) => void
  readonly setTab: (id: string) => void
  readonly save: (mode: SaveMode) => Promise<void>
  readonly addPart: () => void
  readonly openFilePicker: () => void
  readonly addNote: (note: typeof Note.Type) => boolean
  readonly imageModels: () => typeof ImageModels.Type
  readonly generate: (request: Pick<typeof GenerateImageInput.Type, "prompt" | "model">, part: number) => void
}) => {
  const [state, setState] = createSignal<SlashState | null>(null)
  const [field, setField] = createSignal<Field | null>(null)
  const [active, setActive] = createSignal(0)
  const [ticks, setTicks] = createSignal<string[]>([])
  const [rangeAnchor, setRangeAnchor] = createSignal<number | null>(null)
  const [arrowSinceInput, setArrowSinceInput] = createSignal(false)

  /** A note belongs to the post, not to a reply, so a reply card is not offered /note. */
  const offered = (part: number) => (part === 0 ? commands : commands.filter(({ command }) => command !== "note"))

  const options = createMemo<ReadonlyArray<SlashOption>>(() => {
    const current = state()

    if (!current) return []
    const { command, query, token, argument } = current
    const draft = deps.draft()

    if (!command) return offered(field()?.part ?? 0).filter((item) => matches(item.label, token)).map((item) => ({ id: item.command, label: item.label }))

    if (command === "to") return deps.channels().filter((channel) => matches(`${channel.handle} ${channel.displayName ?? ""}`, query)).map((channel) => ({
      id: channel.id, label: channel.handle, detail: `${NETWORK_LABELS[channel.network]}${draft.selected.includes(channel.id) ? " · Chosen" : ""}${channel.status !== "active" ? " · Needs reconnect" : ""}`,
      channel, selected: ticks().includes(channel.id) || draft.selected.includes(channel.id), disabled: channel.status !== "active",
    }))

    if (command === "group") return deps.targets().filter(({ group }) => matches(group.name, query)).map(({ group, members }) => ({
      id: group.id, label: group.name, detail: `${members.length} accounts${members.every((id) => draft.selected.includes(id)) ? " · Chosen" : ""}`,
      selected: ticks().includes(group.id) || members.every((id) => draft.selected.includes(id)),
    }))

    if (command === "copy") return deps.selectedChannels().filter((channel) => matches(`${channel.handle} ${channel.displayName ?? ""}`, query)).map((channel) => ({
      id: channel.id, label: channel.handle, detail: NETWORK_LABELS[channel.network], channel,
    }))

    if (command === "image") {
      const { models, used, limit } = deps.imageModels()
      const today = `${used} of ${limit} today`

      if (!argument) return [{ id: "image", label: "Describe the image", detail: today, disabled: true }]
      const tooLong = argument.length > IMAGE_PROMPT_MAX

      return models.map((model, index) => {
        const weight = IMAGE_MODELS.find((candidate) => candidate.id === model.id)?.weight ?? 1
        const facts = [...(weight > 1 ? [`Counts as ${weight}`] : []), ...(index === 0 ? [today] : [])].join(" · ")

        return { id: model.id, label: `Generate with ${model.label}`, detail: tooLong ? `Over ${IMAGE_PROMPT_MAX} characters` : facts || undefined, disabled: tooLong }
      })
    }

    if (command === "schedule") {
      const result = parseWhen(query)

      return [{ id: "schedule", label: result && "at" in result ? result.label : "Schedule time", detail: result && "error" in result ? result.error : undefined, disabled: !result || "error" in result }]
    }

    return commands.filter((item) => item.command === command).map((item) => ({ id: item.command, label: item.label }))
  })

  const close = () => {
    setState(null)
    setTicks([])
    setRangeAnchor(null)
  }

  const write = (part: number, edit: (text: string) => string) => deps.setDraft((draft) => {
    const card = part === 0 ? draft : draft.thread[part - 1]

    if (card) card.body = edit(card.body)
  })

  const onInput = (element: HTMLTextAreaElement, part: number) => {
    const parsed = slashAt(element.value, element.selectionStart)
    setField({ element, part })

    const recognized = parsed !== null && (
      parsed.command === "" ||
      offered(part).some(({ command }) => command.startsWith(parsed.command))
    )

    const noArguments = ["now", "draft", "attach", "note", "reply"].includes(parsed?.command ?? "")
    const closesWithoutArguments = parsed !== null && noArguments && /\s/.test(parsed.token.slice(parsed.command.length))

    setState(recognized && !closesWithoutArguments ? parsed : null)
    // /image opens on the model the person used last.
    setActive(parsed?.command === "image" && parsed.argument ? Math.max(0, deps.imageModels().models.findIndex((model) => model.id === preferredImageModel(deps.imageModels().models))) : 0)
    setTicks([])
    setRangeAnchor(null)
    setArrowSinceInput(false)
  }

  const replaceCommandText = (current: SlashState) => {
    const target = field()
    write(target?.part ?? 0, (text) => text.slice(0, current.start) + text.slice(current.end))
    close()
    queueMicrotask(() => {
      target?.element.focus()
      target?.element.setSelectionRange(current.start, current.start)
    })
  }

  const perform = (command: SlashCommand, current: SlashState) => {
    const scheduled = command === "schedule" ? parseWhen(current.query) : null

    if (scheduled && "error" in scheduled) return

    replaceCommandText(current)
    // A save reads the draft at once, and must not see the command text still in it.
    flush()

    if (command === "now") void deps.save("now")

    if (command === "schedule" && scheduled && "at" in scheduled) deps.setDraft((draft) => { draft.at = toLocalInput(scheduled.at) })

    if (command === "draft") void deps.save("draft")

    if (command === "reply") deps.addPart()

    if (command === "attach") deps.openFilePicker()

    if (command === "note") {
      const note = { id: ulid(), name: "note.txt", text: "" }

      if (!deps.addNote(note)) return
    }
  }

  const choose = (index: number) => {
    const current = state()
    const option = options()[index]

    if (!current || !option || option.disabled) return

    if (current.command === "schedule") return perform("schedule", current)

    if (current.command === "image") {
      const model = IMAGE_MODEL_IDS.find((id) => id === option.id)
      const part = field()?.part ?? 0

      if (!model) return
      replaceCommandText(current)
      // The tile is added to the card the command was typed in, so its text must already be gone.
      flush()

      return deps.generate({ prompt: current.argument, model }, part)
    }

    if (!current.command) {
      if (!isSlashCommand(option.id)) return
      const picked = option.id

      if (["to", "group", "copy", "schedule", "image"].includes(picked)) {
        const typed = `/${picked} `
        write(field()?.part ?? 0, (text) => `${text.slice(0, current.start)}${typed}${text.slice(current.end)}`)
        setState({ start: current.start, end: current.start + typed.length, command: picked, query: "", token: `${picked} `, argument: "" })
        setActive(0)
      } else perform(picked, current)

      return
    }

    if (current.command === "to") deps.setDraft((draft) => {
      const ids = ticks().length ? ticks() : [option.id]
      draft.selected = [...new Set([...draft.selected, ...ids])]
    })
    else if (current.command === "group") {
      const ids = ticks().length ? ticks() : [option.id]
      ids.forEach((id) => {
        const group = deps.targets().find((candidate) => candidate.group.id === id)

        if (group) deps.setDraft((draft) => { draft.selected = [...new Set([...draft.selected, ...group.members])] })
      })
    } else if (current.command === "copy") deps.setTab(option.id)
    else if (isSlashCommand(current.command)) return perform(current.command, current)

    replaceCommandText(current)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const current = state()

    if (!current) return false

    if (event.key === "Escape") {
      event.preventDefault()
      close()

      return true
    }

    const enabled = options().filter((option) => !option.disabled)

    // A disabled /image row ("Describe the image") still takes Enter, so it does not add a line to the text.
    if (enabled.length === 0 && current.command !== "image") return false

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      setArrowSinceInput(true)
      const next = Math.max(0, Math.min(options().length - 1, active() + (event.key === "ArrowDown" ? 1 : -1)))
      setActive(next)

      if (event.shiftKey && ["to", "group"].includes(current.command)) {
        const anchor = rangeAnchor() ?? active()
        setRangeAnchor(anchor)
        setTicks(options().slice(Math.min(anchor, next), Math.max(anchor, next) + 1).filter((option) => !option.disabled).map((item) => item.id))
      }

      return true
    }

    if (event.key === " " && ["to", "group"].includes(current.command) && arrowSinceInput()) {
      event.preventDefault()
      const option = options()[active()]

      if (option && !option.disabled) setTicks((ids) => ids.includes(option.id) ? ids.filter((id) => id !== option.id) : [...ids, option.id])

      return true
    }

    if (event.key === "Enter") {
      event.preventDefault()
      choose(active())

      return true
    }

    return false
  }

  return { state, field: () => field()?.element, options, active, onInput, onKeyDown, choose, hover: setActive, close }
}
