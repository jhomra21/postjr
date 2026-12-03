import type { JSX } from "@solidjs/web"

const PATHS = {
  calendar: () => <><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 7h11M5.5 2v3M10.5 2v3" /></>,
  agenda: () => <><path d="M3 4h10M3 8h10M3 12h7" /><circle cx="1.8" cy="4" r=".6" /><circle cx="1.8" cy="8" r=".6" /><circle cx="1.8" cy="12" r=".6" /></>,
  compose: () => <><path d="M9.5 3.5 12.5 6.5 6 13H3v-3z" /><path d="M2.5 14.5h11" /></>,
  history: () => <><circle cx="8" cy="8" r="5.5" /><path d="M8 5v3.2l2.2 1.3" /></>,
  analytics: () => <path d="M3.5 13V8.5M8 13V3M12.5 13V6" />,
  settings: () => <><path d="M2.5 5h11M2.5 11h11" /><circle cx="6" cy="5" r="1.6" fill="var(--color-background)" /><circle cx="10" cy="11" r="1.6" fill="var(--color-background)" /></>,
  menu: () => <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />,
  more: () => <><circle cx="3.5" cy="8" r=".9" /><circle cx="8" cy="8" r=".9" /><circle cx="12.5" cy="8" r=".9" /></>,
  filter: () => <path d="M2.5 4h11M4.5 8h7M6.5 12h3" />,
  close: () => <path d="M4 4l8 8M12 4l-8 8" />,
  plus: () => <path d="M8 3v10M3 8h10" />,
  trash: () => <path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.6 8.5h6.8l.6-8.5M6.7 7v4M9.3 7v4" />,
  check: () => <path d="M3 8.5l3 3 7-7" />,
  clock: () => <><circle cx="8" cy="8" r="5.5" /><path d="M8 5v3.2l2.2 1.3" /></>,
  paperclip: () => <path d="M13 7.5 8 12.5a3 3 0 0 1-4.2-4.2l5.2-5.2a2 2 0 0 1 2.8 2.8L6.7 11a1 1 0 0 1-1.4-1.4L10 5" />,
  sparkle: () => <path d="M8 2.5 9.4 6.6 13.5 8 9.4 9.4 8 13.5 6.6 9.4 2.5 8 6.6 6.6zM12.5 2v2.5M11.25 3.25h2.5" />,
  repeat: () => <><path d="M3 7V6a2 2 0 0 1 2-2h7M10 2l2 2-2 2" /><path d="M13 9v1a2 2 0 0 1-2 2H4M6 14l-2-2 2-2" /></>,
  save: () => <><path d="M3 3h8l2 2v8H3z" /><path d="M5.5 3v3h4.5V3M5.5 13V9.5h5V13" /></>,
  chevron: () => <path d="M4 6.5l4 4 4-4" />,
  accounts: () => <><circle cx="8" cy="5.5" r="2.5" /><path d="M3 13.5c0-2.5 2.2-4 5-4s5 1.5 5 4" /></>,
  signOut: () => <><path d="M6 3H3.5v10H6" /><path d="M6.5 8h7M11 5.5 13.5 8 11 10.5" /></>,
  panel: () => <><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M6 3v10" /></>,
  panelRight: () => <><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M10 3v10" /></>,
  search: () => <><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5 14 14" /></>,
  help: () => <><circle cx="8" cy="8" r="5.5" /><path d="M6.4 6.3a1.7 1.7 0 1 1 2.4 1.5c-.5.3-.8.6-.8 1.2M8 11.3v.2" /></>,
  signIn: () => <><path d="M10 3h2.5v10H10" /><path d="M2.5 8h7M7 5.5 9.5 8 7 10.5" /></>,
  key: () => <><circle cx="5.5" cy="10.5" r="2.5" /><path d="M7.3 8.7 13 3M11 5l1.5 1.5M9.5 6.5 11 8" /></>,
  mail: () => <><rect x="2" y="3.5" width="12" height="9" rx="1.5" /><path d="m2.5 5 5.5 4 5.5-4" /></>,
  select: () => <><rect x="2.5" y="2.5" width="11" height="11" rx="2.5" /><path d="M5.5 8.2l1.9 1.9 3.2-3.8" /></>,
} satisfies Record<string, () => JSX.Element>

export type IconName = keyof typeof PATHS

/** A 16px line icon from the mockups, drawn in the current colour. Each use gets its own nodes: a DOM node can sit in one place only. */
export const Icon = (props: { name: IconName; class?: string }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true" class={`h-4 w-4 shrink-0 fill-none stroke-current stroke-[1.5] [stroke-linecap:round] [stroke-linejoin:round] ${props.class ?? ""}`}>
    {PATHS[props.name]()}
  </svg>
)
