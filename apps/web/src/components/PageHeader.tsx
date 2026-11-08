import type { JSX } from "@solidjs/web"

/**
 * The page's title row: the title in Fraunces, a line of facts under it, the
 * page's controls on the right, and the wave rule the Ferry style draws
 * under every title.
 */
export const PageHeader = (props: { title: string; finding?: JSX.Element; children?: JSX.Element }) => (
  <>
    <header class="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-5 pt-5 pb-2 md:px-7 md:pt-[22px]">
      <div class="min-w-0">
        <h1 class="title">{props.title}</h1>
        {props.finding && <p class="mt-0.5 text-sm text-muted-foreground">{props.finding}</p>}
      </div>
      {props.children && <div class="flex flex-wrap items-center gap-2">{props.children}</div>}
    </header>
    <div class="wave mx-5 mb-2.5 opacity-45 md:mx-7" aria-hidden="true" />
  </>
)

/** The page body under the header, with the mockups' 28px side padding. */
export const PageBody = (props: { class?: string; children?: JSX.Element }) => <div class={`px-5 pb-7 md:px-7 ${props.class ?? ""}`}>{props.children}</div>
