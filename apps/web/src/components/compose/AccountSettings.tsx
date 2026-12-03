import type { Channel } from "@postjr/domain/api"
import { COMMENTS, PART_COUNTS, sendsParts, X_COMMUNITY_PROBLEM, xCommunityIdOf } from "@postjr/domain/networks"
import { For, Show } from "solid-js"
import { type Draft, isPhotoPost, mediaOf } from "../../compose/draft.ts"
import { choiceOf, REST_CHOICES, type Timing } from "../../compose/timing.ts"
import { NETWORK_LABELS } from "../../format.ts"
import { Input, inputClass } from "../../ui/input.tsx"
import { tiktokDraft, type TikTokDraft, TikTokPanel } from "../TikTokSettings.tsx"

/** Whether the account has any setting beyond its words and media: reply timing, an X Community, TikTok's choices. */
export const hasSettings = (channel: Channel, draft: Draft) => (sendsParts(channel.network) && draft.thread.length > 0) || channel.network === "x" || channel.network === "tiktok"

/** What belongs to one account's network, under the thread: when its replies go, its X Community, TikTok's choices. */
export const AccountSettings = (props: {
  channel: Channel
  draft: Draft
  onTikTok: (patch: Partial<TikTokDraft>) => void
  /** An X account's X Community as typed; empty removes it. */
  onXCommunity: (text: string) => void
  /** When this account's replies go, in place of each reply's own; null goes back to the replies' own. */
  onLater: (timing: Timing | null) => void
}) => {
  const xCommunityBad = () => {
    const text = props.draft.xCommunity[props.channel.id]

    return !!text && xCommunityIdOf(text) === null
  }

  return (
    <section class="space-y-3 px-4" aria-label={`${NETWORK_LABELS[props.channel.network]} settings`}>
      <h2 class="t-head">{NETWORK_LABELS[props.channel.network]} settings · {props.channel.handle}</h2>
      <Show when={sendsParts(props.channel.network) && props.draft.thread.length > 0}>
        <label class="t-meta flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground" data-testid={`later-${props.channel.id}`}>
          {COMMENTS.has(props.channel.network) ? "Send the comments" : "Send the replies"} on {NETWORK_LABELS[props.channel.network]}
          <select
            class={[inputClass, "w-auto! py-1 t-meta! [@media(pointer:coarse)]:h-11"]}
            value={props.draft.later[props.channel.id] ? (choiceOf(props.draft.later[props.channel.id]!) ?? "own") : "same"}
            onChange={(e) => props.onLater(REST_CHOICES.find((c) => c.key === e.currentTarget.value)?.timing ?? null)}
          >
            <option value="same">As set for the post</option>
            <For each={REST_CHOICES.filter((c) => c.key !== "likes" || PART_COUNTS[props.channel.network]?.includes("likes"))}>{(c) => <option value={c.key}>{c.label}</option>}</For>
            <Show when={props.draft.later[props.channel.id] && choiceOf(props.draft.later[props.channel.id]!) === undefined}><option value="own" disabled>Set by the API</option></Show>
          </select>
        </label>
      </Show>
      <Show when={props.channel.network === "x"}>
        <div data-testid={`x-community-${props.channel.id}`}>
          <label class="label" for={`x-community-field-${props.channel.id}`}>X Community</label>
          <Input
            id={`x-community-field-${props.channel.id}`}
            class="mt-1"
            placeholder="Community link or number"
            value={props.draft.xCommunity[props.channel.id] ?? ""}
            aria-invalid={xCommunityBad() ? "true" : undefined}
            aria-describedby={`x-community-help-${props.channel.id}`}
            onInput={(e) => props.onXCommunity(e.currentTarget.value)}
          />
          <p id={`x-community-help-${props.channel.id}`} class={`t-meta mt-1 ${xCommunityBad() ? "text-rust-ink" : "text-muted-foreground"}`}>
            {xCommunityBad() ? X_COMMUNITY_PROBLEM : "Every post from this account goes to this community. Leave empty to post to your followers."}
          </p>
        </div>
      </Show>
      <Show when={props.channel.network === "tiktok"}>
        <TikTokPanel
          channel={props.channel}
          draft={props.draft.tiktok[props.channel.id] ?? tiktokDraft()}
          videoMs={mediaOf(props.draft, props.channel.id).find((m) => m.kind === "video")?.durationMs ?? null}
          photo={isPhotoPost(props.draft, props.channel.id)}
          generated={mediaOf(props.draft, props.channel.id).some((m) => m.generated)}
          onChange={props.onTikTok}
        />
      </Show>
    </section>
  )
}
