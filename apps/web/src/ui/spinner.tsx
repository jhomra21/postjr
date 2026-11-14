// The one "this is working" mark: a quarter arc turning on a faint ring, drawn in the text's colour.
// Under reduced motion it stands still; the arc alone still says "in progress".

export const Spinner = (props: { readonly class?: string }) => (
  <svg
    data-slot="spinner"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    class={["size-3.5 shrink-0 animate-spin [animation-duration:700ms] motion-reduce:animate-none", props.class]}
    aria-hidden="true"
  >
    <circle cx="8" cy="8" r="6" opacity=".25" />
    <path d="M8 2a6 6 0 0 1 6 6" />
  </svg>
)
