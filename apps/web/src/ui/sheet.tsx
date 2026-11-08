// Sheet from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/sheet), ported to Solid 2: the Dialog, slid in from one edge.
import { omit } from "solid-js"
import { Icon } from "../components/Icons.tsx"
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogPanel, type DialogPanelProps, DialogTitle, DialogTrigger } from "./dialog.tsx"

export const Sheet = Dialog
export const SheetTrigger = DialogTrigger
export const SheetClose = DialogClose
export const SheetHeader = DialogHeader
export const SheetFooter = DialogFooter
export const SheetTitle = DialogTitle
export const SheetDescription = DialogDescription

export type SheetSide = "left" | "right" | "top" | "bottom"

const SIDES: Record<SheetSide, string> = {
  left: "inset-y-0 left-0 h-dvh w-72 max-w-[calc(100vw-3rem)] border-r",
  right: "inset-y-0 right-0 left-auto h-dvh w-72 max-w-[calc(100vw-3rem)] border-l",
  top: "inset-x-0 top-0 h-auto w-full max-w-none border-b",
  bottom: "inset-x-0 top-auto bottom-0 h-auto w-full max-w-none border-t",
}

export const SheetContent = (props: DialogPanelProps & { readonly side?: SheetSide }) => (
  <DialogPanel
    data-slot="sheet-content"
    data-side={props.side ?? "right"}
    {...omit(props, "class", "side", "children")}
    class={["fixed m-0 max-h-none flex-col overflow-y-auto open:flex border-sidebar-border bg-sidebar p-0 text-sidebar-foreground shadow-[0_0_40px_rgba(31,42,55,.25)]", SIDES[props.side ?? "right"], props.class]}
  >
    {props.children}
    <SheetClose variant="ghost" size="icon-sm" class="absolute top-3 right-3" aria-label="Close">
      <Icon name="close" />
    </SheetClose>
  </DialogPanel>
)
