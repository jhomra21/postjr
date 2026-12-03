import type { GenerateImageInput } from "@postjr/domain/api"
import { IMAGE_MODEL_IDS, IMAGE_PROMPT_MAX } from "@postjr/domain/images"
import { createMemo, createSignal, For, Loading } from "solid-js"
import { getImageModels } from "../../api.ts"
import { preferredImageModel } from "../../compose/image-model.ts"
import { buttonVariants } from "../../ui/button.tsx"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../ui/dialog.tsx"
import { inputClass } from "../../ui/input.tsx"
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx"
import { Icon } from "../Icons.tsx"

/** The prompt and model of one image; the picture is made after the dialog closes, in a tile that is already in the post. */
type Request = Pick<typeof GenerateImageInput.Type, "prompt" | "model">

const Form = (props: { onGenerate: (request: Request) => void }) => {
  const [prompt, setPrompt] = createSignal("")
  const [model, setModel] = createSignal("")
  const models = createMemo(() => getImageModels())
  const chosen = () => model() || preferredImageModel(models().models)
  const picked = () => IMAGE_MODEL_IDS.find((id) => id === chosen())
  const ready = () => prompt().trim() !== "" && picked() !== undefined

  return (
    <>
      <div class="space-y-3">
        <label class="block">
          <span class="label">Describe the image</span>
          <textarea class={[inputClass, "mt-1 min-h-24 resize-y"]} maxlength={IMAGE_PROMPT_MAX} value={prompt()} onInput={(e) => setPrompt(e.currentTarget.value)} />
        </label>
        <label class="block">
          <span class="label">Model</span>
          <select class={[inputClass, "mt-1"]} value={chosen() ?? ""} onChange={(e) => setModel(e.currentTarget.value)}>
            <For each={models().models}>{(m) => <option value={m.id} selected={m.id === chosen()}>{m.label}</option>}</For>
          </select>
        </label>
        <p class="t-meta text-muted-foreground">{models().used} of {models().limit} images today. A Gemini image counts as 5.</p>
      </div>
      <DialogFooter>
        <DialogClose variant="secondary">Cancel</DialogClose>
        <DialogClose disabled={!ready()} onClick={() => props.onGenerate({ prompt: prompt().trim(), model: picked()! })}>Generate</DialogClose>
      </DialogFooter>
    </>
  )
}

/** Generate image, beside Attach media: a small dialog, then a tile in the post that fills in when the model answers. */
export const GenerateImage = (props: { label: string; onGenerate: (request: Request) => void }) => {
  const [open, setOpen] = createSignal(false)

  return (
    <>
      <Tooltip>
        <TooltipTrigger class={buttonVariants({ variant: "ghost", size: "icon", class: "[@media(pointer:coarse)]:size-11" })} type="button" aria-label={props.label} onClick={() => setOpen(true)}>
          <Icon name="sparkle" />
        </TooltipTrigger>
        <TooltipContent>{props.label}</TooltipContent>
      </Tooltip>
      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Generate an image</DialogTitle>
            <DialogDescription>It is added to this post as a photo.</DialogDescription>
          </DialogHeader>
          <Loading fallback={<p class="t-meta text-muted-foreground">Reading your models…</p>}>
            <Form onGenerate={props.onGenerate} />
          </Loading>
        </DialogContent>
      </Dialog>
    </>
  )
}
