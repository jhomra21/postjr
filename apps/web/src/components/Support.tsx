import { SUPPORT, type SupportKind } from "@postjr/domain/api"
import { createMemo, createSignal, For, Loading, Show } from "solid-js"
import { api, getMe } from "../api.ts"
import { bundleBuild } from "../build.ts"
import { field, useAction } from "../form.ts"
import { Button } from "../ui/button.tsx"
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog.tsx"
import { inputClass } from "../ui/input.tsx"
import { Textarea } from "../ui/textarea.tsx"
import { toast } from "../ui/toast.tsx"
import { SettingRow, SettingsCard } from "./SettingsCard.tsx"

type Kind = typeof SupportKind.Type

const KINDS: ReadonlyArray<readonly [Kind, string]> = [
  ["bug", "Report a problem"],
  ["question", "Ask a question"],
  ["idea", "Suggest an idea"],
]

/** What each kind is for, under its name in Settings' Help section. */
const HINTS: Record<Kind, string> = {
  bug: "Something broke, or a post did not go out.",
  question: "How something works, or which plan fits.",
  idea: "A network, feature or change you want.",
}

const SUPPORT_ADDRESS = "support@postjr.com"

/** The kind the dialog opens on, or null while it is closed. One dialog serves the account menu, Settings' Help section and the command palette. */
const [opened, setOpened] = createSignal<Kind | null>(null)

export const openSupport = (kind: Kind = "bug") => setOpened(kind)

const Form = (props: { kind: Kind; onDone: () => void }) => {
  const me = createMemo(() => getMe())
  const [message, setMessage] = createSignal("")
  const { busy, error, run } = useAction()

  const send = (form: HTMLFormElement) =>
    run(async () => {
      const kind = KINDS.find(([id]) => id === field(form, "kind"))?.[0] ?? props.kind
      const context = { build: bundleBuild(), userAgent: navigator.userAgent.slice(0, SUPPORT.contextChars), viewport: `${innerWidth}x${innerHeight}` }
      await api.sendSupport({ kind, message: message().trim(), page: location.pathname, context })
      props.onDone()
      toast({ title: "Thanks, we got it. We'll reply by email." })
    })

  return (
    <form
      class="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        void send(event.currentTarget)
      }}
    >
      <label class="block">
        <span class="label">What is it about?</span>
        <select name="kind" class={[inputClass, "[@media(pointer:coarse)]:h-11"]} value={props.kind}>
          {KINDS.map(([id, label]) => <option value={id}>{label}</option>)}
        </select>
      </label>
      <label class="block">
        <span class="label">Message</span>
        <Textarea
          name="message"
          class="max-h-[50dvh] min-h-40! [field-sizing:content]"
          maxlength={SUPPORT.messageChars}
          value={message()}
          onInput={(e) => setMessage(e.currentTarget.value)}
          disabled={busy()}
        />
      </label>
      <p class="t-meta text-muted-foreground">
        Includes the page you're on and your browser version.{" "}
        <Loading fallback={null}>We reply to {me().email}.</Loading>
      </p>
      <Show when={error()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
      <DialogFooter>
        <DialogClose variant="secondary" disabled={busy()}>Cancel</DialogClose>
        <Button type="submit" pending={busy()} disabled={message().trim() === ""}>Send</Button>
      </DialogFooter>
      <p class="t-meta text-muted-foreground">
        Prefer email? Write to <a class="link" href={`mailto:${SUPPORT_ADDRESS}`}>{SUPPORT_ADDRESS}</a>.
      </p>
    </form>
  )
}

/** Help and feedback: one message to the people who run PostJr. Closing, by Escape or any other way, keeps nothing. */
export const SupportDialog = () => {
  // Kept while the dialog animates out, so the selector does not flip as it closes.
  const kind = createMemo((last: Kind = "bug") => opened() ?? last)

  return (
    <Dialog open={opened() !== null} onOpenChange={(open) => !open && setOpened(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Help and feedback</DialogTitle>
          <DialogDescription>Tell us what went wrong, what you wonder about, or what would help.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Form kind={kind()} onDone={() => setOpened(null)} />
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}

/** The Help section of Settings: the same message form as the account menu's "Help and feedback", one button per kind, then email and the guides. */
export const HelpCard = () => {
  const me = createMemo(() => getMe())

  return (
    <SettingsCard id="help" heading="help-heading" title="Get help" help={<>Write to the people who run PostJr. <Loading fallback={null}>We reply by email to {me().email}.</Loading></>}>
      <For each={KINDS}>
        {([kind, label]) => (
          <SettingRow compact label={label} action={<Button variant="secondary" size="sm" type="button" onClick={() => openSupport(kind)}>Write to us</Button>}>
            <p class="t-body text-muted-foreground">{HINTS[kind]}</p>
          </SettingRow>
        )}
      </For>
      <SettingRow compact label="Email">
        <a class="link t-body wrap-anywhere" href={`mailto:${SUPPORT_ADDRESS}`}>{SUPPORT_ADDRESS}</a>
      </SettingRow>
      <SettingRow compact label="Guides">
        <a class="link t-body" href="https://postjr.com/guides" target="_blank" rel="noopener">Step-by-step guides on postjr.com</a>
      </SettingRow>
    </SettingsCard>
  )
}
