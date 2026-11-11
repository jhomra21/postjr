import { For } from "solid-js"

export type ComposeMode = "write" | "canvas"

const MODES: ReadonlyArray<{ readonly mode: ComposeMode; readonly label: string }> = [
  { mode: "write", label: "Write" },
  { mode: "canvas", label: "Canvas" },
]

/** Write is the editor with its previews beside it; Canvas is the pannable workspace behind a docked editor. */
export const ModeSwitch = (props: { mode: ComposeMode; onMode: (mode: ComposeMode) => void }) => (
  <div class="inline-flex rounded-full border border-border bg-card p-0.5 shadow-sm" role="group" aria-label="Compose view">
    <For each={MODES}>
      {({ mode, label }) => (
        <button
          class={`h-7 rounded-full px-3 text-[13px] font-medium ${props.mode === mode ? "bg-sea-soft text-primary" : "text-muted-foreground hover:text-foreground"}`}
          type="button"
          aria-pressed={props.mode === mode ? "true" : "false"}
          onClick={() => props.onMode(mode)}
        >
          {label}
        </button>
      )}
    </For>
  </div>
)
