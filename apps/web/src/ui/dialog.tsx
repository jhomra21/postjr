// Dialog from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/dialog), ported to Solid 2 on the platform's <dialog>:
// showModal() traps focus and makes the page inert, Escape closes, and focus returns to the element that opened it.
import type { JSX } from "@solidjs/web"
import { Predicate } from "effect"
import { type Accessor, createContext, createEffect, createSignal, createUniqueId, omit, Show, useContext } from "solid-js"
import { Icon } from "../components/Icons.tsx"
import { Button, buttonVariants, type ButtonProps } from "./button.tsx"
import { createPresence } from "./presence.ts"

interface DialogState {
  readonly open: Accessor<boolean>
  readonly setOpen: (open: boolean) => void
  readonly titleId: string
  readonly descriptionId: string
  readonly presence: ReturnType<typeof createPresence>
}

const DialogContext = createContext<DialogState>()

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Tab past the last control goes to the first, and back: the browser would otherwise hand focus to its own UI. */
const cycleFocus = (dialog: HTMLDialogElement, event: KeyboardEvent) => {
  if (event.key !== "Tab") return
  const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((node) => node.checkVisibility())
  const first = items[0]
  const last = items.at(-1)

  if (!first || !last) return

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

export interface DialogProps {
  readonly open?: boolean
  readonly onOpenChange?: (open: boolean) => void
  readonly children: JSX.Element
}

/** Holds the open state: controlled through `open` and `onOpenChange`, or kept here when `open` is not passed. */
export const Dialog = (props: DialogProps) => {
  const id = createUniqueId()
  const [local, setLocal] = createSignal(false)
  const open = () => props.open ?? local()
  const presence = createPresence(open, (node) => node instanceof HTMLDialogElement && node.close())

  const setOpen = (next: boolean) => {
    if (props.open === undefined) setLocal(next)
    props.onOpenChange?.(next)
  }

  return <DialogContext value={{ open, setOpen, presence, titleId: `dialog-${id}-title`, descriptionId: `dialog-${id}-description` }}>{props.children}</DialogContext>
}

/** Lazy dialog content stays intact while its panel exits. */
export const DialogBody = (props: { children: JSX.Element }) => {
  const dialog = useContext(DialogContext)

  return <Show when={dialog.presence.mounted()}>{props.children}</Show>
}

export const DialogTrigger = (props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) => {
  const dialog = useContext(DialogContext)

  return (
    <button
      data-slot="dialog-trigger"
      type="button"
      aria-haspopup="dialog"
      aria-expanded={dialog.open() ? "true" : "false"}
      {...omit(props, "onClick", "class")}
      class={buttonVariants({ variant: "ghost", class: props.class })}
      onClick={(e) => {
        dialog.setOpen(true)

        if (Predicate.isFunction(props.onClick)) props.onClick(e)
      }}
    />
  )
}

export interface DialogPanelProps extends JSX.DialogHtmlAttributes<HTMLDialogElement> {
  /** `alertdialog` for a confirmation: a click outside does nothing, and DialogContent draws no close button. */
  readonly role?: "dialog" | "alertdialog"
}

/** The <dialog> behind DialogContent and SheetContent; its own cancel, close, click and keydown handlers are not overridable. */
export const DialogPanel = (props: DialogPanelProps) => {
  const dialog = useContext(DialogContext)
  let el!: HTMLDialogElement
  let opener: Element | null = null
  createEffect(
    () => dialog.open(),
    (open) => {
      if (open && !el.open) {
        opener = document.activeElement
        el.showModal()
      }
    },
  )

  return (
    <dialog
      ref={(node) => { el = node; dialog.presence.ref(node) }}
      aria-labelledby={dialog.titleId}
      aria-describedby={dialog.descriptionId}
      {...omit(props, "onCancel", "onClose", "onClick", "onKeyDown")}
      onKeyDown={(e) => cycleFocus(el, e)}
      // Escape: the open state follows at once, not when the queued close event arrives, so a key pressed right after sees it closed.
      onCancel={(event) => { event.preventDefault(); dialog.setOpen(false) }}
      onClose={() => {
        // The event is queued, so one from an earlier close can arrive after the dialog was shown again; it must not close that one.
        if (el.open) return

        // Escape and close() both end here; focus goes back to whatever opened the dialog.
        if (dialog.open()) dialog.setOpen(false)

        if (opener instanceof HTMLElement) opener.focus()
        opener = null
      }}
      onClick={(e) => {
        if (props.role !== "alertdialog" && e.target === el) dialog.setOpen(false)
      }}
    />
  )
}

export const DialogContent = (props: DialogPanelProps & { readonly showCloseButton?: boolean }) => {
  const dialog = useContext(DialogContext)

  return (
    <DialogPanel
      data-slot="dialog-content"
      {...omit(props, "class", "children", "showCloseButton")}
      class={[
        "m-auto w-[min(480px,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-border bg-card p-0 text-card-foreground shadow-[0_20px_60px_rgba(31,42,55,.25)]",
        props.class,
      ]}
    >
      {/* minmax(0,1fr): a grid track otherwise grows to its widest child, so a wide field pushes the dialog's content past the screen. */}
      <div class="relative grid grid-cols-[minmax(0,1fr)] gap-4 p-5">
        {props.children}
        <Show when={props.showCloseButton ?? props.role !== "alertdialog"}>
          <Button data-slot="dialog-close" variant="ghost" size="icon-sm" class="absolute! top-3 right-3" aria-label="Close" onClick={() => dialog.setOpen(false)}>
            <Icon name="close" />
          </Button>
        </Show>
      </div>
    </DialogPanel>
  )
}

/** Leaves room for the close button, which grows to 44px on a touch screen. */
export const DialogHeader = (props: JSX.HTMLAttributes<HTMLDivElement>) => <div data-slot="dialog-header" {...omit(props, "class")} class={["flex flex-col gap-1.5 pr-8 [@media(pointer:coarse)]:pr-12", props.class]} />

export const DialogFooter = (props: JSX.HTMLAttributes<HTMLDivElement>) => (
  <div data-slot="dialog-footer" {...omit(props, "class")} class={["flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", props.class]} />
)

export const DialogTitle = (props: JSX.HTMLAttributes<HTMLHeadingElement>) => {
  const dialog = useContext(DialogContext)

  return <h2 data-slot="dialog-title" id={dialog.titleId} {...omit(props, "class")} class={["t-head", props.class]} />
}

export const DialogDescription = (props: JSX.HTMLAttributes<HTMLParagraphElement>) => {
  const dialog = useContext(DialogContext)

  return <p data-slot="dialog-description" id={dialog.descriptionId} {...omit(props, "class")} class={["t-meta text-muted-foreground", props.class]} />
}

/** A button that closes the dialog; styled like Button. */
export const DialogClose = (props: ButtonProps) => {
  const dialog = useContext(DialogContext)

  return (
    <Button
      data-slot="dialog-close"
      {...omit(props, "onClick")}
      onClick={(e) => {
        dialog.setOpen(false)

        if (Predicate.isFunction(props.onClick)) props.onClick(e)
      }}
    />
  )
}
