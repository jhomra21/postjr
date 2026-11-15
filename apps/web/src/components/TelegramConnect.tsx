import type { TelegramConnect as TelegramCode } from "@postjr/domain/api"
import { createEffect, createMemo, createSignal, Show } from "solid-js"
import { api, getChannels } from "../api.ts"
import { useAction } from "../form.ts"
import { Button } from "../ui/button.tsx"
import { ActionError } from "./Billing.tsx"

/**
 * Telegram has no sign-in page: PostJr's one bot is added to the chat and told a one-time code there. The panel shows the code
 * and the way to add the bot, and closes by itself once the chat appears among the accounts (the server announces it). `channelId`
 * reconnects that account, which the server holds to the same chat.
 */
export const TelegramConnect = (props: { channelId?: string; done: () => void }) => {
  const { busy, error, refused, run } = useAction()
  const [code, setCode] = createSignal<typeof TelegramCode.Type | null>(null)
  const [known, setKnown] = createSignal<ReadonlySet<string>>(new Set())

  const channels = createMemo(() => getChannels())

  const arrived = createMemo(() =>
    code() !== null && channels().some((c) => c.network === "telegram" && c.status === "active" && (props.channelId ? c.id === props.channelId : !known().has(c.id))),
  )

  createEffect(arrived, (yes) => {
    if (yes) props.done()
  })

  return (
    <div class="space-y-3">
      <Show
        when={code()}
        fallback={
          <>
            <p class="t-body text-muted-foreground">PostJr gives you a code. You add PostJr's bot to your channel or group and send the code there.</p>
            <ActionError error={error()} refused={refused()} />
            <Button
              type="button"
              pending={busy()}
              onClick={() => {
                setKnown(new Set(channels().map((c) => c.id)))
                void run(async () => setCode(await api.startTelegram(props.channelId)))
              }}
            >
              Get a code
            </Button>
          </>
        }
      >
        {(c) => (
          <ol class="t-body list-decimal space-y-2 pl-5" data-testid="telegram-steps">
            <li>
              Add <span class="font-medium">@{c().botUsername}</span> as an administrator who can post messages:{" "}
              <a class="text-primary underline underline-offset-[3px]" href={c().channelLink} target="_blank" rel="noreferrer" data-testid="telegram-channel-link">for a channel</a>
              {" or "}
              <a class="text-primary underline underline-offset-[3px]" href={c().groupLink} target="_blank" rel="noreferrer" data-testid="telegram-group-link">for a group</a>.
            </li>
            <li>
              In that chat, send <code class="rounded-sm bg-muted px-1 font-medium" data-testid="telegram-command">/connect {c().code}</code>
            </li>
            <li class="text-muted-foreground">This page updates when PostJr sees it. The code works once, for 30 minutes. To connect another chat, get another code.</li>
          </ol>
        )}
      </Show>
    </div>
  )
}
